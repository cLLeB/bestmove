"""Takes a spread of real positions out of a Lichess PGN dump (CC0)."""
import io, random, sys
import chess.pgn, zstandard

src, out, want = sys.argv[1], sys.argv[2], int(sys.argv[3])
rng = random.Random(7)
rows = []
with open(src, "rb") as f:
    text = io.TextIOWrapper(zstandard.ZstdDecompressor().stream_reader(f), encoding="utf-8")
    while len(rows) < want:
        g = chess.pgn.read_game(text)
        if g is None:
            break
        moves = list(g.mainline_moves())
        if len(moves) < 8:
            continue
        picks = set(rng.sample(range(1, len(moves)), min(4, len(moves) - 1)))
        b = g.board()
        for n, m in enumerate(moves):
            b.push(m)
            if n in picks and not b.is_game_over():
                rows.append(b.fen())
rng.shuffle(rows)
open(out, "w").write("\n".join(rows))
print(len(rows), "positions")
