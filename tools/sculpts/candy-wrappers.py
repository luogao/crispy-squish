"""Bake the five foil-free candy wrappers. Run: uv run tools/sculpts/candy-wrappers.py"""
# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy", "Pillow"]
# ///
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageColor, ImageDraw

ART = Path(__file__).resolve().parents[2] / "public" / "art"
W, H = 1536, 768
FACE = .524
SHELLS = {
    "berry": ("e77aaf", "f7a5be", "ffe4ca"),
    "custard": ("bc794f", "f1bf89", "ffe1ac"),
    "matcha": ("81ba91", "b2d394", "e6e5b1"),
    "mandarin": ("ffa650", "ffb65f", "ffe0a2"),
    "strawberry": ("ec6981", "f98589", "ffe0c3"),
}
SUGAR = ("e6e2f0", "fff1e8", "fffae0")
COCOA = ("9d6054", "b87566", "ddb18e")


def rgb(value):
    return np.asarray(ImageColor.getrgb("#" + value), dtype=float)


def bake(kind, variant, palette):
    u, v = np.meshgrid((np.arange(W) + .5) / W, (np.arange(H) + .5) / H)
    angle = math.tau * (u - .5)
    tint = np.clip(v + .036*np.sin(angle*2 + .3)*np.sin(np.pi*v), 0, 1)
    top, middle, base = map(rgb, palette)
    body = middle + (base-middle) * np.clip((tint-.46)*2.25, 0, 1)[:, :, None]
    # Thick caramel dripping over a custard pudding; a mint leaf cap, a ripple
    # of strawberry icing, and broad fruit-colour gradients distinguish the toys.
    if kind in ("berry", "matcha", "custard"):
        if kind == "custard":
            edge = .305 + .077*np.cos(3*angle+.32)**10 + .035*np.sin(4*angle)
        elif kind == "berry":
            edge = .25 + .055*np.sin(2*angle) + .030*np.sin(5*angle)
            ribbon = np.exp(-((v - (.69 + .032*np.sin(7*angle))) / .024)**2)
            body += (rgb("ffebdf") - body) * ribbon[:, :, None] * .76
        else:
            edge = .28 + .037*np.sin(4*angle) + .022*np.cos(7*angle)
        coverage = np.clip((edge-v)*120 + .5, 0, 1)
        body += (top-body) * coverage[:, :, None]
    else:
        top_mix = np.clip((.51 - tint)/.4, 0, 1)
        body += (top-body) * top_mix[:, :, None]
    pic = Image.fromarray(np.uint8(np.clip(body, 0, 255)))
    draw = ImageDraw.Draw(pic)

    def xy(x, y):
        return (round(x*W), round(y*H))
    def oval(x, y, w, h, color):
        draw.ellipse([xy(x-w,y-h), xy(x+w,y+h)], fill=color)
    def path(points, color, width):
        line = [xy(x,y) for x, y in points]
        draw.line(line,fill=color,width=width,joint="curve")
        r = width*.47
        for x,y in (line[0],line[-1]):
            draw.ellipse((x-r,y-r,x+r,y+r),fill=color)

    if kind == "strawberry":
        # Three rows of screen-printed pips are deliberately sparse. The face
        # and pale bottom stay quiet, so details survive thumbnail reduction.
        for row, (v0, count) in enumerate(((.26,16),(.405,20),(.575,19),(.715,15))):
            for col in range(count):
                x = (col + .5*(row % 2) + .22) / count
                y = v0 + .013*math.sin(col*2.3 + row)
                if abs(x-FACE)<.083 and .33<y<.63:
                    continue
                seed = "#ffe3af" if variant != "chocolate" else "#e3b992"
                oval(x,y,.0031+.0008*math.sin(col),.014,seed)
    elif kind in ("mandarin", "matcha"):
        # Paired short painted pips evoke citrus zest / tender tea leaves.
        accent = {"mandarin":"#ffc585","matcha":"#c4e0a4"}[kind]
        if variant == "chocolate":
            accent = "#c58a74"
        if variant == "sugar":
            accent = "#e8d7d0"
        for n in range(10):
            x = .015+n*.099
            for row in range(2):
                y = .25+row*.39+.035*math.sin(n*2.45)
                path([(x,y),(x+.006,y-.011)],accent,4)
                path([(x+.011,y+.008),(x+.014,y-.002)],accent,3)

    if kind in ("mandarin", "strawberry"):
        eye, blush = "#503143", "#f68898"
        if variant == "chocolate":
            blush = "#f0acab"
        ey = .442 if kind == "mandarin" else .445
        if kind == "mandarin":
            oval(FACE-.035,ey,.0065,.022,eye)
            oval(FACE-.037,ey-.008,.0019,.004,"#fff5db")
            x = FACE+.035
            path([(x-.008,ey+.003),(x,ey-.009),(x+.008,ey+.003)],eye,6)
            for side in (-1,1):
                oval(FACE+.060*side,ey+.028,.011,.010,blush)
            steps = np.linspace(-1,1,32)
            path([(FACE+.009*t,ey+.024+.009*(1-t*t)) for t in steps],eye,5)
        else:
            for side in (-1,1):
                x = FACE+side*.034
                oval(x,ey,.0064,.0195,eye)
                oval(x-.0018,ey-.007,.0018,.004,"#fff1d9")
                x += side*.022
                heart = [(x-.009,ey+.023),(x-.006,ey+.016),(x,ey+.021),
                         (x+.006,ey+.016),(x+.009,ey+.023),(x,ey+.035)]
                draw.polygon([xy(*p) for p in heart],fill=blush)
            oval(FACE,ey+.027,.0047,.0085,eye)
    pic = pic.resize((1024,512),Image.Resampling.LANCZOS)
    suffix = "" if variant == "default" else "-" + variant
    pic.save(ART / (kind + suffix + ".jpg"),quality=91,subsampling=0,optimize=True)


if __name__ == "__main__":
    for toy, colors in SHELLS.items():
        bake(toy,"default",colors)
        if toy in ("mandarin","strawberry"):
            bake(toy,"sugar",SUGAR)
            bake(toy,"chocolate",COCOA)
