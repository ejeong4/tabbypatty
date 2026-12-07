# Draws the tabbypatty mark (a hamburger: three bars) as PNG icons.
# Usage: python3 dev/make-icons.py   (writes extension/icons/icon-{16,32,48,128}.png)
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "extension" / "icons"
TILE = (17, 17, 17, 255)
INK = (255, 255, 255, 255)
SS = 8  # supersample for smooth edges

def icon(size: int) -> Image.Image:
    s = size * SS
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.22), fill=TILE)
    u = s / 24  # one unit of a 24x24 grid
    stroke = (2.6 if size <= 32 else 2.0) * u
    # Hamburger: three equal bars with rounded ends.
    for y in (7.5, 12, 16.5):
        d.rounded_rectangle([5.5 * u, y * u - stroke / 2, 18.5 * u, y * u + stroke / 2], radius=stroke / 2, fill=INK)
    return img.resize((size, size), Image.LANCZOS)

OUT.mkdir(parents=True, exist_ok=True)
for size in (16, 32, 48, 128):
    icon(size).save(OUT / f"icon-{size}.png")
    print("wrote", OUT / f"icon-{size}.png")
