"""Fair (smooth) traced outlines: keep the corners, low-pass the edges between them, refit clean curves.

The AI drawings come back from tracing with small wobbles and kinks. fair() samples every contour,
finds its real corners, smooths each run between two corners with a local quadratic fit over arc length
(Gaussian weights, SIGMA units: ripples shorter than ~3*SIGMA vanish, lines and arcs keep their shape), then fits cubic Beziers (Schneider's algorithm) within TOL units.
Runs that are straight within TOL become exact lines.
"""
import math
import numpy as np
import pathops
from fontTools.pens.basePen import BasePen

STEP, TOL, SIGMA = 2.0, 0.6, 8.0  # sampling step, fit tolerance, smoothing width; font units


class _Sampler(BasePen):
    def __init__(self):
        super().__init__(None); self.contours = []; self.cur = None

    def _moveTo(self, p): self.cur = [p]
    def _lineTo(self, p):
        a = self.cur[-1]; n = max(1, math.ceil(math.dist(a, p) / STEP))
        self.cur += [(a[0] + (p[0] - a[0]) * i / n, a[1] + (p[1] - a[1]) * i / n) for i in range(1, n + 1)]
    def _curveToOne(self, b, c, d):
        a = self.cur[-1]; n = max(2, math.ceil((math.dist(a, b) + math.dist(b, c) + math.dist(c, d)) / STEP))
        for i in range(1, n + 1):
            t = i / n; u = 1 - t
            self.cur.append(tuple(u**3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t**3 * d[k] for k in (0, 1)))
    def _closePath(self):
        pts = self.cur
        if math.dist(pts[0], pts[-1]) < 1e-6: pts = pts[:-1]
        self.contours.append(np.array(pts)); self.cur = None
    _endPath = _closePath


def _corners(p, k=8, angle=40):
    # turn measured over +-k samples (16 units): an R=19 round reads ~48 deg; a bowl wrongly flagged (r < ~45) is only left unsmoothed, so err low
    n = len(p); a = p - np.roll(p, k, 0); b = np.roll(p, -k, 0) - p
    turn = np.degrees(np.abs(np.arctan2(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0], (a * b).sum(1))))
    return [i for i in range(n) if turn[i] > angle and turn[i] == max(turn[(i + j) % n] for j in range(-k, k + 1))]


def _uniform(p, closed):
    q = np.vstack([p, p[:1]]) if closed else p
    d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
    n = max(int(round(d[-1] / STEP)), 4); t = np.linspace(0, d[-1], n + 1)
    out = np.stack([np.interp(t, d, q[:, 0]), np.interp(t, d, q[:, 1])], 1)
    return out[:-1] if closed else out


def _lq(p, closed):
    """local quadratic regression (Gaussian weights, SIGMA): lines and arcs come back as they are, ripples go;
    an open run is fitted only from its own samples, so it never feels the corner at either end"""
    n = len(p); k = int(3 * SIGMA / STEP); out = np.empty_like(p); off = np.arange(-k, k + 1)
    for i in range(n):
        j = (i + off) % n if closed else i + off[(i + off >= 0) & (i + off < n)]
        t = (j - i if not closed else off) * STEP; w = np.exp(-0.5 * (t / SIGMA) ** 2)
        A = np.stack([np.ones_like(t), t, t * t], 1) * np.sqrt(w)[:, None]
        if len(t) < 4: out[i] = p[i]; continue
        coef = np.linalg.lstsq(A, p[j] * np.sqrt(w)[:, None], rcond=None)[0]; out[i] = coef[0]
    if not closed: out[0], out[-1] = p[0], p[-1]
    return out


def _bez(ctrl, t):
    t = t[:, None]; u = 1 - t
    return u**3 * ctrl[0] + 3 * u * u * t * ctrl[1] + 3 * u * t * t * ctrl[2] + t**3 * ctrl[3]


def _fit(p, t0, t1):
    """Schneider: one cubic with end tangents t0, t1 if it fits within TOL, else split at the worst point."""
    if len(p) < 3:
        return [(p[0] + (p[-1] - p[0]) / 3, p[0] + 2 * (p[-1] - p[0]) / 3, p[-1])]
    d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]); u = d / d[-1]
    for _ in range(4):
        b = [(1 - u)**3, 3 * u * (1 - u)**2, 3 * u * u * (1 - u), u**3]
        A1, A2 = np.outer(b[1], t0), np.outer(b[2], t1)
        tmp = p - np.outer(b[0] + b[1], p[0]) - np.outer(b[2] + b[3], p[-1])
        C = [[(A1 * A1).sum(), (A1 * A2).sum()], [(A1 * A2).sum(), (A2 * A2).sum()]]
        X = [(A1 * tmp).sum(), (A2 * tmp).sum()]
        det = C[0][0] * C[1][1] - C[0][1] * C[1][0]
        seg = np.linalg.norm(p[-1] - p[0])
        al, ar = ((X[0] * C[1][1] - C[0][1] * X[1]) / det, (C[0][0] * X[1] - C[1][0] * X[0]) / det) if abs(det) > 1e-12 else (seg / 3, seg / 3)
        if al < 1e-3 * seg or ar < 1e-3 * seg: al = ar = seg / 3
        ctrl = np.array([p[0], p[0] + al * t0, p[-1] + ar * t1, p[-1]])
        err = np.linalg.norm(_bez(ctrl, u) - p, axis=1)
        if err.max() <= TOL: return [(ctrl[1], ctrl[2], ctrl[3])]
        # Newton step on the parameters, then try again
        q1 = 3 * np.diff(ctrl, axis=0); q2 = 2 * np.diff(q1, axis=0)
        uu = u[:, None]; d1 = (1 - uu)**2 * q1[0] + 2 * uu * (1 - uu) * q1[1] + uu**2 * q1[2]; d2 = (1 - uu) * q2[0] + uu * q2[1]
        diff = _bez(ctrl, u) - p; den = (d1 * d1 + diff * d2).sum(1)
        u = np.clip(u - np.where(np.abs(den) > 1e-12, (diff * d1).sum(1) / np.where(den == 0, 1, den), 0), 0, 1); u[0], u[-1] = 0, 1
    k = int(np.clip(err.argmax(), 1, len(p) - 2))
    tc = p[k + 1] - p[k - 1]; tc = tc / (np.linalg.norm(tc) or 1)
    return _fit(p[:k + 1], t0, -tc) + _fit(p[k:], tc, t1)


def _tangent(p, at_start):
    q = p[:6] if at_start else p[-6:][::-1]
    v = q[-1] - q[0]; return v / (np.linalg.norm(v) or 1)


def _run(pen, p, t0=None, t1=None):
    chord = p[-1] - p[0]; L = np.linalg.norm(chord)
    if L > 0:
        dev = np.abs(chord[0] * (p[:, 1] - p[0, 1]) - chord[1] * (p[:, 0] - p[0, 0])) / L
        if dev.max() <= TOL: pen.lineTo(tuple(p[-1])); return
    for c1, c2, end in _fit(p, _tangent(p, True) if t0 is None else t0, _tangent(p, False) if t1 is None else t1):
        pen.curveTo(tuple(c1), tuple(c2), tuple(end))


def fair(path):
    s = _Sampler(); path.draw(s); out = pathops.Path(); pen = out.getPen()
    for p in s.contours:
        if len(p) < 8: continue
        p = _uniform(p, True); cs = _corners(p)
        if not cs:  # smooth all round; split in four for fitting, one shared tangent at each split
            p = _lq(p, True); n = len(p); cs = [0, n // 4, n // 2, 3 * n // 4]
            tan = [(lambda v: v / (np.linalg.norm(v) or 1))(p[(i + 3) % n] - p[i - 3]) for i in cs]
            pen.moveTo(tuple(p[0]))
            for j, a in enumerate(cs):
                b = cs[j + 1] if j < 3 else n
                _run(pen, np.vstack([p[a:b], p[b % n:b % n + 1]]), tan[j], -tan[(j + 1) % 4])
        else:
            n = len(p)
            def tan(i):  # soft corner (a rounded one, split at its middle): one tangent shared by both sides
                a, b = p[i] - p[i - 2], p[(i + 2) % n] - p[i]
                soft = np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b) or 1) > math.cos(math.radians(40))  # an R=19 round turns ~24 deg over +-4 units, a real join far more
                v = p[(i + 2) % n] - p[i - 2]; return v / (np.linalg.norm(v) or 1) if soft else None
            ts = [tan(i) for i in cs]
            p = np.roll(p, -cs[0], 0); cs = [c - cs[0] for c in cs] + [n]; p = np.vstack([p, p[:1]])
            pen.moveTo(tuple(p[0]))
            for j, (a, b) in enumerate(zip(cs, cs[1:])):
                r = p[a:b + 1]; t1 = ts[(j + 1) % len(ts)]
                _run(pen, _lq(r, False) if len(r) > 4 else r, ts[j], None if t1 is None else -t1)
        pen.closePath()
    return pathops.simplify(out)


def _dist(o, src):  # max distance from points o to the closed polyline src (segments, not samples)
    a, b = src, np.roll(src, -1, 0); ab = b - a
    t = np.clip(((o[:, None] - a[None]) * ab[None]).sum(2) / np.maximum((ab * ab).sum(1), 1e-12)[None], 0, 1)
    return np.linalg.norm(o[:, None] - (a[None] + t[..., None] * ab[None]), axis=2).min(1).max()


if __name__ == '__main__':  # self-check: a wobbly square comes back as 4 straight edges with its corners
    sq = pathops.Path(); pen = sq.getPen(); pts = []
    for i in range(400):
        side, f = divmod(i, 100); f /= 100; w = 1.5 * math.sin(i * 0.9) * min(1, max(0, (min(f, 1 - f) * 300 - 50) / 20))  # build corners are clean: ripple fades out near them
        pts.append([(f * 300, w), (300 + w, f * 300), (300 - f * 300, 300 + w), (w, 300 - f * 300)][side])
    pen.moveTo(pts[0]); [pen.lineTo(q) for q in pts[1:]]; pen.closePath()
    from fontTools.pens.recordingPen import RecordingPen
    r = RecordingPen(); fair(sq).draw(r); ops = [o for o, _ in r.value]
    assert ops.count('lineTo') + ops.count('curveTo') <= 6, ops
    b = fair(sq).bounds; assert all(abs(x - y) < 3 for x, y in zip(b, (0, 0, 300, 300))), b
    print('fair self-check ok:', ops)
    # an AI-like stem: 140 x 700 with R=14 corners and a 0.8-unit ripple keeps 4 corners and stays within 1.5 units
    W, H, R = 140, 700, 14; pts = []
    for a0, (cx, cy), nxt in zip((180, 270, 0, 90), ((R, R), (W - R, R), (W - R, H - R), (R, H - R)), ((W - R, 0), (W, H - R), (R, H), (0, R))):
        pts += [(cx + R * math.cos(math.radians(a0 + 9 * j)), cy + R * math.sin(math.radians(a0 + 9 * j))) for j in range(10)]
        a = math.radians(a0 + 90); st = (cx + R * math.cos(a), cy + R * math.sin(a)); n = int(math.dist(st, nxt) / 3)
        for j in range(n):
            f, w = j / n, 0.8 * math.sin(j * 0.7); vert = a0 in (270, 90)
            pts.append((st[0] + (nxt[0] - st[0]) * f + (w if vert else 0), st[1] + (nxt[1] - st[1]) * f + (0 if vert else w)))
    stem = pathops.Path(); pen = stem.getPen(); pen.moveTo(pts[0]); [pen.lineTo(q) for q in pts[1:]]; pen.closePath()
    s = _Sampler(); stem.draw(s); src = _uniform(s.contours[0], True); assert len(_corners(src)) == 4, len(_corners(src))
    s = _Sampler(); fair(stem).draw(s); o = s.contours[0]
    dev = _dist(o, src); assert dev < 1.5, dev
    print('fair stem check ok: max deviation', round(float(dev), 2))
    rr = pathops.Path(); pen = rr.getPen(); pen.moveTo((0, 19)); pen.qCurveTo((0, 0), (19, 0)); pen.lineTo((120, 0)); pen.qCurveTo((139, 0), (139, 19))
    pen.lineTo((139, 681)); pen.qCurveTo((139, 700), (120, 700)); pen.lineTo((19, 700)); pen.qCurveTo((0, 700), (0, 681)); pen.closePath()
    s = _Sampler(); rr.draw(s); src = _uniform(s.contours[0], True); s = _Sampler(); fair(rr).draw(s); o = s.contours[0]
    dev = _dist(o, src); assert dev < TOL, dev
    print('fair round-corner check ok: max deviation', round(float(dev), 2))
