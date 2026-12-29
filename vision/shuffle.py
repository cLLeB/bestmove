"""Rewrites the generated chunks as pre-shuffled files that can be read in order.
Three quarters of the empty squares are left out: they are easy and slow training down."""
import sys
from pathlib import Path
import numpy as np
d = Path(sys.argv[1]); rng = np.random.default_rng(1)
for f in sorted(d.glob("t*.npz")):
    z = np.load(f)
    for kind, a, b in (("pieces", "x", "y"), ("labels", "lx", "ly")):
        y = z[b]
        keep = np.flatnonzero((y > 0) | (rng.random(len(y)) < (0.25 if kind == "pieces" else 0.2)))
        rng.shuffle(keep)
        x = z[a]
        np.save(d / f"{kind}_{f.stem}_y.npy", y[keep])
        np.save(d / f"{kind}_{f.stem}_x.npy", x[keep])
        del x
    print(f.stem, len(keep), flush=True)
    del z
    f.unlink()
