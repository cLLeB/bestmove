"""Makes fake full screenshots (page clutter + a board somewhere) with known answers."""
import json, os, random, sys
from multiprocessing import Pool
from pathlib import Path
from PIL import Image, ImageDraw
import render as R

SCREENS = [(1280, 800), (1920, 1080), (2560, 1440), (1080, 2400), (1080, 2340), (720, 1600), (1200, 1920), (1920, 1200), (1366, 768), (390, 844)]
WORDS = "opening defence analysis next game rating bishop time chat home puzzles learn watch news settings review white black resign draw king attack plan".split()


def page(rng, fen, set_name):
    W, H = rng.choice(SCREENS)
    dark = rng.random() < 0.5
    bg = tuple(rng.randint(15, 60) for _ in range(3)) if dark else tuple(rng.randint(215, 255) for _ in range(3))
    ink = (215, 215, 215) if dark else (40, 40, 40)
    im = Image.new("RGB", (W, H), bg)
    d = ImageDraw.Draw(im)
    for _ in range(rng.randint(3, 14)):  # panels and buttons
        x, y = rng.randrange(W), rng.randrange(H)
        d.rounded_rectangle((x, y, x + rng.randint(30, W // 2), y + rng.randint(20, H // 3)), rng.randint(0, 14),
                            fill=tuple(min(255, max(0, c + rng.randint(-25, 40))) for c in bg))
    for _ in range(rng.randint(20, 90)):  # text
        f = R.font(rng.choice(R.FONTS), rng.choice([11, 13, 14, 16, 18, 24, 34]))
        d.text((rng.randrange(W), rng.randrange(H)), " ".join(rng.choices(WORDS, k=rng.randint(1, 9))), font=f, fill=ink)
    if rng.random() < 0.3:  # move table / calendar style grid
        x, y, c = rng.randrange(W), rng.randrange(H), rng.randint(14, 40)
        for a in range(9):
            for b in range(9):
                if (a + b) % 2 or rng.random() < .5:
                    d.rectangle((x + a * c, y + b * c, x + a * c + c - 2, y + b * c + c - 2), fill=tuple(rng.randint(0, 255) for _ in range(3)))
    side = min(W, H)
    full = W < H and rng.random() < 0.6
    s = side // 8 if full else rng.randint(max(20, side // 32), side // 8)
    wb = rng.random() < 0.6
    grid = R.fen_grid(fen.split()[0], wb)
    b, labels = R.draw_board(rng, grid, s, set_name, wb)
    size = s * 8
    if rng.random() < 0.4 and not full:  # fractional display scaling
        size = int(s * 8 * rng.uniform(0.8, 1.0))
        b = b.resize((size, size), Image.BICUBIC)
    x = 0 if full else rng.randint(0, W - size)
    y = rng.randint(0, H - size)
    im.paste(b, (x, y))
    return im, dict(x=x, y=y, size=size, grid=[c for r in grid for c in r], white_bottom=wb, labels=labels, set=set_name, w=W, h=H, fen=fen)


def job(a):
    i, fen, name, out, seed = a
    rng = random.Random(seed * 100003 + i)
    im, meta = page(rng, fen, name)
    stem = f"{i:04d}"
    (Path(out) / f"{stem}.rgba").write_bytes(im.convert("RGBA").tobytes())
    if i < 12:
        im.save(Path(out) / f"{stem}.png")
    return dict(meta, file=f"{stem}.rgba")


if __name__ == "__main__":
    out, n, which, seed = sys.argv[1], int(sys.argv[2]), sys.argv[3], int(sys.argv[4])
    fens = open(sys.argv[5]).read().split("\n")[-2000:]  # never used in training
    sets = sorted(R.UNSEEN) if which == "unseen" else R.train_sets()
    rng = random.Random(seed)
    Path(out).mkdir(parents=True, exist_ok=True)
    with Pool(8) as p:
        meta = p.map(job, [(i, rng.choice(fens), sets[i % len(sets)], out, seed) for i in range(n)], chunksize=4)
    json.dump(meta, open(Path(out) / "meta.json", "w"))
    print(n, "pages", which)
