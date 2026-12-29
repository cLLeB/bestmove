"""Draws realistic chess boards, used to train and test the board reader.

Needs a checkout of lichess-org/lila (public/piece, public/images/board), whose
piece sets are open source. Sets without a clear open licence are never used
for training: they are kept as unseen test sets.
"""
import io, math, os, random, re
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

LILA = Path(os.environ.get("LILA", "lila")) / "public"
CLASSES = ["xx", "wP", "wN", "wB", "wR", "wQ", "wK", "bP", "bN", "bB", "bR", "bQ", "bK"]
FEN_CLASS = {c: i + 1 for i, c in enumerate("PNBRQKpnbrqk")}

# "mono" is a one-colour base set, "disguised" makes every piece look the same,
# "letter"/"shapes"/"kiwen-suwi"/"minimal-warmth" are symbols rather than pieces.
SKIP = {"mono", "disguised", "kiwen-suwi", "shapes", "minimal-warmth"}
UNSEEN = {"alpha", "chess7", "companion", "leipzig", "reillycraig", "riohacha",
          "shahi-ivory-brown", "totoy", "papercut"}


def all_sets():
    return sorted(p.name for p in (LILA / "piece").iterdir() if p.is_dir() and p.name not in SKIP)


def train_sets():
    return [s for s in all_sets() if s not in UNSEEN]


@lru_cache(maxsize=None)
def piece_image(name, code):
    cached = Path(os.environ["PIECES"]) / f"{name}_{code}.png" if "PIECES" in os.environ else None
    if cached and cached.exists():
        return Image.open(cached).convert("RGBA")
    im = load_piece(name, code)
    if cached:
        cached.parent.mkdir(parents=True, exist_ok=True)
        im.save(cached)
    return im


def load_piece(name, code):
    import resvg_py
    d = LILA / "piece" / name
    for ext in ("svg", "webp", "png"):
        p = d / f"{code}.{ext}"
        if p.exists():
            break
    else:
        raise FileNotFoundError(f"{name}/{code}")
    if ext == "svg":
        svg = p.read_text(encoding="utf-8")
        head = svg[:svg.index(">", svg.index("<svg")) + 1]
        if "viewBox" in head:  # some files carry sizes the renderer rejects
            svg = svg.replace(head, re.sub(r'\s(width|height)="[^"]*"', "", head), 1)
        raw = bytes(resvg_py.svg_to_bytes(svg_string=svg, width=160, height=160))
        im = Image.open(io.BytesIO(raw)).convert("RGBA")
    else:
        im = Image.open(p).convert("RGBA")
    if im.size != (160, 160):
        im = im.resize((160, 160), Image.LANCZOS)
    return im


@lru_cache(maxsize=4096)
def piece_scaled(name, code, px):
    return piece_image(name, code).resize((px, px), Image.LANCZOS)


@lru_cache(maxsize=None)
def board_images():
    d = LILA / "images" / "board"
    out = []
    for p in sorted(d.iterdir()):
        if not p.is_file() or any(t in p.name for t in ("thumbnail", "orig", "last-move", "premove", "selected", "move-dest", "ncf")):
            continue
        try:
            im = Image.open(p).convert("RGB")
        except Exception:
            continue
        if im.width == im.height:
            out.append(im.resize((800, 800), Image.LANCZOS))
    return out


# Light and dark square colours of common sites and books.
PAIRS = [((235, 236, 208), (115, 149, 82)), ((238, 238, 210), (118, 150, 86)), ((240, 217, 181), (181, 136, 99)),
         ((222, 227, 230), (140, 162, 173)), ((234, 233, 210), (75, 115, 153)), ((255, 255, 255), (150, 150, 150)),
         ((255, 255, 255), (200, 200, 200)), ((237, 214, 176), (184, 135, 98)), ((220, 220, 220), (171, 171, 171)),
         ((245, 219, 195), (187, 87, 70)), ((240, 241, 240), (132, 118, 186)), ((227, 193, 111), (184, 139, 74)),
         ((255, 255, 221), (134, 166, 102)), ((233, 237, 204), (119, 153, 84)), ((110, 110, 110), (60, 60, 60)),
         ((157, 172, 189), (91, 109, 130)), ((250, 243, 221), (164, 121, 88)), ((236, 236, 236), (193, 193, 142))]

FONTS = [f for f in (r"C:\Windows\Fonts\arialbd.ttf", r"C:\Windows\Fonts\segoeuib.ttf", r"C:\Windows\Fonts\segoeui.ttf",
                     r"C:\Windows\Fonts\verdana.ttf", r"C:\Windows\Fonts\georgia.ttf", r"C:\Windows\Fonts\calibrib.ttf",
                     r"C:\Windows\Fonts\timesbd.ttf", r"C:\Windows\Fonts\tahomabd.ttf", r"C:\Windows\Fonts\arial.ttf")
         if os.path.exists(f)]


@lru_cache(maxsize=512)
def font(path, px):
    return ImageFont.truetype(path, px)


def random_pair(rng):
    if rng.random() < 0.55:
        a, b = rng.choice(PAIRS)
        j = lambda c: tuple(int(np.clip(v + rng.gauss(0, 6), 0, 255)) for v in c)
        return j(a), j(b)
    while True:
        a = tuple(rng.randint(0, 255) for _ in range(3))
        b = tuple(rng.randint(0, 255) for _ in range(3))
        la, lb = (0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2] for c in (a, b))
        if la - lb > 28:
            return a, b


def base_board(rng, s):
    """Empty board, s pixels per square, plus its light and dark colours."""
    k = rng.random()
    if k < 0.3 and board_images():
        im = rng.choice(board_images()).resize((s * 8, s * 8), Image.BILINEAR)
        px = im.load()
        return im.copy(), px[s // 2, s // 2], px[s + s // 2, s // 2]
    light, dark = random_pair(rng)
    im = Image.new("RGB", (s * 8, s * 8), light)
    d = ImageDraw.Draw(im)
    hatch = k > 0.94
    for j in range(8):
        for i in range(8):
            if (i + j) & 1:
                box = (i * s, j * s, i * s + s - 1, j * s + s - 1)
                if hatch:
                    step = max(3, s // rng.randint(8, 12))
                    tile = Image.new("RGB", (s, s), (255, 255, 255))
                    t = ImageDraw.Draw(tile)
                    for q in range(-s, s, step):
                        t.line((q, s, q + s, 0), fill=(0, 0, 0), width=1)
                    im.paste(tile, box[:2])
                else:
                    d.rectangle(box, fill=dark)
    if hatch:
        for j in range(0, 8):
            for i in range(0, 8):
                if not (i + j) & 1:
                    d.rectangle((i * s, j * s, i * s + s - 1, j * s + s - 1), fill=(255, 255, 255))
        light, dark = (255, 255, 255), (150, 150, 150)
    if rng.random() < 0.05:
        for q in range(9):
            d.line((q * s, 0, q * s, 8 * s), fill=(40, 40, 40))
            d.line((0, q * s, 8 * s, q * s), fill=(40, 40, 40))
    return im, light, dark


def tint(im, box, color, alpha):
    x0, y0, x1, y1 = box
    patch = im.crop(box)
    im.paste(Image.blend(patch, Image.new("RGB", (x1 - x0, y1 - y0), color), alpha), (x0, y0))


HILITES = [(255, 255, 51), (155, 199, 0), (246, 246, 105), (20, 85, 30), (235, 97, 80), (82, 176, 220),
           (255, 170, 0), (185, 202, 67), (130, 151, 105), (0, 120, 215)]


def draw_board(rng, grid, s, set_name, white_bottom=True, clean=False):
    """grid: 8x8 class ids as seen on screen (row 0 on top). Returns (image, labels)."""
    im, light, dark = base_board(rng, s)
    labels = None
    if not clean:
        if rng.random() < 0.6:
            col, a = rng.choice(HILITES), rng.uniform(0.3, 0.85)
            for _ in range(rng.choice([1, 2, 2, 2, 3])):
                i, j = rng.randrange(8), rng.randrange(8)
                tint(im, (i * s, j * s, i * s + s, j * s + s), col, a)
        if rng.random() < 0.12:
            i, j = rng.randrange(8), rng.randrange(8)
            yy, xx = np.mgrid[0:s, 0:s]
            rad = np.clip(1.15 - np.hypot(xx - s / 2, yy - s / 2) / (s * 0.62), 0, 1)[..., None]
            p = np.asarray(im.crop((i * s, j * s, i * s + s, j * s + s)), np.float32)
            im.paste(Image.fromarray((p * (1 - rad) + np.array([255, 0, 0]) * rad).astype(np.uint8)), (i * s, j * s))
    inside = rng.random()
    labels = "none"
    if inside < 0.65:
        labels = rng.choice(["lichess", "chesscom", "chesscom", "br"])
        draw_labels(rng, im, s, light, dark, white_bottom, labels)
    # pieces
    k = rng.uniform(0.82, 1.02)
    pw = max(8, int(round(s * k)))
    ox = (s - pw) // 2 + rng.choice([0, 0, 0, 1, -1])
    oy = (s - pw) // 2 + rng.choice([0, 0, 0, 1, -1]) - int(s * rng.choice([0, 0, 0.03]))
    shadow = rng.random() < 0.12
    for j in range(8):
        for i in range(8):
            c = grid[j][i]
            if not c:
                continue
            p = piece_scaled(set_name, CLASSES[c], pw)
            pos = (i * s + ox, j * s + oy)
            if shadow:
                sh = Image.new("RGBA", p.size, (0, 0, 0, 0))
                sh.putalpha(p.getchannel("A").point(lambda v: int(v * 0.35)))
                im.paste(sh, (pos[0] + max(1, s // 30), pos[1] + max(1, s // 22)), sh)
            im.paste(p, pos, p)
    if not clean:
        overlays(rng, im, s, grid)
    return im, labels


def draw_labels(rng, im, s, light, dark, white_bottom, style):
    d = ImageDraw.Draw(im)
    px = max(7, int(s * rng.uniform(0.17, 0.27)))
    f = font(rng.choice(FONTS), px)
    pad = max(1, int(s * rng.uniform(0.02, 0.06)))
    for q in range(8):
        rank = str(8 - q) if white_bottom else str(q + 1)
        file = "abcdefgh"[q] if white_bottom else "hgfedcba"[q]
        if style == "chesscom":
            c = dark if q % 2 == 0 else light
            d.text((pad, q * s + pad), rank, font=f, fill=c, anchor="lt")
            c = dark if (q + 7) % 2 == 0 else light
            d.text(((q + 1) * s - pad, 8 * s - pad), file, font=f, fill=c, anchor="rb")
        else:
            c = dark if (q + 7) % 2 == 0 else light
            d.text((8 * s - pad, q * s + pad), rank, font=f, fill=c, anchor="rt")
            d.text((q * s + pad, 8 * s - pad) if style == "lichess" else ((q + 1) * s - pad, 8 * s - pad),
                   file, font=f, fill=c, anchor="lb" if style == "lichess" else "rb")


def overlays(rng, im, s, grid):
    d = ImageDraw.Draw(im, "RGBA")
    if rng.random() < 0.3:  # legal-move dots and capture rings
        col = rng.choice([(0, 0, 0, 36), (20, 85, 30, 128), (0, 0, 0, 60), (80, 80, 80, 120)])
        for _ in range(rng.randint(1, 8)):
            i, j = rng.randrange(8), rng.randrange(8)
            cx, cy = i * s + s / 2, j * s + s / 2
            if grid[j][i]:
                r = s * 0.46
                d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=col, width=max(2, s // 11))
            else:
                r = s * rng.uniform(0.11, 0.18)
                d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=col)
    if rng.random() < 0.3:  # arrows
        for _ in range(rng.randint(1, 3)):
            col = rng.choice([(21, 120, 27), (255, 170, 0), (0, 48, 136), (136, 32, 32), (72, 193, 249)]) + (rng.randint(110, 215),)
            a = [(rng.randrange(8) + .5) * s for _ in range(2)]
            b = [(rng.randrange(8) + .5) * s for _ in range(2)]
            L = math.hypot(b[0] - a[0], b[1] - a[1])
            if L < s:
                continue
            ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L
            w = s * rng.uniform(0.1, 0.22)
            e = (b[0] - ux * w * 2, b[1] - uy * w * 2)
            layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
            q = ImageDraw.Draw(layer)
            q.line((*a, *e), fill=col, width=max(2, int(w)))
            q.polygon([tuple(b), (e[0] - uy * w * 1.5, e[1] + ux * w * 1.5), (e[0] + uy * w * 1.5, e[1] - ux * w * 1.5)], fill=col)
            im.paste(layer, (0, 0), layer)
    if rng.random() < 0.15:  # move-quality badge on a corner
        i, j = rng.randrange(8), rng.randrange(8)
        r, cx, cy = s * 0.18, i * s + s * 0.9, j * s + s * 0.1
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=rng.choice([(129, 182, 76, 255), (250, 65, 45, 255), (38, 194, 163, 255)]))
    if rng.random() < 0.12:  # mouse pointer
        x, y, k = rng.uniform(0, 8 * s), rng.uniform(0, 8 * s), rng.uniform(14, 30)
        d.polygon([(x, y), (x, y + k), (x + k * .28, y + k * .75), (x + k * .7, y + k * .7)], fill=(255, 255, 255, 255), outline=(0, 0, 0, 255))


def degrade(rng, im):
    """Rescaling, colour shifts and compression that screenshots go through."""
    if rng.random() < 0.5:
        k = rng.uniform(0.6, 1.4)
        im = im.resize((max(64, int(im.width * k)), max(64, int(im.height * k))), rng.choice([Image.BILINEAR, Image.BICUBIC, Image.LANCZOS]))
    if rng.random() < 0.2:
        im = im.filter(ImageFilter.GaussianBlur(rng.uniform(0.3, 1.1)))
    if rng.random() < 0.4:
        a = np.asarray(im, np.float32)
        a = a * np.array([rng.uniform(0.75, 1.1) for _ in range(3)], np.float32) * rng.uniform(0.7, 1.12) + rng.uniform(-12, 12)
        im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    if rng.random() < 0.05:
        im = im.convert("L").convert("RGB")
    if rng.random() < 0.35:
        b = io.BytesIO()
        im.save(b, "JPEG", quality=rng.randint(35, 92))
        im = Image.open(io.BytesIO(b.getvalue())).convert("RGB")
    return im


def fen_grid(board_fen, white_bottom=True):
    g = []
    for row in board_fen.split("/"):
        r = []
        for ch in row:
            r += [0] * int(ch) if ch.isdigit() else [FEN_CLASS[ch]]
        g.append(r)
    return g if white_bottom else [r[::-1] for r in g[::-1]]


def random_grid(rng):
    dens = rng.uniform(0.15, 0.7)
    return [[rng.randint(1, 12) if rng.random() < dens else 0 for _ in range(8)] for _ in range(8)]


if __name__ == "__main__":  # render every piece once
    for s in all_sets():
        try:
            for c in CLASSES[1:]:
                piece_image(s, c)
        except Exception as e:
            print("skipped", s, c, e)
