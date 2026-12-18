import sys
from PIL import Image, ImageDraw, ImageFont
font, out, text = sys.argv[1], sys.argv[2], sys.argv[3]
f = ImageFont.truetype(font, 400); cols = 6; cw, ch = 400, 520
rows = (len(text) + cols - 1) // cols
im = Image.new('L', (cols * cw, rows * ch), 255); d = ImageDraw.Draw(im)
for i, c in enumerate(text):
    x, y = (i % cols) * cw, (i // cols) * ch
    d.text((x + cw // 2, y + 420), c, font=f, fill=0, anchor='ms'); d.rectangle([x, y, x + cw - 1, y + ch - 1], outline=200)
im.save(out)
