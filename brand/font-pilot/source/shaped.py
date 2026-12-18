"""Render text the way browsers do (harfbuzz: kerning + contextual alternates) -> PNG.
usage: shaped.py font out.png 'size:text' ..."""
import sys, subprocess, os
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
FONT, OUT, lines = sys.argv[1], sys.argv[2], sys.argv[3:]
face = hb.Face(hb.Blob.from_file_path(FONT)); font = hb.Font(face)
tt = TTFont(FONT); gs = tt.getGlyphSet(); order = tt.getGlyphOrder()
W = 2400; y = 40; body = []
for line in lines:
    size, text = line.split(':', 1); size = float(size); k = size / 1000
    buf = hb.Buffer(); buf.add_str(text); buf.guess_segment_properties(); hb.shape(font, buf)
    y += size * 0.95; x = 40
    for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
        pen = SVGPathPen(gs); gs[order[info.codepoint]].draw(TransformPen(pen, (k, 0, 0, -k, x + pos.x_offset * k, y)))
        body.append(f'<path d="{pen.getCommands()}"/>'); x += pos.x_advance * k
    y += size * 0.35
svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{W}" viewBox="0 0 {W} {W}"><rect width="{W}" height="{W}" fill="white"/>{"".join(body)}</svg>'
tmp = OUT + '.svg'; open(tmp, 'w').write(svg)
subprocess.run(['qlmanage', '-t', '-s', str(W), '-o', os.path.dirname(OUT), tmp], capture_output=True)
from PIL import Image
Image.open(tmp + '.png').crop((0, 0, W, int(y + 40))).save(OUT); os.remove(tmp + '.png'); os.remove(tmp)
