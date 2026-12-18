"""Overlay 'argi' typed in the font (harfbuzz, kerning on) on the logo's letters; report differing pixels."""
import re, sys, subprocess, os
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.svgLib.path import parse_path
from PIL import Image, ImageChops
FONT, LOGO, OUT = sys.argv[1:4]
XH, BASE, XTOP = 520, 2459.2, 1607.3
KL = XH / (BASE - XTOP)

blob = hb.Blob.from_file_path(FONT); face = hb.Face(blob); font = hb.Font(face)
buf = hb.Buffer(); buf.add_str('argi'); buf.guess_segment_properties(); hb.shape(font, buf, {'kern': True})
gs = TTFont(FONT).getGlyphSet(); order = TTFont(FONT).getGlyphOrder()
x, font_paths, a_xmin = 0, [], None
for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
    name = order[info.codepoint]
    pen = SVGPathPen(gs); gs[name].draw(TransformPen(pen, (1, 0, 0, 1, x + pos.x_offset, 0))); font_paths.append(pen.getCommands())
    if name == 'a': bp = BoundsPen(gs); gs['a'].draw(bp); a_xmin = x + bp.bounds[0]
    x += pos.x_advance

logo_paths = []
for fr, d in re.findall(r'<path fill="currentColor"( fill-rule="evenodd")? d="([^"]*)"', open(LOGO).read()):
    pen = SVGPathPen(None); bp = BoundsPen(None)
    m = (KL, 0, 0, -KL, 0, BASE * KL)
    parse_path(d, TransformPen(pen, m)); parse_path(d, TransformPen(bp, m))
    logo_paths.append((pen.getCommands(), bool(fr), bp.bounds))
logo_a_xmin = sorted(logo_paths, key=lambda p: p[2][0])[0][2][0]
dx = a_xmin - logo_a_xmin   # one global shift lines the two up at the a; everything else must match by itself

def svg(paths, name):
    # flip y; clip above x-height+30 so the i dot / eye are left out of the comparison
    body = ''.join(f'<path fill-rule="{"evenodd" if eo else "nonzero"}" d="{d}"/>' for d, eo in paths)
    s = (f'<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="2400" viewBox="-40 {-(x + 80) / 2 - 150} {x + 80} {x + 80}">'
         f'<rect x="-1000" y="-2000" width="9000" height="5000" fill="white"/>'
         f'<clipPath id="c"><rect x="-1000" y="-{XH + 30}" width="9000" height="2000"/></clipPath>'
         f'<g clip-path="url(#c)"><g transform="scale(1,-1)">{body}</g></g></svg>')
    p = f'{OUT}/{name}.svg'; open(p, 'w').write(s)
    subprocess.run(['qlmanage', '-t', '-s', '2400', '-o', OUT, p], capture_output=True)
    return Image.open(p + '.png').convert('L').point(lambda v: 255 if v > 127 else 0)

f = svg([(d, False) for d in font_paths], 'font_argi')
l = svg([(f'{d}', eo) for d, eo, _ in logo_paths], 'logo_argi')
l = l.transform(l.size, Image.AFFINE, (1, 0, 0, 0, 1, 0))
# apply the shift: re-render logo with translate
logo_shifted = [(d, eo) for d, eo, _ in logo_paths]
body = ''.join(f'<path fill-rule="{"evenodd" if eo else "nonzero"}" d="{d}"/>' for d, eo in logo_shifted)
s = open(f'{OUT}/logo_argi.svg').read().replace('<g transform="scale(1,-1)">', f'<g transform="scale(1,-1) translate({dx},0)">')
open(f'{OUT}/logo_argi.svg', 'w').write(s); subprocess.run(['qlmanage', '-t', '-s', '2400', '-o', OUT, f'{OUT}/logo_argi.svg'], capture_output=True)
l = Image.open(f'{OUT}/logo_argi.svg.png').convert('L').point(lambda v: 255 if v > 127 else 0)
diff = ImageChops.difference(f, l)
ink = sum(1 for v in l.getdata() if v == 0); bad = sum(1 for v in diff.getdata() if v)
print(f'logo ink pixels: {ink}, differing pixels: {bad} ({100 * bad / ink:.3f}%)')
# overlay: black = both, red = logo only, blue = font only
ov = Image.merge('RGB', (f, l, l)).point(lambda v: v)
r = Image.new('RGB', f.size, 'white'); px = r.load(); F, L = f.load(), l.load()
for yy in range(f.size[1]):
    for xx in range(f.size[0]):
        a, b = F[xx, yy] == 0, L[xx, yy] == 0
        if a and b: px[xx, yy] = (20, 20, 20)
        elif b: px[xx, yy] = (230, 40, 40)
        elif a: px[xx, yy] = (30, 90, 230)
r.save(f'{OUT}/overlay.png')
