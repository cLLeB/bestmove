"""Makes 32x32 square crops (and label crops) with their answers, in parallel."""
import random, sys
from multiprocessing import Pool
from pathlib import Path
import numpy as np
from PIL import Image
import render as R

FENS = None
LABELS = ["none"] + list("12345678") + list("abcdefgh")


def init(path):
    global FENS
    FENS = open(path).read().split("\n")[:-2000]


def crop(im, x, y, w, px=32):
    w = min(w, im.width, im.height)
    x, y = min(max(0, x), im.width - w), min(max(0, y), im.height - w)
    return np.asarray(im.resize((px, px), Image.BOX if w > px * 1.05 else Image.BILINEAR, box=(x, y, min(im.width, x + w), min(im.height, y + w))), np.uint8)


def label_crops(im, s):
    """Eight crops down the left, right and along the bottom, where sites print coordinates."""
    w, n, out = s * 0.4, im.width, []
    for q in range(8):
        out.append(crop(im, 0, q * s, w))                       # left column, top-left corner
        out.append(crop(im, n - w, q * s, w))                   # right column, top-right corner
        out.append(crop(im, q * s, n - w, w))                   # bottom row, bottom-left corner
        out.append(crop(im, (q + 1) * s - w, n - w, w))         # bottom row, bottom-right corner
    return out


def label_answers(style, wb):
    a = []
    for q in range(8):
        rank = LABELS.index(str(8 - q) if wb else str(q + 1))
        file = LABELS.index("abcdefgh"[q] if wb else "hgfedcba"[q])
        a += [rank if style == "chesscom" else 0,
              rank if style in ("lichess", "br") else 0,
              file if style == "lichess" else 0,
              file if style in ("chesscom", "br") else 0]
    return a


def board(a):
    seed, sets = a
    rng = random.Random(seed)
    np.random.seed(seed % 2**32)
    wb = rng.random() < 0.5
    grid = R.fen_grid(rng.choice(FENS).split()[0], wb) if rng.random() < 0.5 else R.random_grid(rng)
    s = int(round(np.exp(rng.uniform(np.log(24), np.log(110)))))
    im, style = R.draw_board(rng, grid, s, rng.choice(sets), wb, clean=rng.random() < 0.15)
    im = R.degrade(rng, im)
    s = im.width / 8
    # the finder is accurate to a pixel or so: train with a little more slack
    j = lambda k: rng.gauss(0, k) * s
    dx, dy, ds = j(0.018), j(0.018), 1 + rng.gauss(0, 0.004)
    X, Y = [], []
    pad = 8
    big = Image.new("RGB", (im.width + 2 * pad, im.height + 2 * pad), tuple(rng.randint(0, 255) for _ in range(3)))
    big.paste(im, (pad, pad))
    for r in range(8):
        for c in range(8):
            X.append(crop(big, pad + dx + c * s * ds, pad + dy + r * s * ds, s * ds))
            Y.append(grid[r][c])
    return np.stack(X), np.array(Y, np.uint8), np.stack(label_crops(im, s)), np.array(label_answers(style, wb), np.uint8)


if __name__ == "__main__":
    out, n, which, seed, fens = Path(sys.argv[1]), int(sys.argv[2]), sys.argv[3], int(sys.argv[4]), sys.argv[5]
    sets = sorted(R.UNSEEN) if which == "unseen" else R.train_sets()
    with Pool(10, init, (fens,)) as p:
        rows = p.map(board, [(seed * 1_000_003 + i, sets) for i in range(n)], chunksize=50)
    np.savez(out, x=np.concatenate([r[0] for r in rows]), y=np.concatenate([r[1] for r in rows]),
             lx=np.concatenate([r[2] for r in rows]), ly=np.concatenate([r[3] for r in rows]))
    print(which, n, "boards", len(sets), "sets")
