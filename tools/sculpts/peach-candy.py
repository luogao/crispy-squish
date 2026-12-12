"""Bake the three registered peach wrappers. Run: uv run tools/sculpts/peach-candy.py"""
# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy", "Pillow"]
# ///
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ART = Path(__file__).resolve().parents[2] / "public" / "art"
SIZE = 1024
FACE_X, EYE_Y = .523, .458  # image/glTF UVs, V increases downwards


def paint_wrapper(name, colors, blush, *, sugar=False):
    coord = (np.arange(SIZE) + .5) / SIZE
    u, v = np.meshgrid(coord, coord)
    # Four broad bands of pigment flow around the wrapper without a back seam.
    wave = np.sin(2 * np.pi * (u - FACE_X)) * .105 + np.cos(4 * np.pi * (u - .32)) * .022
    height = np.clip(v - wave * np.sin(np.pi * v), 0, 1)
    stops = (0, .34, .49, .71, 1)
    channels = np.array(colors).T
    rgb = np.stack([np.interp(height, stops, channel) for channel in channels], axis=-1)
    image = Image.fromarray(np.uint8(rgb))
    if sugar:
        # Engraved sugar stars stay sparse and clear of the face.
        stars = ImageDraw.Draw(image, "RGBA")
        rng = np.random.default_rng(4973)
        for x, y, r in rng.uniform((.02, .16, .003), (.98, .82, .0075), (36, 3)):
            if abs(x - FACE_X) < .10 and abs(y - EYE_Y) < .10:
                continue
            x, y, r = x * SIZE, y * SIZE, r * SIZE
            stars.polygon([(x, y-r*1.6), (x+r*.4, y-r*.35), (x+r, y),
                           (x+r*.35, y+r*.3), (x, y+r*1.6), (x-r*.3, y+r*.3),
                           (x-r, y), (x-r*.35, y-r*.3)], fill=(255, 255, 253, 185))

    # The imprint has the same footprint at all three chocolate/sugar ratios.
    # Draw locally at 4x so the eyes and smile remain clean in the small tray card.
    x0, y0, w, h = 440, 425, 194, 116
    aa = 4
    art = Image.new("RGBA", (w * aa, h * aa))
    pen = ImageDraw.Draw(art)
    def xy(x, y):
        return ((x * SIZE - x0) * aa, (y * SIZE - y0) * aa)
    def oval(x, y, rx, ry, color):
        pen.ellipse([xy(x-rx, y-ry), xy(x+rx, y+ry)], fill=color)

    for side in (-1, 1):
        x = FACE_X + side * .033
        oval(x, EYE_Y, .0064, .0190, "#49303b")
        oval(x-.0018, EYE_Y-.0067, .0017, .0036, "#ffebbf")
        oval(FACE_X + side * .055, EYE_Y+.022, .0122, .0094, blush)
    t = np.linspace(-1, 1, 48)
    smile = [xy(FACE_X + .0077 * n, EYE_Y + .009 + .009 * (1-n*n)) for n in t]
    pen.line(smile, fill="#77434a", width=5 * aa)
    for x, y in (smile[0], smile[-1]):
        pen.ellipse((x-2.5*aa, y-2.5*aa, x+2.5*aa, y+2.5*aa), fill="#77434a")
    art = art.resize((w, h), Image.Resampling.LANCZOS)
    image.paste(art, (x0, y0), art)
    # Twice as many columns as rows gives the spherical wrap even texel density.
    image = image.resize((SIZE, SIZE // 2), Image.Resampling.LANCZOS)
    image.save(ART / (name + ".jpg"), quality=94, subsampling=0, optimize=True)


if __name__ == "__main__":
    paint_wrapper("peach", [(250,110,159), (247,101,150), (252,155,164),
                            (255,229,205), (255,240,218)], "#f27686")
    paint_wrapper("peach-sugar", [(245,242,255), (241,244,255), (255,242,249),
                                  (255,251,231), (253,242,213)], "#f398aa", sugar=True)
    paint_wrapper("peach-chocolate", [(163,98,81), (150,82,71), (180,110,91),
                                      (205,151,117), (212,169,130)], "#ef9aa2")
