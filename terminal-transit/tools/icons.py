"""Draw the app icon (black ground, bone-white TT, red terminal cursor) as SVG and PNGs.
Run: python3 tools/icons.py   (writes icons/)"""
import pathlib
from PIL import Image, ImageDraw

BG, BONE, RED = "#000000", "#e8e4d8", "#eb0000"
# Shapes on a 512 grid, all inside the maskable safe zone (radius 205 from centre).
T = lambda x: [(x, 160, x + 150, 196), (x + 57, 196, x + 93, 334)]
SHAPES = [(BONE, r) for r in T(94) + T(268)] + [(RED, (346, 358, 418, 374))]
out = pathlib.Path(__file__).resolve().parent.parent / "icons"
out.mkdir(exist_ok=True)
svg = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">', f'<rect width="512" height="512" fill="{BG}"/>']
svg += [f'<rect x="{a}" y="{b}" width="{c - a}" height="{d - b}" fill="{f}"/>' for f, (a, b, c, d) in SHAPES]
(out / "icon.svg").write_text("".join(svg) + "</svg>\n")
for size, name in [(180, "apple-touch-icon.png"), (192, "icon-192.png"), (512, "icon-512.png"), (32, "favicon-32.png")]:
    k = 4  # supersample for crisp edges
    im = Image.new("RGB", (size * k, size * k), BG)
    d = ImageDraw.Draw(im)
    s = size * k / 512
    for f, (a, b, c, e) in SHAPES:
        d.rectangle([round(a * s), round(b * s), round(c * s) - 1, round(e * s) - 1], fill=f)
    im.resize((size, size), Image.LANCZOS).save(out / name, optimize=True)
