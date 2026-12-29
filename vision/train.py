"""Trains the two small networks of the board reader and writes core/reader.weights.bin.

  python train.py pieces <data dir> <out.pt> <minutes> [start.safetensors]
  python train.py labels <data dir> <out.pt> <minutes>
"""
import sys, time
from pathlib import Path
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F

torch.set_num_threads(6)
CHESS_CV = ["bB", "bK", "bN", "bP", "bQ", "bR", "wB", "wK", "wN", "wP", "wQ", "wR", "xx"]
OURS = ["xx", "wP", "wN", "wB", "wR", "wQ", "wK", "bP", "bN", "bB", "bR", "bQ", "bK"]


class Net(nn.Module):
    """Same shape as chess-cv's SimpleCNN, so its MIT-licensed weights can be the starting point."""
    def __init__(self, classes, c=(16, 32, 64), hidden=128):
        super().__init__()
        self.conv1, self.conv2, self.conv3 = nn.Conv2d(3, c[0], 3, padding=1), nn.Conv2d(c[0], c[1], 3, padding=1), nn.Conv2d(c[1], c[2], 3, padding=1)
        self.fc1, self.drop, self.fc2 = nn.Linear(c[2] * 16, hidden), nn.Dropout(0.3), nn.Linear(hidden, classes)

    def forward(self, x):
        for c in (self.conv1, self.conv2, self.conv3):
            x = F.max_pool2d(F.relu(c(x)), 2)
        x = x.permute(0, 2, 3, 1).flatten(1)
        return self.fc2(self.drop(F.relu(self.fc1(x))))


def from_chess_cv(path):
    from safetensors.numpy import load_file
    w = load_file(path)
    net = Net(13)
    order = [CHESS_CV.index(c) for c in OURS]
    sd = {}
    for k, v in w.items():
        t = torch.tensor(v)
        if k.startswith("conv") and k.endswith("weight"):
            t = t.permute(0, 3, 1, 2)
        if k.startswith("fc2"):
            t = t[order]
        sd[k] = t.contiguous()
    net.load_state_dict(sd)
    return net


def prepare(x, kind):
    """Coordinates are printed faintly: stretch the contrast of each crop. core/net.js does the same."""
    x = x.to(torch.float32) / 255
    if kind == "labels":
        x = (x - x.mean((1, 2, 3), keepdim=True)) / (x.std((1, 2, 3), keepdim=True, unbiased=False) + 0.02)
    return x


def load(p, kind):
    z = np.load(p)
    x, y = (z["x"], z["y"]) if kind == "pieces" else (z["lx"], z["ly"])
    return torch.from_numpy(x).permute(0, 3, 1, 2).contiguous(), torch.from_numpy(y.astype(np.int64))


def evaluate(net, x, y, kind="pieces"):
    net.eval()
    with torch.no_grad():
        p = torch.cat([net(prepare(x[i:i + 2048], kind)) for i in range(0, len(x), 2048)]).argmax(1)
    net.train()
    ok = p == y
    boards = ok.view(-1, 64).all(1).float().mean().item() if len(y) % 64 == 0 else 0
    return ok.float().mean().item(), boards, p


if __name__ == "__main__":
    kind, data, out, minutes = sys.argv[1], Path(sys.argv[2]), sys.argv[3], float(sys.argv[4])
    tx, ty = load(data / "unseen.npz", kind)
    start = sys.argv[5] if len(sys.argv) > 5 else ""
    net = from_chess_cv(start) if start.endswith("safetensors") else (Net(13) if kind == "pieces" else Net(17, (12, 24, 32), 64))
    if start.endswith(".pt"):  # carry on from an earlier run
        net.load_state_dict(torch.load(start))
    if len(sys.argv) > 5:
        a, b, _ = evaluate(net, tx, ty, kind)
        print(f"start: squares {a:.4f} boards {b:.3f}", flush=True)
    files = sorted(data.glob(f"{kind}_t*_x.npy"))
    net = net.to(memory_format=torch.channels_last)
    opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=1e-2)
    t0, step, total = time.time(), 0, minutes * 60
    ema = {k: v.clone() for k, v in net.state_dict().items()}
    n = 0
    while time.time() - t0 < total:
        f = files[n % len(files)]
        x, y = np.load(f, mmap_mode="r"), torch.from_numpy(np.load(str(f).replace("_x.npy", "_y.npy")).astype(np.int64))
        n += 1
        for i in range(0, len(x) - 512, 512):
            left = 1 - (time.time() - t0) / total
            if left <= 0:
                break
            for g in opt.param_groups:
                g["lr"] = 1.5e-3 * max(0.02, left) * min(1, (step + 1) / 200)
            xb = prepare(torch.from_numpy(np.array(x[i:i + 512])).permute(0, 3, 1, 2), kind).contiguous(memory_format=torch.channels_last)
            loss = F.cross_entropy(net(xb), y[i:i + 512], label_smoothing=0.02)
            opt.zero_grad(); loss.backward(); opt.step(); step += 1
            if step % 4 == 0:
                for k, v in net.state_dict().items():
                    ema[k].lerp_(v, 0.01)
        a, b, _ = evaluate(net, tx, ty, kind)
        print(f"{time.time() - t0:5.0f}s step {step} loss {loss.item():.3f} unseen sets: squares {a:.4f} boards {b:.3f}", flush=True)
    net.load_state_dict(ema)
    a, b, p = evaluate(net, tx, ty, kind)
    print(f"final (averaged): squares {a:.4f} boards {b:.3f}")
    torch.save(net.state_dict(), out)
    names = OURS if kind == "pieces" else ["none"] + list("12345678abcdefgh")
    bad = {}
    for t, q in zip(ty[p != ty].tolist(), p[p != ty].tolist()):
        bad[(names[t], names[q])] = bad.get((names[t], names[q]), 0) + 1
    print("worst mix-ups", sorted(bad.items(), key=lambda v: -v[1])[:10])
