"""Packs the two networks into one small file (16-bit floats) for core/net.js.
  python export.py <pieces.pt or chess-cv .safetensors> <labels.pt> <out.bin>"""
import json, struct, sys
import numpy as np, torch
from train import OURS, from_chess_cv
names = {"pieces": OURS, "labels": ["none"] + list("12345678abcdefgh")}
head, blob = [], b""
for kind, path in (("pieces", sys.argv[1]), ("labels", sys.argv[2])):
    sd = from_chess_cv(path).state_dict() if path.endswith("safetensors") else torch.load(path)
    head.append({"name": kind, "classes": names[kind], "tensors": [[k, list(v.shape)] for k, v in sd.items()]})
    blob += b"".join(v.contiguous().numpy().astype("<f2").tobytes() for v in sd.values())
h = json.dumps({"nets": head}, separators=(",", ":")).encode()
h += b" " * (-len(h) % 4)
open(sys.argv[3], "wb").write(struct.pack("<I", len(h)) + h + blob)
print(sys.argv[3], 4 + len(h) + len(blob), "bytes")
