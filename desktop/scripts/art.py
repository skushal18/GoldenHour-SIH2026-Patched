"""Draws the icons and installer pictures from the GoldenHour logo (needs
Pillow). Run again only when the logo changes; the results are committed."""
import os
from PIL import Image, ImageDraw, ImageFont, ImageFilter
HERE = os.path.dirname(os.path.abspath(__file__)); ART = os.path.join(HERE, '..', 'art')
LOGO = Image.open(os.path.join(HERE, '..', '..', 'backend', 'public', 'hospital', 'icons', 'icon-512.png')).convert('RGBA')
NAVY, GOLD = (16, 36, 58, 255), (246, 178, 62, 255)
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans%s.ttf'
def font(size, bold=True): return ImageFont.truetype(FONT % ('-Bold' if bold else ''), size)

def rounded(img, r):
    m = Image.new('L', img.size, 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, img.size[0] - 1, img.size[1] - 1), r, fill=255)
    out = Image.new('RGBA', img.size); out.paste(img, (0, 0), m); return out

def icon(which):
    img = rounded(LOGO, 96)
    if which == 'admin':                      # a navy corner with sliders, so the two never look alike on a taskbar
        d = ImageDraw.Draw(img); d.ellipse((250, 250, 511, 511), fill=NAVY, outline=(255, 255, 255, 255), width=16)
        for y, x in ((330, 420), (380, 345), (430, 400)):
            d.rounded_rectangle((308, y - 7, 453, y + 7), 7, fill=(255, 255, 255, 255)); d.ellipse((x - 20, y - 20, x + 20, y + 20), fill=GOLD)
    return img

for which, title in (('desk', 'ER Desk'), ('admin', 'Admin')):
    img = icon(which)
    img.resize((512, 512)).save(os.path.join(ART, which + '.png'), optimize=True)
    img.save(os.path.join(ART, which + '.ico'), sizes=[(s, s) for s in (16, 20, 24, 32, 40, 48, 64, 128, 256)])
    side = Image.new('RGBA', (164 * 4, 314 * 4), NAVY); d = ImageDraw.Draw(side)
    glow = Image.new('RGBA', side.size); ImageDraw.Draw(glow).ellipse((-120, 760, 780, 1560), fill=(217, 154, 43, 150))
    side.alpha_composite(glow.filter(ImageFilter.GaussianBlur(130)))
    big = img.resize((380, 380), Image.LANCZOS); side.alpha_composite(big, (138, 150))
    for text, y, size, colour in (('GoldenHour', 600, 84, (255, 255, 255, 255)), (title, 706, 68, GOLD)):
        f = font(size); w = d.textlength(text, font=f); ImageDraw.Draw(side).text(((656 - w) / 2, y), text, font=f, fill=colour)
    side.convert('RGB').resize((164, 314), Image.LANCZOS).save(os.path.join(ART, which + '-side.bmp'))
    head = Image.new('RGBA', (600, 228), (255, 255, 255, 255)); head.alpha_composite(img.resize((180, 180), Image.LANCZOS), (396, 24))
    head.convert('RGB').resize((150, 57), Image.LANCZOS).save(os.path.join(ART, which + '-head.bmp'))
