// Boards that are darkened by a veil, partly covered by a bright window or cut
// off by the edge of the screen, and readings no game can have.
//   node tests/veiled.mjs
import assert from 'node:assert'; import fs from 'node:fs';
import { loadWeights } from '../core/net.js'; import { readImage, gridFrom, tooMany, toFen, placement } from '../core/reader.js';
const w = fs.readFileSync(new URL('../core/reader.weights.bin', import.meta.url)), nets = loadWeights(w.buffer.slice(w.byteOffset, w.byteOffset + w.byteLength));
const sheet = fs.readFileSync(new URL('./fixtures/pieces-60px.rgba', import.meta.url));
const W = 1000, H = 700, Q = 60;
const SKINS = [[[181, 136, 99], [240, 217, 181]], [[118, 150, 86], [238, 238, 210]], [[140, 162, 173], [222, 227, 230]]];
function paint(place, { light = 1, x = 100, y = 90, skin = 0, card = null } = {}) {
  const d = new Uint8ClampedArray(W * H * 4).fill(255), grid = gridFrom(place);
  for (let i = 0; i < d.length; i += 4) { d[i] = 40; d[i + 1] = 38; d[i + 2] = 36; }
  for (let v = 0; v < 64; v++) for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) {
    const X = x + (v % 8) * Q + i, Y = y + (v >> 3) * Q + j; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
    const p = (Y * W + X) * 4, k = SKINS[skin][((v >> 3) + v) & 1 ? 0 : 1], s = ((grid[v] - 1) * Q * Q + j * Q + i) * 4, a = grid[v] ? sheet[s + 3] / 255 : 0;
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
console.log(`ok, ${n} pictures`);
