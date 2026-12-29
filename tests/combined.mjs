// Is the combination really better than Stockfish alone with the same time and
// the same processor cores? Where they choose differently, both engines judge
// the two moves with about 20 times the thinking time.
//   node tests/combined.mjs <fens> <count> <offset> <movetime>
import fs from 'node:fs';
import { decide, chance } from '../core/verdict.js';
import { stockfish, reckless } from './native.mjs';
const [file, count, offset, ms] = [process.argv[2], +process.argv[3], +process.argv[4], +process.argv[5]];
const fens = fs.readFileSync(file, 'utf8').trim().split('\n').slice(offset, offset + count);
const alone = await stockfish({ Threads: 2 }), sf = await stockfish(), rk = await reckless(), ref = await stockfish({ Threads: 1, Hash: 128 }), ref2 = await reckless({ Hash: 128 });
const { Chess } = await import('../core/vendor/chess.js');
const sum = { n: 0, same: 0, split: 0, overruled: 0, differ: 0, sf: [], both: [] };
for (const fen of fens) {
  const A = await decide([alone], fen, { movetime: ms });
  if (A.over) continue;
  const B = await decide([sf, rk], fen, { movetime: ms });
  sum.n++;
  if (!B.agreed) sum.split++;
  if (!B.agreed && B.uci !== B.votes[0].move) sum.overruled++;
  if (A.uci === B.uci) { sum.same++; continue; }
  sum.differ++;
  const deep = async (e, m) => { const g = new Chess(fen); g.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] }); if (g.isGameOver()) return g.isCheckmate() ? 1 : 0.5; return 1 - chance((await e.search({ fen: g.fen(), movetime: ms * 10 })).lines[0]); };
  const [a1, a2] = await Promise.all([deep(ref, A.uci), deep(ref2, A.uci)]);
  const [b1, b2] = await Promise.all([deep(ref, B.uci), deep(ref2, B.uci)]);
  sum.sf.push(+(100 * (b1 - a1)).toFixed(2)); sum.both.push(+(100 * ((b1 + b2) / 2 - (a1 + a2) / 2)).toFixed(2));
}
console.log(JSON.stringify(sum));
[alone, sf, rk, ref, ref2].forEach((e) => e.close());
process.exit(0);
