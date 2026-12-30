// Something lies over the edge of the board just when the pawn is switched on.
// It must not show a move for pieces that are not there.
//   node tests/firstlook.mjs [windows|android] [ms a photograph takes] [seed] [brain.js]
import fs from 'node:fs'; import { pathToFileURL } from 'node:url';
import { Chess } from '../core/vendor/chess.js'; import { loadWeights } from '../core/net.js'; import { readImage, gridFrom } from '../core/reader.js';
const [kind = 'windows', slow = '150', seed = '1', file = 'dist/widget/brain.js'] = process.argv.slice(2);
const { Brain } = await import(pathToFileURL(file).href);
const w = fs.readFileSync('core/reader.weights.bin'), nets = loadWeights(w.buffer.slice(w.byteOffset, w.byteOffset + w.byteLength));
const sheet = fs.readFileSync(new URL('./fixtures/pieces-60px.rgba', import.meta.url)), Q = 60, W = 700, H = 600, X = 90, Y = 40;
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), idx = (n) => (8 - +n[1]) * 8 + n.charCodeAt(0) - 97;
let cover = { until: 0 }, game = new Chess(), slide = null, marks = [], card = null, label = '', s = +seed;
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
  if (performance.now() < cover.until) for (let y = 0; y < H; y++) for (let x = cover.x0; x < cover.x1; x++) {
    if (cover.round && (x - cover.cx) ** 2 + (y - cover.cy) ** 2 > 28 ** 2) continue;
    const p = (y * W + x) * 4; for (let c = 0; c < 3; c++) d[p + c] = d[p + c] * (1 - cover.a) + cover.col * cover.a;
  }
  return { width: W, height: H, data: d };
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
  restore() {}, open: async () => engine(), overlay() {}, card: (d) => { card = d; if (d.kind === 'move') moves.push([performance.now(), d.fen.split(' ')[0]]); }, hide() {}, mood() {}, site() {}, label: (t) => { label = t; },
});
const moves = [], edge = X + 8 * Q;
const COVERS = [
  { x0: edge - 15, x1: edge + 60, a: 1, col: 255 }, { x0: edge - 15, x1: edge + 60, a: 1, col: 36 }, { x0: edge - 45, x1: edge + 60, a: 0.6, col: 255 }, { x0: edge - 30, x1: edge + 60, a: 0.6, col: 36 },
  { round: 1, cx: edge - 24, cy: Y + 30, a: 0.8, col: 235 }, { round: 1, cx: edge - 24, cy: Y + 150, a: 0.8, col: 40 },
].map((c) => (c.round ? { ...c, x0: c.cx - 28, x1: c.cx + 28 } : c));
const GAMES = ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'r1bqk2r/ppp2ppp/2np1n2/2b1p1N1/2B1P3/3P4/PPP2PPP/RNBQK2R w KQkq - 0 1', '8/p1p3p1/6k1/2Bp4/3P2p1/1PP4b/P2N1K1P/8 w - - 0 1'];
const wrong = [], late = [], times = [], plain = []; let tried = 0;
for (let i = 0; i < 4; i++) { // nothing in the way: how long does the first move take?
  game = new Chess(GAMES[i % 3]); moves.length = 0; brain.last = brain.earlier = null; brain.known.clear(); const t = performance.now();
  brain.act({ do: 'live' }); while (!moves.length && performance.now() - t < 6000) await wait(5); plain.push(Math.round(performance.now() - t)); await wait(60); await brain.act({ do: 'live' });
}
for (const fen of GAMES) for (const [k, c] of COVERS.entries()) {
  game = new Chess(fen); marks = []; moves.length = 0; const lasts = 350 + rnd(500); cover = { ...c, until: performance.now() + lasts };
  brain.last = brain.earlier = null; const t = performance.now(), right = fen.split(' ')[0]; tried++;
  brain.act({ do: 'live' }); while (moves.at(-1)?.[1] !== right && performance.now() - t < 6000) await wait(10);
  if (moves.at(-1)?.[1] !== right) late.push(`cover ${k}: ${card?.kind}`); else times.push(Math.round(performance.now() - t - lasts));
  if (moves.some((m) => m[1] !== right)) wrong.push(`cover ${k}: ${moves[0][1]}`);
  await wait(60); await brain.act({ do: 'live' });
}
// Something that stays there: whatever is read, the pawn must not wait for ever.
game = new Chess(); moves.length = 0; cover = { ...COVERS[0], until: Infinity }; brain.last = brain.earlier = null; card = null; const t = performance.now();
brain.act({ do: 'live' }); while (!card && performance.now() - t < 8000) await wait(10); const stays = Math.round(performance.now() - t);
times.sort((a, b) => a - b);
console.log(`${kind}, photograph ${slow} ms: ${tried} covered first looks, ${wrong.length} wrong moves shown, right move after the edge is free: median ${times[times.length >> 1]} ms, slowest ${times.at(-1)} ms, never: ${late.length}; covered for good: says so after ${stays} ms; nothing in the way: ${plain.slice(1).join(', ')} ms`);
for (const l of [...wrong.slice(0, 4), ...late]) console.log('  ', l);
// A cover that outlasts both looks and leaves a believable board can still fool it
// once in a while, but it must put that right by itself.
process.exit(wrong.length > 2 || late.length || times.at(-1) > 3500 || stays > 5000 ? 1 : 0);
