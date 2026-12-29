import assert from 'node:assert';
import { follow, changed } from '../core/track.js';
import { Chess } from '../core/vendor/chess.js';
const S = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const play = (fen, ...m) => { const g = new Chess(fen); m.forEach((x) => g.move(x)); return g; };
let f = follow(S, play(S, 'e4').fen().split(' ')[0]);
assert.equal(f.fen.split(' ')[1], 'b'); assert.deepEqual(f.moves, ['e4']);
f = follow(S, play(S, 'e4', 'c5').fen().split(' ')[0]);
assert.equal(f.fen.split(' ')[1], 'w'); assert.deepEqual(f.moves, ['e4', 'c5']);
// The reader first assumed the wrong side to move: the move itself corrects it.
const mid = play(S, 'e4').fen();
f = follow(mid.replace(' b ', ' w '), play(mid, 'Nf6').fen().split(' ')[0]);
assert.equal(f.fen.split(' ')[1], 'w'); assert.deepEqual(f.moves, ['Nf6']);
// En passant stays available after a double step.
const ep = play(S, 'e4', 'a6', 'e5');
f = follow(ep.fen(), play(ep.fen(), 'd5').fen().split(' ')[0]);
assert.ok(new Chess(f.fen).moves().includes('exd6'));
// Castling right is lost after the king has moved, even if it goes back.
let g = play(S, 'e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6'), fen = g.fen();
for (const m of ['Ke2', 'a6', 'Ke1', 'a5']) { g.move(m); fen = follow(fen, g.fen().split(' ')[0]).fen; }
assert.ok(!new Chess(fen).moves().includes('O-O'));
assert.equal(follow(S, '8/8/8/4k3/8/8/4K3/8'), null);
const a = new Uint8Array(64 * 64 * 3).fill(100), b = a.slice();
assert.ok(!changed(a, b)); for (let y = 8; y < 16; y++) for (let x = 0; x < 24; x++) b[(y * 64 + 8) * 3 + x] = 160; assert.ok(changed(a, b));
// Whole games, seen after every move.
let n = 0, t = performance.now();
for (let k = 0; k < 20; k++) {
  const g = new Chess(); let fen = g.fen();
  for (let i = 0; i < 80 && !g.isGameOver(); i++) {
    const m = g.moves(); g.move(m[(i * 7919 + k * 104729) % m.length]);
    const r = follow(fen, g.fen().split(' ')[0]);
    assert.equal(r.fen.split(' ').slice(0, 4).join(' '), g.fen().split(' ').slice(0, 4).join(' ')); fen = r.fen; n++;
  }
}
console.log(`ok, followed ${n} moves, ${((performance.now() - t) / n).toFixed(1)} ms each`);
// The other king stands in check: it is their turn, and nothing is wrong with that. Two kings in check cannot be.
{
  const { toFen, gridFrom } = await import('../core/reader.js');
  const one = toFen(gridFrom('5k1R/R7/6pp/4p3/8/4p2P/6PK/8'), true); assert.deepEqual([one.turn, one.forced, one.problem], ['b', true, null]);
  assert.equal(toFen(gridFrom('4k3/4R3/8/8/8/8/4r3/4K3'), true).problem, 'Both kings are in check');
}
