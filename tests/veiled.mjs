// Boards that are darkened by a veil, partly covered by a bright window or cut
// off by the edge of the screen, and readings no game can have.
//   node tests/veiled.mjs
import assert from 'node:assert'; import fs from 'node:fs';
import { loadWeights } from '../core/net.js'; import { readImage, gridFrom, tooMany, toFen, placement } from '../core/reader.js';
import { Chess } from '../core/vendor/chess.js';
const w = fs.readFileSync(new URL('../core/reader.weights.bin', import.meta.url)), nets = loadWeights(w.buffer.slice(w.byteOffset, w.byteOffset + w.byteLength));
const sheet = fs.readFileSync(new URL('./fixtures/pieces-60px.rgba', import.meta.url));
const W = 1000, H = 700, Q = 60;
const SKINS = [[[181, 136, 99], [240, 217, 181]], [[118, 150, 86], [238, 238, 210]], [[140, 162, 173], [222, 227, 230]]];
function paint(place, { light = 1, x = 100, y = 90, skin = 0, card = null, up = true, marks = [], paintMark = null } = {}) {
  const d = new Uint8ClampedArray(W * H * 4).fill(255), grid = gridFrom(place, up);
  for (let i = 0; i < d.length; i += 4) { d[i] = 40; d[i + 1] = 38; d[i + 2] = 36; }
  for (let v = 0; v < 64; v++) for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) {
    const X = x + (v % 8) * Q + i, Y = y + (v >> 3) * Q + j; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
    let k = SKINS[skin][((v >> 3) + v) & 1 ? 0 : 1];
    if (marks.includes(up ? v : 63 - v)) k = k.map((c, n) => c * (1 - paintMark[3]) + paintMark[n] * paintMark[3]);
    const p = (Y * W + X) * 4, s = ((grid[v] - 1) * Q * Q + j * Q + i) * 4, a = grid[v] ? sheet[s + 3] / 255 : 0;
    for (let c = 0; c < 3; c++) d[p + c] = (k[c] * (1 - a) + (a ? sheet[s + c] * a : 0)) * light;
  }
  if (card) for (let Y = card[1]; Y < card[3]; Y++) for (let X = card[0]; X < card[2]; X++) d.fill(255, (Y * W + X) * 4, (Y * W + X) * 4 + 4);
  return { width: W, height: H, data: d };
}
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR', MIDDLE = 'r1bqk2r/ppp2ppp/2np1n2/2b1p1N1/2B1P3/3P4/PPP2PPP/RNBQK2R', END = '8/5k2/8/4P3/5K2/8/8/8';
const read = (place, how) => { const r = readImage(paint(place, how), nets); return r && placement(r.grid, true); };
let n = 0;
for (const place of [START, MIDDLE, END]) for (const skin of [0, 1, 2]) for (const light of [1, 0.7, 0.5, 0.35]) {
  assert.equal(read(place, { light, skin }), place, `skin ${skin} at ${light} brightness`); n++;
}
// A white window over the middle of a darkened board: a small one changes
// nothing, a large one may be refused but never read wrongly.
for (const skin of [0, 1, 2]) {
  assert.equal(read(START, { light: 0.5, skin, card: [230, 225, 460, 330] }), START, `covered, skin ${skin}`);
  assert.ok([START, null].includes(read(START, { light: 0.5, skin, card: [230, 225, 520, 440] })), `covered more, skin ${skin}`); n += 2;
}
// Squares outside the screen cannot be known, so nothing is claimed.
for (const at of [{ y: 300 }, { x: -70 }, { y: -35 }]) { assert.equal(read(MIDDLE, at), null, `cut off at ${JSON.stringify(at)}`); n++; }
// Too many pieces never reach an engine.
assert.equal(tooMany(START), null); assert.equal(tooMany('rnbqkqqq/8/8/8/8/8/8/RNBQKBNR'), null);
assert.match(tooMany('rnbqkbnr/pppppppp/8/8/8/8/pPpPpPpP/RNBQKBNR'), /Black has 12 pawns/);
assert.match(tooMany('rnbqkbnr/pppppppp/n7/8/8/8/PPPPPPPP/RNBQKBNR'), /Black has 17 pieces/);
assert.match(toFen(gridFrom('rnbqkbnr/pppppppp/8/8/8/8/pPpPpPpP/RNBQKBNR'), true).problem, /12 pawns/);
// The two marked squares of the last move tell whose turn it is.
const g = new Chess(), idx = (s) => (8 - +s[1]) * 8 + s.charCodeAt(0) - 97, rnd = (() => { let s = 7; return (k) => (s = (s * 1103515245 + 12345) % 2147483648) % k; })();
let told = 0, silent = 0;
for (let i = 0; i < 90; i++) {
  if (g.isGameOver() || g.history().length > 70) g.reset();
  const all = g.moves({ verbose: true }), m = all[rnd(all.length)]; g.move(m);
  const how = { up: i % 3 !== 0, skin: i % 3, light: i % 5 === 4 ? 0.5 : 1, paintMark: i % 2 ? [255, 255, 0, 0.5] : [155, 199, 0, 0.41] };
  const marked = readImage(paint(g.fen(), { ...how, marks: [idx(m.from), idx(m.to)] }), nets), plain = readImage(paint(g.fen(), how), nets);
  assert.equal(plain.moved, null, `nothing is marked: ${g.fen()}`);
  if (marked.whiteBottom !== how.up) continue;
  if (marked.moved) { assert.equal(marked.moved, m.color, `${m.san} in ${g.fen()}`); told++; } else silent++;
}
assert.ok(told >= 60 && silent <= 3, `told ${told}, silent ${silent}`);
console.log(`ok, ${n} pictures, turn told from the marks ${told} times, not sure ${silent}`);
