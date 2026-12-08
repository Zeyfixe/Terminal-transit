"""Draw the app icons: obsidian #000000 ground, bone-white TT, red terminal cursor.
- iOS (apple-touch-icon.png): glossy "liquid glass" finish, soft specular sheen, lit glyph.
- Android / manifest (icon-*.png, icon.svg) and favicon: matte, flat, no effects.
Run: python3 tools/icons.py   (writes icons/)"""
import pathlib
from PIL import Image, ImageDraw, ImageFilter, ImageChops

BG, BONE, RED = (0, 0, 0), (232, 228, 216), (235, 0, 0)
# Shapes on a 512 grid, all inside the maskable safe zone (radius 205 from centre).
T = lambda x: [(x, 160, x + 150, 196), (x + 57, 196, x + 93, 334)]
GLYPH = T(94) + T(268)
CURSOR = (346, 358, 418, 374)
out = pathlib.Path(__file__).resolve().parent.parent / "icons"
out.mkdir(exist_ok=True)
hexc = lambda c: "#%02x%02x%02x" % c


def mask(size, rects):
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m); s = size / 512
    for a, b, c, e in rects:
        d.rectangle([round(a * s), round(b * s), round(c * s) - 1, round(e * s) - 1], fill=255)
    return m


def flat(size):
    k = 4; S = size * k
    im = Image.new("RGB", (S, S), BG)
    im.paste(BONE, (0, 0), mask(S, GLYPH)); im.paste(RED, (0, 0), mask(S, [CURSOR]))
    return im.resize((size, size), Image.LANCZOS)


def vgrad(S, top, bottom):
    g = Image.new("RGB", (1, S))
    for y in range(S):
        t = y / (S - 1)
        g.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)))
    return g.resize((S, S))


def glossy(size):
    k = 4; S = size * k; s = S / 512
    # Obsidian ground: pure black.
    im = Image.new("RGB", (S, S), BG)
    # Soft shadow under the glyph.
    gm = mask(S, GLYPH); cm = mask(S, [CURSOR])
    sh = ImageChops.lighter(gm, cm).filter(ImageFilter.GaussianBlur(10 * s))
    sh = ImageChops.offset(sh, 0, round(6 * s)).point(lambda v: int(v * .55))
    im.paste((0, 0, 0), (0, 0), sh)
    # Lit glyph: bone white, slightly brighter at the top; red cursor with a deeper base.
    im.paste(vgrad(S, (250, 247, 238), (214, 209, 196)), (0, 0), gm)
    im.paste(vgrad(S, (255, 40, 40), (200, 0, 0)), (0, 0), cm)
    # Specular sheen: a wide soft ellipse across the top, fading downwards (glass highlight).
    sheen = Image.new("L", (S, S), 0)
    ImageDraw.Draw(sheen).ellipse([-0.25 * S, -0.62 * S, 1.25 * S, 0.47 * S], fill=255)
    sheen = sheen.filter(ImageFilter.GaussianBlur(48 * s))
    fade = vgrad(S, (255,) * 3, (0,) * 3).convert("L").point(lambda v: int(v ** 1.6 / 255 ** 0.6))
    sheen = ImageChops.multiply(sheen, fade).point(lambda v: int(v * .13))
    im.paste((255, 255, 255), (0, 0), sheen)
    # Thin rim light along the top edge.
    rim = Image.new("L", (S, S), 0)
    ImageDraw.Draw(rim).rectangle([0, 0, S, round(3 * s)], fill=255)
    im.paste((255, 255, 255), (0, 0), rim.filter(ImageFilter.GaussianBlur(2 * s)).point(lambda v: int(v * .12)))
    return im.resize((size, size), Image.LANCZOS)


svg = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">', f'<rect width="512" height="512" fill="{hexc(BG)}"/>']
svg += [f'<rect x="{a}" y="{b}" width="{c - a}" height="{d - b}" fill="{f}"/>' for f, (a, b, c, d) in [(hexc(BONE), r) for r in GLYPH] + [(hexc(RED), CURSOR)]]
(out / "icon.svg").write_text("".join(svg) + "</svg>\n")
for size, name in [(192, "icon-192.png"), (512, "icon-512.png"), (32, "favicon-32.png")]:
    flat(size).save(out / name, optimize=True)
glossy(180).save(out / "apple-touch-icon.png", optimize=True)
glossy(1024).save("/tmp/apple-preview-1024.png")
