"""Bake two expressions into a single texture. Run: uv run tools/sculpts/fox-print.py"""
# /// script
# requires-python = ">=3.10"
# dependencies = ["Pillow"]
# ///
from pathlib import Path
from PIL import Image, ImageDraw

# Each panel has a face print and a row of solid swatches for the sculpt.
palette = ['#fc9b4c', '#fff1ce', '#ffae94', '#fff8e2', '#ffbd32', '#83d798']
ink = '#552b30'
art = Image.new('RGB', (2048, 1024), palette[0])
pen = ImageDraw.Draw(art)

for page in (0, 1):
    def xy(x, y):
        return ((x + page*512)*2, y*2)

    def oval(x, y, w, h, color):
        pen.ellipse([xy(x-w, y-h), xy(x+w, y+h)], fill=color)

    for index, color in enumerate(palette):
        pen.rectangle([xy(80*index, 448), xy(80*index + 80, 512)], fill=color)

    # The two cream cheeks meet at a scalloped nose. Coordinates match the
    # spherical face projection on the front of the head in make-toys.py.
    for side in (-1, 1):
        path = [xy(256+side*x, 235 - 42*(x/120)*(2-x/120) + .00004*max(0,x-130)**3)
                for x in range(200)]
        path += [xy(256+side*x, 340 - .0029*x*x) for x in range(199,-1,-1)]
        pen.polygon(path,fill=palette[1])
        x = 256+side*90
        if page and side == -1:
            oval(x, 239, 16, 23, ink)
            oval(x-4, 232, 5, 6, '#fffbef')
            oval(x+6, 247, 2.5, 3, '#ffcb9b')
        else:
            pts = [xy(x+24*t/20, 233 + 10*(1-(t/20)**2)) for t in range(-20,21)]
            pen.line(pts, fill=ink, width=17)
            for dx in (-24,24):
                oval(x+dx,233,4,4,ink)
        oval(x+side*33, 266, 23, 11, '#fa8284')
        for i in range(3):
            oval(256+side*(117+i*14), 174-(i%2)*6, 3.8, 4, palette[1])
    if page:
        # Two strawberry hearts show up only in the awake panel.
        for x,y,r in [(117,131,14),(145,111,8)]:
            oval(x-r*.46, y, r*.54, r*.57, '#e94158')
            oval(x+r*.46, y, r*.54, r*.57, '#e94158')
            pen.polygon([xy(x-r,y), xy(x+r,y), xy(x,y+r*1.18)], fill='#e94158')
            oval(x-r*.48,y-r*.16,r*.16,r*.13,'#fff0dc')
    for j in (-1,0,1):
        oval(256+j*17,160+abs(j)*7,4.5,12,palette[1])
    oval(256, 255, 16, 10, ink)
    oval(256, 260, 11, 9, ink)
    oval(251, 251, 4, 2, '#cf7972')

art.resize((1024,512), Image.Resampling.LANCZOS).save(
    Path(__file__).resolve().parents[2]/'public/art/peach-fox.jpg',
    quality=96, subsampling=0, optimize=True)
