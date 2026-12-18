import sys
from PIL import Image, ImageDraw, ImageFont
F, LOGO, OUT = sys.argv[1:4]
img = Image.new('RGB',(1600, 1840),(29,34,43)); d=ImageDraw.Draw(img); ink=(242,239,234); grey=(140,150,160)
logo = Image.open(LOGO).convert('RGB'); w,h=logo.size
crop = logo.crop((int(w*480/4096), int(h*1160/4096), int(w*3640/4096), int(h*2890/4096))); crop=crop.resize((int(crop.width*260/crop.height),260))
img.paste(crop,(40,30)); d.text((40,300),'logo',font=ImageFont.truetype(F,28),fill=grey)
d.text((700,250),'argi',font=ImageFont.truetype(F,300),fill=ink,anchor='ls'); d.text((700,300),'argi pilot font',font=ImageFont.truetype(F,28),fill=grey)
d.text((40,450),'abcdefghijklm',font=ImageFont.truetype(F,120),fill=ink,anchor='ls')
d.text((40,590),'nopqrstuvwxyz',font=ImageFont.truetype(F,120),fill=ink,anchor='ls')
d.text((40,740),'downloads revenue ratings',font=ImageFont.truetype(F,96),fill=ink,anchor='ls')
d.text((40,860),'new reviews per day',font=ImageFont.truetype(F,96),fill=ink,anchor='ls')
d.text((40,980),'the quick brown fox jumps over the lazy dog',font=ImageFont.truetype(F,64),fill=ink,anchor='ls')
d.text((40,1080),'small size: android crash rates and release status for every app',font=ImageFont.truetype(F,32),fill=ink,anchor='ls')
d.text((40,1140),'tiny: what is live, what is in review, what is in testing',font=ImageFont.truetype(F,18),fill=ink,anchor='ls')
d.text((40,1290),'€1,284.50  +12.4%  3.4M',font=ImageFont.truetype(F,120),fill=ink,anchor='ls')
d.text((40,1410),'0123456789 €$£%#&@?!()*+−–/',font=ImageFont.truetype(F,80),fill=ink,anchor='ls')
d.text((40,1500),'downloads: 12,480 (+8%) – revenue €3.2K – rating 4.67',font=ImageFont.truetype(F,44),fill=ink,anchor='ls')
d.text((40,1640),'ABCDEFGHIJKLMNOPQRSTUVWXYZ',font=ImageFont.truetype(F,96),fill=ink,anchor='ls')
d.text((40,1770),'App Store · Google Play · Revenue Today',font=ImageFont.truetype(F,96),fill=ink,anchor='ls')
img.save(OUT)
