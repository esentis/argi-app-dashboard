import sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.recordingPen import RecordingPen
font, glyph, out = sys.argv[1:4]; vb = sys.argv[4] if len(sys.argv) > 4 else "-50 -900 1100 1100"
gs = TTFont(font).getGlyphSet(); g = gs[glyph]
pen = SVGPathPen(gs); g.draw(pen); r = RecordingPen(); g.draw(r)
dots = ''.join(f'<circle cx="{a[-1][0]}" cy="{a[-1][1]}" r="1" fill="red"/>' for op, a in r.value if a)
svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1600" viewBox="{vb}"><rect x="-2000" y="-2000" width="4000" height="4000" fill="white"/><g transform="scale(1,-1)"><path d="{pen.getCommands()}" fill="#ccc" stroke="black" stroke-width="0.3"/>{dots}</g></svg>'
open(out, 'w').write(svg)
