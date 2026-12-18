"""Build Argi Pilot (OTF + TTF): a, r, g, i are the logo's own letters; the rest come from the
vectorized AI sheet, cleaned up and thinned to the logo's stroke weight. "argi" is kerned to the logo.
Digits and symbols come from a second AI sheet, cleaned the same way; simple punctuation is built
from the font's own parts.
usage: build_font.py <ai-sheet.svg> <logo-wordmark.svg> <out-dir> <ai-symbols-sheet.svg>"""
import re, sys, statistics
from fontTools.svgLib.path import parse_path
from fontTools.pens.recordingPen import RecordingPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.fontBuilder import FontBuilder
import pathops
from fair import fair, _Sampler as Sampler  # smooths the tracing's wobble out of every AI-drawn outline

SVG, LOGO, OUT, SYM_SVG, CAPS_SVG = sys.argv[1:6]
ROWS = ['abcdefghi', 'jklmnopqr', 'stuvwxyz']
XH_LETTERS = set('acemnorsuvwxz')          # flat x-height, no ascender/descender
BASE_LETTERS = set('abcdefhiklmnorstuvwxz')  # sit on the baseline
UPM, XHEIGHT = 1000, 520
STEM = 139  # the logo's stem width (a, r, i measure 137-141)
R = 19      # the logo's corner radius, measured on the stem ends of a, r, i
# side bearings by shape: straight stems get the most room, rounds less, diagonals and open sides least
STRAIGHT, ROUND, OPEN, DIAG = 46, 30, 14, 10
SIDES = {  # (left, right)
    'a': (ROUND, STRAIGHT), 'b': (STRAIGHT, ROUND), 'c': (ROUND, 24), 'd': (ROUND, STRAIGHT), 'e': (ROUND, 26),
    'f': (36, OPEN), 'g': (ROUND, 20), 'h': (STRAIGHT, STRAIGHT), 'i': (STRAIGHT, STRAIGHT),
    'j': (-30, STRAIGHT), 'k': (STRAIGHT, DIAG), 'l': (STRAIGHT, STRAIGHT), 'm': (STRAIGHT, STRAIGHT),
    'n': (STRAIGHT, STRAIGHT), 'o': (ROUND, ROUND), 'p': (20, ROUND), 'q': (ROUND, 20),
    'r': (STRAIGHT, 6), 's': (28, 28), 't': (18, 16), 'u': (STRAIGHT, STRAIGHT), 'v': (DIAG, DIAG),
    'w': (DIAG, DIAG), 'x': (DIAG, DIAG), 'y': (DIAG, DIAG), 'z': (26, 26)}

src = open(SVG).read()
shapes = []
for m in re.finditer(r'<path [^>]*fill="rgb\(0,0,0\)"[^>]*d="([^"]*)"', src):
    rec = RecordingPen(); parse_path(m.group(1), rec)
    bp = BoundsPen(None); rec.replay(bp)
    shapes.append({'rec': [rec], 'box': list(bp.bounds)})
assert len(shapes) == 28, f'expected 26 letters + 2 dots, got {len(shapes)}'

# merge the i and j dots (the two smallest shapes) into the shape below them
shapes.sort(key=lambda s: (s['box'][2] - s['box'][0]) * (s['box'][3] - s['box'][1]))
dots, shapes = shapes[:2], shapes[2:]
for d in dots:
    cx = (d['box'][0] + d['box'][2]) / 2
    host = min((s for s in shapes if s['box'][0] <= cx <= s['box'][2] and s['box'][1] > d['box'][3]),
               key=lambda s: s['box'][1] - d['box'][3])
    host['rec'] += d['rec']
    host['box'] = [min(host['box'][0], d['box'][0]), min(host['box'][1], d['box'][1]),
                   max(host['box'][2], d['box'][2]), max(host['box'][3], d['box'][3])]

# rows: sort by vertical centre, split 9 / 9 / 8, then left to right
shapes.sort(key=lambda s: (s['box'][1] + s['box'][3]) / 2)
glyphs, i = {}, 0
for row in ROWS:
    part = sorted(shapes[i:i + len(row)], key=lambda s: s['box'][0]); i += len(row)
    for ch, s in zip(row, part): s['ch'] = ch
    # svg y grows downward: baseline = bottom of baseline letters, x-height = top of flat letters
    base = statistics.median(s['box'][3] for s in part if s['ch'] in BASE_LETTERS)
    top = statistics.median(s['box'][1] for s in part if s['ch'] in XH_LETTERS)
    k = XHEIGHT / (base - top)
    for s in part:
        glyphs[s['ch']] = (s, k, base)

def ai_outline(s, k, base):
    p = pathops.Path()
    pen = TransformPen(p.getPen(), (k, 0, 0, -k, -s['box'][0] * k, base * k))
    for rec in s['rec']: rec.replay(pen)
    return thin(close(clean_stem(s['ch'], pathops.simplify(p))))

THIN = 4  # AI stems are ~146 units, the logo's ~138: take 4 off each side

def transformed(path, m):
    out = pathops.Path(); path.draw(TransformPen(out.getPen(), m)); return out

def ring(p, width, join=pathops.LineJoin.ROUND_JOIN):
    # stroke along the outline: union = grow (ROUND: outer corners get round), difference = shrink (MITER: inner corners stay sharp)
    e = pathops.Path(); p.draw(e.getPen())
    e.stroke(width, pathops.LineCap.BUTT_CAP, join, 20); e.convertConicsToQuads(); return e

def close(p, r=6):
    # morphological closing: fills seams and slits narrower than 2r, leaves everything else as is
    grown = pathops.op(p, ring(p, 2 * r), pathops.PathOp.UNION)
    return pathops.op(grown, ring(grown, 2 * r, pathops.LineJoin.MITER_JOIN), pathops.PathOp.DIFFERENCE)

def thin(path, amt=THIN, height=XHEIGHT):
    # amt > 0 takes amt off every edge, amt < 0 adds it
    if abs(amt) < 0.5: return path
    if amt > 0: p = pathops.op(path, ring(path, 2 * amt, pathops.LineJoin.MITER_JOIN), pathops.PathOp.DIFFERENCE)
    else: p = pathops.op(path, ring(path, -2 * amt), pathops.PathOp.UNION)
    # that also moved the tops and feet: stretch back so the height and baseline stay put
    f = height / (height - 2 * amt)
    return transformed(p, (1, 0, 0, f, 0, -amt * f))

# The AI drew lumpy joins where some right-hand stems meet their bowls; rebuild those stems as straight bars.
# (y ranges in units of x-height: the parts of the stem that get replaced)
# 'top' = height of the bowl / left arm (flush top, no notch), 'stemtop' = the stem's own top (d's ascender)
STEM_FIX = {'u': [('bottom', 'top')], 'd': [('bottom', 'stemtop')]}

def rect(x0, y0, x1, y1, r=0, round_top=False, round_bottom=False):
    p = pathops.Path(); pen = p.getPen(); c = 0.5523 * r
    rt, rb = (r if round_top else 0), (r if round_bottom else 0)
    pen.moveTo((x0, y0 + rb))
    if rb: pen.curveTo((x0, y0 + rb - c), (x0 + rb - c, y0), (x0 + rb, y0))
    pen.lineTo((x1 - rb, y0))
    if rb: pen.curveTo((x1 - rb + c, y0), (x1, y0 + rb - c), (x1, y0 + rb))
    pen.lineTo((x1, y1 - rt))
    if rt: pen.curveTo((x1, y1 - rt + c), (x1 - rt + c, y1), (x1 - rt, y1))
    pen.lineTo((x0 + rt, y1))
    if rt: pen.curveTo((x0 + rt - c, y1), (x0, y1 - rt + c), (x0, y1 - rt))
    pen.closePath(); return p

def clip(path, box):
    return pathops.op(path, rect(*box), pathops.PathOp.INTERSECTION)

def clean_stem(ch, path):
    if ch not in STEM_FIX: return path
    # stem edges: median of the rightmost run at several heights (skips local bulges)
    runs = []
    for f in (0.25, 0.35, 0.45, 0.5):
        parts = [c.bounds for c in clip(path, (-1e4, f * XHEIGHT - 2, 1e4, f * XHEIGHT + 2)).contours]
        runs.append(max(parts, key=lambda b: b[2]))
    sx0 = statistics.median(b[0] for b in runs); sx1 = statistics.median(b[2] for b in runs)
    sx1 = sx0 + (STEM + 2 * THIN)  # keep the inner edge the bowl joins; thin() takes THIN off each side afterwards
    top = clip(path, (-1e4, -1e4, sx0 - 5, 1e4)).bounds[3]          # bowl / left arm apex
    bottom = clip(path, (sx0, -1e3, sx1, 0.3 * XHEIGHT)).bounds[1]  # stem foot
    stemtop = clip(path, (sx0, 0, sx1, 1e4)).bounds[3]
    for lo, hi in STEM_FIX[ch]:
        y0 = bottom if lo == 'bottom' else lo * XHEIGHT
        y1 = {'top': top, 'stemtop': stemtop}[hi]
        path = pathops.op(path, rect(sx0, y0 - (300 if lo == 'bottom' else 0), sx0 + 1000, 2000), pathops.PathOp.DIFFERENCE)
        path = pathops.op(path, rect(sx0, y0, sx1, y1),
                          pathops.PathOp.UNION)
    return path

# --- the logo's own letters (wordmark svg, 4096-unit space, y down) ---
LOGO_BASE, LOGO_XTOP = 2459.2, 1607.3          # baseline and flat stem tops in the logo
KL = XHEIGHT / (LOGO_BASE - LOGO_XTOP)
logo = {}
for ch, (fill_rule, d) in zip('gari', re.findall(r'<path fill="currentColor"( fill-rule="evenodd")? d="([^"]*)"', open(LOGO).read())):
    p = pathops.Path(fillType=pathops.FillType.EVEN_ODD if fill_rule else pathops.FillType.WINDING)
    parse_path(d, TransformPen(p.getPen(), (KL, 0, 0, -KL, 0, LOGO_BASE * KL)))
    logo[ch] = pathops.simplify(p)
assert set(logo) == set('argi')
# the logo's i has an eye instead of a dot: give the font's i the (thinned) AI dot, centred on the logo stem
ai_i = ai_outline(*glyphs['i'])
dot = [c for c in ai_i.contours if c.bounds[1] > XHEIGHT][0]
stem = logo['i'].bounds
dot = transformed(dot, (1, 0, 0, 1, (stem[0] + stem[2]) / 2 - (dot.bounds[0] + dot.bounds[2]) / 2, 0))
logo['i'] = pathops.op(logo['i'], dot, pathops.PathOp.UNION)

# --- q is the logo g with a straight descender in place of its hook; p is that q mirrored ---
G_STEM = max((c.bounds for c in clip(logo['g'], (-1e4, 299.5, 1e4, 300.5)).contours), key=lambda b: b[2])[::2]
DESC = ai_outline(*glyphs['q']).bounds[1]   # the AI q's descender depth
q_body = pathops.op(clip(logo['g'], (-1e4, 0, 1e4, 1e4)),   # the g above the baseline: bowl + ear...
                    rect(G_STEM[0] - 3, -1, 1e4, 31), pathops.PathOp.DIFFERENCE)  # ...minus where its stem starts to curve
FROM_LOGO = {'q': pathops.op(q_body, rect(G_STEM[0], DESC, G_STEM[1], 31, r=R, round_bottom=True), pathops.PathOp.UNION)}
FROM_LOGO['p'] = transformed(FROM_LOGO['q'], (-1, 0, 0, 1, 0, 0))

def flattened(p):  # the outline as 2-unit line segments
    sp = Sampler(); p.draw(sp); out = pathops.Path(); pen = out.getPen()
    for c in sp.contours: pen.moveTo(tuple(c[0])); [pen.lineTo(tuple(q)) for q in c[1:]]; pen.closePath()
    return out

def round_corners(p):
    # morphological opening: every convex corner becomes radius R like the logo, inner joins stay sharp like the logo
    try:
        eroded = pathops.op(p, ring(p, 2 * R, pathops.LineJoin.MITER_JOIN), pathops.PathOp.DIFFERENCE)
    except pathops.PathOpsError:  # Skia's booleans refuse some curve sets (the caps B); segments always go through, and fair() refits curves after
        p = flattened(p); eroded = pathops.op(p, ring(p, 2 * R, pathops.LineJoin.MITER_JOIN), pathops.PathOp.DIFFERENCE)
    return pathops.op(eroded, ring(eroded, 2 * R), pathops.PathOp.UNION)

# --- final outlines, placed at their left side bearing ---
final, adv = {}, {'.notdef': 500, 'space': 230}
def place(name, path, x0, x1, sides):
    final[name] = transformed(path, (1, 0, 0, 1, sides[0] - x0, 0))
    adv[name] = round(x1 - x0 + sum(sides))

for c in sorted(glyphs):
    raw = logo.get(c) or FROM_LOGO.get(c)
    if raw is None: raw = fair(round_corners(close(ai_outline(*glyphs[c]))))
    x0, _, x1, _ = raw.bounds
    place(c, raw, x0, x1, SIDES[c])

# --- digits and symbols: a second AI sheet in the same style, cleaned the same way as the letters ---
SYM_ROWS = ['0123456789', '€$£%#&@', '?!()*KMB']
NAMES = {'0': 'zero', '1': 'one', '2': 'two', '3': 'three', '4': 'four', '5': 'five', '6': 'six', '7': 'seven',
         '8': 'eight', '9': 'nine', '€': 'Euro', '$': 'dollar', '£': 'sterling', '%': 'percent',
         '#': 'numbersign', '&': 'ampersand', '@': 'at', '?': 'question', '!': 'exclam', '(': 'parenleft',
         ')': 'parenright', '*': 'asterisk', 'K': 'K', 'M': 'M', 'B': 'B', '.': 'period', ',': 'comma',
         ':': 'colon', ';': 'semicolon', '-': 'hyphen', '–': 'endash', '−': 'minus', '+': 'plus',
         '/': 'slash', "'": 'quotesingle', '"': 'quotedbl', '’': 'quoteright'}
FIG, CAP = 700, 720  # figure height (a little under the ascender), cap height of K M B
DIGITS = [NAMES[c] for c in '0123456789']
SYM_SIDES = {'K': (46, 12), 'M': (46, 46), 'B': (46, 32), '(': (44, 16), ')': (16, 44), '*': (24, 24),
             '%': (30, 30), '@': (30, 30), '1': (30, 50)}

def sym_sheet(svg=None, sheet_rows=None):
    svg, sheet_rows = svg or SYM_SVG, sheet_rows or SYM_ROWS
    shapes = []
    for m in re.finditer(r'<path [^>]*fill="rgb\(0,0,0\)"[^>]*d="([^"]*)"', open(svg).read()):
        rec = RecordingPen(); parse_path(m.group(1), rec); bp = BoundsPen(None); rec.replay(bp)
        shapes.append({'rec': rec, 'box': bp.bounds})
    shapes.sort(key=lambda s: (s['box'][1] + s['box'][3]) / 2)
    rows, cur = [], [shapes[0]]
    for sh in shapes[1:]:  # a new row starts at a big vertical jump
        if (sh['box'][1] + sh['box'][3]) / 2 - (cur[-1]['box'][1] + cur[-1]['box'][3]) / 2 > 300: rows.append(cur); cur = [sh]
        else: cur.append(sh)
    rows.append(cur)
    out = []
    assert len(rows) == len(sheet_rows), (len(rows), sheet_rows)
    for chars, row in zip(sheet_rows, rows):
        row.sort(key=lambda sh: sh['box'][0]); groups = []
        for sh in row:  # shapes overlapping in x are one glyph (% , ? , !)
            if groups and sh['box'][0] < max(g['box'][2] for g in groups[-1]): groups[-1].append(sh)
            else: groups.append([sh])
        assert len(groups) == len(chars), (chars, len(groups))
        out.append(list(zip(chars, groups)))
    return out

def sym_outline(group, k, base):
    p = pathops.Path(); x0 = min(sh['box'][0] for sh in group)
    for sh in group: sh['rec'].replay(TransformPen(p.getPen(), (k, 0, 0, -k, -x0 * k, base * k)))
    return pathops.simplify(p)

def run_at(path, y, pick=min):  # (x0, x1) of the leftmost/rightmost horizontal run at height y
    return pick((c.bounds for c in clip(path, (-1e4, y - 1, 1e4, y + 1)).contours), key=lambda b: b[0])[::2]

def to_path(contour):
    p = pathops.Path(); contour.draw(p.getPen()); return p

sym_rows = sym_sheet()
box = lambda g: (min(sh['box'][1] for sh in g), max(sh['box'][3] for sh in g))
fig = {c: box(g) for c, g in sym_rows[0]}; caps = {c: box(g) for c, g in sym_rows[2]}
k_fig = FIG / statistics.median(fig[c][1] - fig[c][0] for c in '147')       # flat-topped, flat-footed figures
k_cap = CAP / statistics.median(caps[c][1] - caps[c][0] for c in 'KMB')
sym_raw = {}
for (chars, row), k, flat in zip(zip(SYM_ROWS, sym_rows), (k_fig, k_fig, k_cap), ('1247', '£#', 'KMB')):
    base = statistics.median(box(g)[1] for c, g in row if c in flat)
    height = CAP if k is k_cap else FIG
    paths = {c: sym_outline(g, k, base) for c, g in row}
    ref = paths['1'] if '1' in paths else paths['K'] if 'K' in paths else None
    if ref is not None:  # this row's stem weight, measured on 1 / K, brought to the logo's
        x0, x1 = run_at(ref, 0.3 * height, min); amt = (x1 - x0 - STEM) / 2
    for c, path in paths.items():
        sym_raw[c] = fair(round_corners(close(thin(path, amt, height))))
        place(NAMES[c], sym_raw[c], sym_raw[c].bounds[0], sym_raw[c].bounds[2], SYM_SIDES.get(c, (40, 40) if c.isdigit() else (36, 36)))

circ = lambda c, r: rect(c[0] - r, c[1] - r, c[0] + r, c[1] + r, r=r, round_top=True, round_bottom=True)

# the AI's dots are lumpy rounded squares: one true circle of the same size for every dot
ai_dot = min(sym_raw['!'].contours, key=lambda c: c.bounds[1]).bounds
d = ((ai_dot[2] - ai_dot[0]) + (ai_dot[3] - ai_dot[1])) / 2
for c in '!?':
    parts = sorted(sym_raw[c].contours, key=lambda k: k.bounds[1]); b = parts[0].bounds
    path = circ(((b[0] + b[2]) / 2, b[1] + d / 2), d / 2)
    for k in parts[1:]: path = pathops.op(path, to_path(k), pathops.PathOp.UNION)
    sym_raw[c] = path; place(NAMES[c], path, path.bounds[0], path.bounds[2], SYM_SIDES.get(c, (36, 36)))

# the AI's 1 has a wavy flag with a step at the stem: rebuild it from straight edges at the AI's proportions
one = sym_raw['1']; ob = one.bounds
sx0, sx1 = run_at(one, 0.3 * FIG, max)
end = clip(one, (ob[0], -1e3, ob[0] + 6, 1e4)).bounds                   # the flag's cut end
joint = clip(one, (sx0 - 8, -1e3, sx0 - 6, 0.9 * FIG)).bounds[1]          # where the flag's underside meets the stem
flag = pathops.Path(); pen = flag.getPen()
pen.moveTo((sx0 + 1, FIG)); pen.lineTo((ob[0], end[3])); pen.lineTo((ob[0], end[1])); pen.lineTo((sx0 + 1, joint)); pen.closePath()
sym_raw['1'] = fair(round_corners(pathops.op(rect(sx0, 0, sx1, FIG), flag, pathops.PathOp.UNION)))
place('one', sym_raw['1'], sym_raw['1'].bounds[0], sym_raw['1'].bounds[2], SYM_SIDES['1'])

# simple punctuation from the font's own parts: that dot and the crossbar of "t"
dot = circ((d / 2, ai_dot[1] + d / 2), d / 2)
dx0, dy0, dx1, dy1 = dot.bounds; cx = (dx0 + dx1) / 2
up = transformed(dot, (1, 0, 0, 1, 0, XHEIGHT - dy1 - dy0))  # same dot, its top on the x-height (same overshoot)
tb = final['t'].bounds; BAR = (lambda b: b[3] - b[1])(clip(final['t'], (tb[0] + 8, -1e3, tb[0] + 10, 1e4)).bounds)

def hull2(c1, r1, c2, r2):  # two circles joined by their outer tangents: a teardrop
    import math
    dx, dy = c2[0] - c1[0], c2[1] - c1[1]; L = math.hypot(dx, dy); th = math.atan2(dy, dx); a = math.acos((r1 - r2) / L)
    pts = [(c[0] + r * math.cos(th + sgn * a), c[1] + r * math.sin(th + sgn * a)) for sgn in (1, -1) for c, r in ((c1, r1), (c2, r2))]
    poly = pathops.Path(); pen = poly.getPen(); pen.moveTo(pts[0]); pen.lineTo(pts[1]); pen.lineTo(pts[3]); pen.lineTo(pts[2]); pen.closePath()
    return pathops.op(pathops.op(circ(c1, r1), circ(c2, r2), pathops.PathOp.UNION), poly, pathops.PathOp.UNION)

comma = hull2((cx, (dy0 + dy1) / 2), d / 2, (cx - 0.22 * d, dy0 - 0.62 * d), 0.17 * d)
bar = lambda x0, x1, yc: rect(x0, yc - BAR / 2, x1, yc + BAR / 2)
u = pathops.PathOp.UNION
import math
slant = math.atan2(FIG + 110, 300); sw = 0.9 * STEM / math.sin(slant)
slash = pathops.Path(); pen = slash.getPen()
for pt in ((0, -50), (sw, -50), (sw + 300, FIG + 60), (300, FIG + 60)): (pen.lineTo if pt != (0, -50) else pen.moveTo)(pt)
pen.closePath()
quote = rect(0, CAP - 230, 0.75 * STEM, CAP)
built = {'.': (dot, (40, 40)), ',': (comma, (40, 40)), ':': (pathops.op(dot, up, u), (40, 40)),
         ';': (pathops.op(comma, up, u), (40, 40)),
         '-': (round_corners(bar(0, 260, 0.52 * XHEIGHT)), (30, 30)),
         '–': (round_corners(bar(0, 520, 0.52 * XHEIGHT)), (20, 20)),
         '−': (round_corners(bar(0, 470, 0.47 * FIG)), (40, 40)),
         '+': (round_corners(pathops.op(bar(0, 470, 0.47 * FIG), rect(235 - BAR / 2, 0.47 * FIG - 235, 235 + BAR / 2, 0.47 * FIG + 235), u)), (40, 40)),
         '/': (round_corners(slash), (10, 10)),
         "'": (round_corners(quote), (40, 40)),
         '’': (transformed(comma, (1, 0, 0, 1, 0, CAP - comma.bounds[3])), (40, 40)),  # the comma raised to cap height, like the ' beside it
         '"': (round_corners(pathops.op(quote, transformed(quote, (1, 0, 0, 1, 0.75 * STEM + 80, 0)), u)), (40, 40))}
for c, (path, sides) in built.items(): place(NAMES[c], path, path.bounds[0], path.bounds[2], sides)

# --- capitals: a third AI sheet drawn from this font's own letters, digits and K M B; it replaces K M B too ---
CAP_ROWS = ['ABCDEFGHI', 'JKLMNOPQR', 'STUVWXYZ']
FLAT = set('BDEFHIKLMNPRTZ')  # flat at both cap height and baseline: these set the scale and the baseline
ST, RD, OP, DG = STRAIGHT, ROUND, 16, 8
CAP_SIDES = {  # (left, right) by shape, like the lowercase
    'A': (DG, DG), 'B': (ST, 32), 'C': (RD, 22), 'D': (ST, RD), 'E': (ST, 22), 'F': (ST, OP), 'G': (RD, 34),
    'H': (ST, ST), 'I': (ST, ST), 'J': (OP, ST), 'K': (ST, 12), 'L': (ST, 10), 'M': (ST, ST), 'N': (ST, ST),
    'O': (RD, RD), 'P': (ST, RD), 'Q': (RD, RD), 'R': (ST, 12), 'S': (26, 26), 'T': (10, 10), 'U': (42, 42),
    'V': (DG, DG), 'W': (DG, DG), 'X': (DG, DG), 'Y': (DG, DG), 'Z': (OP, OP)}
NAMES.update({c: c for c in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'})
cap_rows = sym_sheet(CAPS_SVG, CAP_ROWS)
k_caps = CAP / statistics.median(box(g)[1] - box(g)[0] for row in cap_rows for c, g in row if c in FLAT)
for row, ref in zip(cap_rows, 'ILT'):
    base = statistics.median(box(g)[1] for c, g in row if c in FLAT | set('XY'))
    paths = {c: sym_outline(g, k_caps, base) for c, g in row}
    x0, x1 = run_at(paths[ref], 0.5 * CAP, min); amt = (x1 - x0 - STEM) / 2  # this row's stem, brought to the logo's
    for c, path in paths.items():
        path = fair(round_corners(close(thin(path, amt, CAP))))
        place(c, path, path.bounds[0], path.bounds[2], CAP_SIDES[c])

# tabular figures for columns of numbers (CSS: font-variant-numeric: tabular-nums)
TAB = max(adv[n] for n in DIGITS)
for n in DIGITS:
    final[n + '.tf'] = transformed(final[n], (1, 0, 0, 1, (TAB - adv[n]) / 2, 0)); adv[n + '.tf'] = TAB
TNUM = 'feature tnum {\n  sub [%s] by [%s];\n} tnum;\n' % (' '.join(DIGITS), ' '.join(n + '.tf' for n in DIGITS))

# kern a-r, r-g, g-i so that typing "argi" puts every letter exactly where the logo has it
def origin(c): return logo[c].bounds[0] - SIDES[c][0]  # where the glyph's origin falls in the logo
KERN = {(l, r): round((origin(r) - origin(l)) - adv[l]) for l, r in ('ar', 'rg', 'gi')}

# capitals: measured kerning, only for the classic pairs whose shapes leave holes (AV, To, LT, P.); everything else keeps the hand spacing
BAND, OPEN_GAP, TARGET, MIN_GAP, MAX_KERN, SHARE = 10, 400, 2 * STRAIGHT, 36, 160, 0.6
def profile(name):  # per 10-unit band: (leftmost, rightmost) ink x
    out = {}
    for y in range(-250, 800, BAND):
        cs = list(clip(final[name], (-1e4, y, 1e4, y + BAND)).contours)
        if cs: out[y] = (min(c.bounds[0] for c in cs), max(c.bounds[2] for c in cs))
    return out
PROF = {}
def auto_kern(l, r):
    pl, pr = PROF.setdefault(l, profile(l)), PROF.setdefault(r, profile(r))
    gaps = [adv[l] - pl[y][1] + pr[y][0] for y in pl if y in pr]
    if not gaps: return 0
    mean = sum(min(g, OPEN_GAP) for g in gaps) / len(gaps)  # a hole counts, but only up to OPEN_GAP wide
    # close SHARE of the extra space: rounds already carry some of it in their hand spacing
    return max(round(SHARE * (TARGET - mean)), -MAX_KERN, MIN_GAP - round(min(gaps))) if mean > TARGET else 0
ROUNDS, PUNCT = 'OCGQ', '.,'
KERN_PAIRS = {'A': 'TVWYJU' + ROUNDS + 'tvwy', 'L': 'TVWYU' + ROUNDS + 'vwy', 'P': 'AJ' + 'aceos' + PUNCT,
              'F': 'AJ' + 'aeo' + PUNCT, 'T': 'AJ' + ROUNDS + 'acegosuvwy' + PUNCT, 'V': 'AJ' + ROUNDS + 'aceosu' + PUNCT,
              'W': 'AJ' + ROUNDS + 'aceosu' + PUNCT, 'Y': 'AJ' + ROUNDS + 'aceosu' + PUNCT, 'K': ROUNDS + 'eo', 'X': ROUNDS + 'eo',
              'R': 'TVWY', 'O': 'AVWYXT', 'D': 'AVWYXT', 'Q': 'VWYT'}
for l, rights in KERN_PAIRS.items():
    for r in rights:
        k = auto_kern(l, NAMES.get(r, r))
        if k <= -10: KERN[(l, NAMES.get(r, r))] = k

order = ['.notdef', 'space'] + sorted(glyphs) + list(NAMES.values()) + [n + '.tf' for n in DIGITS]
cmap = {32: 'space', **{ord(c): c for c in glyphs}, **{ord(c): n for c, n in NAMES.items()}}

def build(ttf):
    fb = FontBuilder(UPM, isTTF=ttf)
    fb.setupGlyphOrder(order); fb.setupCharacterMap(cmap)
    drawn = {}
    for name in order:
        if ttf:
            pen = TTGlyphPen(None)
            if name in final: pathops.simplify(final[name], clockwise=True).draw(Cu2QuPen(pen, 1.0, reverse_direction=False))
            drawn[name] = pen.glyph()
        else:
            pen = T2CharStringPen(adv[name], None)
            if name in final: pathops.simplify(final[name], clockwise=False).draw(pen)
            drawn[name] = pen.getCharString()
    if ttf: fb.setupGlyf(drawn)
    else: fb.setupCFF('ArgiPilot-Regular', {'FullName': 'Argi Pilot'}, drawn, {})
    # TTF: the lsb must equal the converted quadratic outline's own xMin, or renderers shift the glyph
    if ttf:
        for n in order: drawn[n].recalcBounds(fb.font['glyf'])
        lsb = {n: getattr(drawn[n], 'xMin', 0) for n in order}
    else:
        lsb = {n: round(final[n].bounds[0]) if n in final else 0 for n in order}
    fb.setupHorizontalMetrics({n: (adv[n], lsb[n]) for n in order})
    fb.setupHorizontalHeader(ascent=950, descent=-260)
    fb.setupNameTable({'familyName': 'Argi Pilot', 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=950, sTypoDescender=-260, usWinAscent=950, usWinDescent=260, sxHeight=XHEIGHT)
    fb.setupPost()
    fb.addOpenTypeFeatures('languagesystem DFLT dflt; languagesystem latn dflt;\nfeature kern {\n'
                           + ''.join(f'  pos {l} {r} {v};\n' for (l, r), v in KERN.items()) + '} kern;\n' + TNUM)
    fb.save(f'{OUT}/ArgiPilot-Regular.{"ttf" if ttf else "otf"}')

build(False); build(True)
print('built', len(final), 'glyphs; logo glyphs: argi; kern pairs:', len(KERN), {k: v for k, v in KERN.items() if k[0] in 'ATLVPO'}, '; stem/bar:', STEM, round(BAR))
