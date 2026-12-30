// The other side may answer at any moment, also while the pawn is still busy
// with the move before. Whenever that is, the next move must appear by itself.
//   node tests/replies.mjs [windows|android] [ms a photograph takes] [seed] [brain.js]
import fs from 'node:fs'; import { pathToFileURL } from 'node:url';
import { Chess } from '../core/vendor/chess.js'; import { loadWeights } from '../core/net.js'; import { readImage, gridFrom } from '../core/reader.js';
const [kind = 'windows', slow = '150', seed = '1', file = 'dist/widget/brain.js'] = process.argv.slice(2);
const { Brain } = await import(pathToFileURL(file).href);
const w = fs.readFileSync('core/reader.weights.bin'), nets = loadWeights(w.buffer.slice(w.byteOffset, w.byteOffset + w.byteLength));
const sheet = fs.readFileSync(new URL('./fixtures/pieces-60px.rgba', import.meta.url)), Q = 60, W = 700, H = 600, X = 90, Y = 40;
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), idx = (n) => (8 - +n[1]) * 8 + n.charCodeAt(0) - 97;
let game = new Chess(), slide = null, marks = [], card = null, label = '', s = +seed;
const rnd = (n) => (s = (s * 1103515245 + 12345) & 0x7fffffff) % n;

function paint() {
  const d = new Uint8ClampedArray(W * H * 4).fill(38), grid = gridFrom(game.fen(), true);
  const put = (v, x, y) => { for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) { const k = ((v - 1) * Q * Q + j * Q + i) * 4, a = sheet[k + 3] / 255, p = ((y + j) * W + x + i) * 4; if (a) for (let c = 0; c < 3; c++) d[p + c] = d[p + c] * (1 - a) + sheet[k + c] * a; } };
  for (let q = 0; q < 64; q++) {
    let col = ((q >> 3) + q) & 1 ? [181, 136, 99] : [240, 217, 181]; if (marks.includes(q)) col = col.map((v, n) => (v + [155, 199, 0][n]) / 2);
    for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) { const p = ((Y + (q >> 3) * Q + j) * W + X + (q % 8) * Q + i) * 4; d[p] = col[0]; d[p + 1] = col[1]; d[p + 2] = col[2]; }
  }
  grid.forEach((v, q) => { if (v && slide?.to !== q) put(v, X + (q % 8) * Q, Y + (q >> 3) * Q); });
  if (slide) { const l = (a, b) => Math.round(a + (b - a) * slide.k); put(grid[slide.to], X + l(slide.a % 8, slide.to % 8) * Q, Y + l(slide.a >> 3, slide.to >> 3) * Q); }
  return { width: W, height: H, data: d };
}
async function move(san) {
  const m = game.move(san); marks = seed % 2 ? [idx(m.from), idx(m.to)] : []; // half the runs without coloured squares
  for (const k of [0.15, 0.5, 0.85]) { slide = { a: idx(m.from), to: idx(m.to), k }; await wait(60); }
  slide = null;
}
// An engine that plays any legal move, after the time it was given.
function engine() {
  let hear = () => {}, fen = '', timer = null, end = null;
  return { close() {}, listen: (f) => { hear = f; }, send(l) {
    if (l === 'uci') setTimeout(() => hear('uciok')); else if (l === 'isready') setTimeout(() => hear('readyok'));
    else if (l.startsWith('position fen ')) fen = l.slice(13); else if (l === 'stop') { clearTimeout(timer); end?.(); }
    else if (l.startsWith('go')) { const m = new Chess(fen).moves({ verbose: true })[0].lan; hear(`info depth 9 multipv 1 score cp 20 nodes 99 pv ${m}`); end = () => { end = null; hear(`bestmove ${m}`); }; timer = setTimeout(() => end?.(), +(/movetime (\d+)/.exec(l)?.[1] || 200)); }
  } };
}
let photos = 0, free = 0; // Android hands out a limited number of pictures
const turn = async () => { if (kind !== 'android') return; const t = Math.max(performance.now(), free); free = t + 340; await wait(t - performance.now()); };
const brain = new Brain({
  cores: 4, pace: kind === 'android' ? { poll: 380, settle: 120, direct: true } : { poll: 250, settle: 110 },
  read: async (box) => { await turn(); photos++; const img = paint(); await wait(+slow); return readImage(img, nets, { near: box }); },
  peek: async (b) => {
    await turn(); const img = paint(), out = new Uint8Array(12288), x = b?.x ?? 0, y = b?.y ?? 0, n = b?.size ?? W, m = b?.size ?? H; await wait(20);
    for (let j = 0, k = 0; j < 64; j++) for (let i = 0; i < 64; i++) for (let c = 0; c < 3; c++) { let t = 0; for (const [u, v] of [[.25, .25], [.75, .25], [.25, .75], [.75, .75]]) t += img.data[(Math.min(H - 1, Math.floor(y + (j + v) * m / 64)) * W + Math.min(W - 1, Math.floor(x + (i + u) * n / 64))) * 4 + c]; out[k++] = t / 4; }
    return out;
  },
  restore() {}, open: async () => engine(), overlay() {}, card: (d) => { card = d; }, hide() {}, mood() {}, site() {}, label: (t) => { label = t; },
});
const shown = () => card?.kind === 'move' && label && card.fen.split(' ')[0] === game.fen().split(' ')[0];
await brain.act({ do: 'live' });
const times = [], stops = [], begin = performance.now(); let n = 0;
while (performance.now() - begin < 55000) {
  if (game.isGameOver() || game.history().length > 60) { game = new Chess(); marks = []; } // a new game, as people do
  let t = performance.now(); while (!shown() && performance.now() - t < 9000) await wait(10);
  if (!shown()) { stops.push('start'); break; }
  await wait(rnd(500));
  const gap = (n++ * 80) % 1680; await move(game.moves()[rnd(game.moves().length)]);
  if (game.isGameOver()) continue;
  await wait(gap); await move(game.moves()[rnd(game.moves().length)]); if (game.isGameOver()) continue;
  t = performance.now(); while (!shown() && performance.now() - t < 9000) await wait(10);
  const d = Math.round(performance.now() - t); times.push(d);
  if (d > 3000) { stops.push(`${gap} ms after my move: ${shown() ? `${d} ms` : 'never'}`); if (!shown()) { await brain.act({ do: 'live' }); await brain.act({ do: 'live' }); } }
}
times.sort((a, b) => a - b);
console.log(`${kind}, photograph ${slow} ms, ${seed % 2 ? 'coloured' : 'plain'} squares: ${times.length} replies, median ${times[times.length >> 1]} ms, slowest ${times.at(-1)} ms, ${photos} photographs, stops ${stops.length}${stops.length ? ': ' + stops.join('; ') : ''}`);
process.exit(stops.length ? 1 : 0);
