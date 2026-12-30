import assert from 'node:assert';
import { decide } from '../core/verdict.js';
import { stockfish, reckless } from './native.mjs';
const E = [await stockfish(), await reckless()];
const show = (r) => `${r.san} | ${r.text} | ${r.score} | ${r.verdict} | ${r.why} | agreed ${r.agreed} | ${r.line.join(' ')}`;
const cases = [
  ['mate in 1', '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 'a1a8'],
  ['scholar mate', 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1', 'h5f7'],
  ['promotion', '8/P6k/8/8/8/8/8/K7 w - - 0 1', 'a7a8q'],
  ['no stalemate', '8/5P1k/5K2/8/8/8/8/8 w - - 0 1', 'f7f8r'],
  ['free queen', 'rnb1kbnr/pppp1ppp/8/4p1q1/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 1', 'c1g5'],
  ['start', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', null],
];
for (const [name, fen, want] of cases) {
  const r = await decide(E, fen, { movetime: 400 });
  console.log(name.padEnd(13), show(r));
  if (want) assert.equal(r.uci, want, name);
}
assert.equal((await decide(E, '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')).over, 'stalemate');
assert.equal((await decide(E, 'R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1')).over, 'checkmate');
E.forEach((e) => e.close());
console.log('ok');
