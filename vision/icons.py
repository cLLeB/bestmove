"""Draws the pawn icons for every platform from one SVG."""
import io, sys
from pathlib import Path
import resvg_py
from PIL import Image
PAWN = '''<path d="M24 60c0-6 4-8 6.5-13 1-2 1.400-4 1.500-5.500h12c.1 1.500.5 3.500 1.500 5.500C48 52 52 54 52 60z" fill="#1b1b1b"/><rect x="28" y="37.500" width="20" height="5" rx="2.500" fill="#1b1b1b"/><circle cx="38" cy="26.500" r="12.500" fill="#1b1b1b"/><ellipse cx="33.500" cy="26" rx="1.900" ry="2.600" fill="#fff"/><ellipse cx="42.500" cy="26" rx="1.900" ry="2.600" fill="#fff"/><path d="M35 31.200q3 2.600 6 0" fill="none" stroke="#fff" stroke-width="1.700" stroke-linecap="round"/>'''
ROUND = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="2 2 72 72"><circle cx="38" cy="38" r="33.500" fill="#fff" stroke="#1b1b1b" stroke-width="3.500"/>{PAWN}</svg>'
MASK = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-14 -14 104 104"><rect x="-14" y="-14" width="104" height="104" fill="#fff"/>{PAWN}</svg>'
root = Path(sys.argv[1])
png = lambda svg, n: Image.open(io.BytesIO(bytes(resvg_py.svg_to_bytes(svg_string=svg, width=n, height=n)))).convert("RGBA")
(root / "site/icon.svg").write_text(ROUND)
for n in (192, 512):
    im = Image.new("RGBA", (n, n), "white"); p = png(ROUND, n); im.alpha_composite(p); im.convert("RGB").save(root / f"site/icon-{n}.png")
png(MASK, 512).convert("RGB").save(root / "site/icon-mask.png")
png(ROUND, 512).save(root / "windows/icons/icon.png")
png(ROUND, 256).save(root / "windows/icons/icon.ico", sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])
