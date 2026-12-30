// Live mode from end to end with a pretend screen: real reader, real engines.
//   node tests/live.mjs <weights>
import assert from 'node:assert'; import fs from 'node:fs';
import { Brain } from './brain-under-test.mjs';
import { loadWeights } from '../core/net.js'; import { readImage, gridFrom } from '../core/reader.js';
import { Chess } from '../core/vendor/chess.js'; import { program, engineFile } from './native.mjs';
const w = fs.readFileSync(process.argv[2] || 'core/reader.weights.bin'), nets = loadWeights(w.buffer.slice(w.byteOffset, w.byteOffset + w.byteLength));
const sheet = fs.readFileSync(new URL('./fixtures/pieces-60px.rgba', import.meta.url));

/* the pretend screen */
const W = 1000, H = 700, Q = 60;
const scr = { game: new Chess(), x: 100, y: 90, page: 'chess', slide: null, up: true, marks: null };
function paint() {
  const d = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let i = 0; i < d.length; i += 4) { d[i] = 40; d[i + 1] = 38; d[i + 2] = 36; }
  if (scr.page !== 'chess') return { width: W, height: H, data: d };
  const grid = gridFrom(scr.game.fen(), scr.up), sq = (v, x, y) => {
    for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) {
      const s = ((v - 1) * Q * Q + j * Q + i) * 4, a = sheet[s + 3] / 255, p = ((y + j) * W + x + i) * 4;
      if (a) for (let c = 0; c < 3; c++) d[p + c] = d[p + c] * (1 - a) + sheet[s + c] * a;
    }
  };
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    let col = (r + c) & 1 ? [181, 136, 99] : [240, 217, 181];
    if (scr.marks?.includes(scr.up ? r * 8 + c : 63 - r * 8 - c)) col = col.map((v, n) => (v + [255, 255, 0][n]) / 2);
    for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) { const p = ((scr.y + r * Q + j) * W + scr.x + c * Q + i) * 4; d[p] = col[0]; d[p + 1] = col[1]; d[p + 2] = col[2]; }
  }
  grid.forEach((v, i) => { if (v && scr.slide?.to !== i) sq(v, scr.x + (i % 8) * Q, scr.y + (i >> 3) * Q); });
  if (scr.cover) sq(scr.cover.v, scr.x + (scr.cover.q % 8) * Q, scr.y + (scr.cover.q >> 3) * Q);
  if (scr.arrow) { const [f, g] = scr.arrow.map(idx); for (const q of [f, g]) { const v = scr.up ? q : 63 - q; for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) { const p = ((scr.y + (v >> 3) * Q + j) * W + scr.x + (v % 8) * Q + i) * 4; d[p] = 10; d[p + 1] = 132; d[p + 2] = 255; } } }
  if (scr.slide) { const { a, to, k } = scr.slide, l = (m, n) => Math.round(m + (n - m) * k); sq(grid[to], scr.x + l(a % 8, to % 8) * Q, scr.y + l(a >> 3, to >> 3) * Q); }
  return { width: W, height: H, data: d };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const idx = (n) => (8 - +n[1]) * 8 + n.charCodeAt(0) - 97;
async function move(san) {
  const m = scr.game.move(san);
  for (const k of [0.2, 0.5, 0.8]) { scr.slide = { a: idx(m.from), to: idx(m.to), k }; await wait(70); }
  scr.slide = null;
}

const log = [], engines = []; let cards = [];
const brain = new Brain({
  cores: 6, hash: 64, pace: process.argv[3] === 'direct' ? { poll: 200, settle: 60, direct: true } : { poll: 120, settle: 60 },
  read: async (box) => { log.push('read'); scr.arrow = null; return readImage(paint(), nets, { near: box }); },
  peek: async (b) => {
    const s = paint(), out = new Uint8Array(12288), x0 = b?.x ?? 0, y0 = b?.y ?? 0, wd = b?.size ?? W, hd = b?.size ?? H;
    for (let j = 0, k = 0; j < 64; j++) for (let i = 0; i < 64; i++) for (let c = 0; c < 3; c++) {
      let t = 0; for (const [u, v] of [[.25, .25], [.75, .25], [.25, .75], [.75, .75]]) t += s.data[(Math.min(H - 1, Math.max(0, Math.floor(y0 + (j + v) * hd / 64))) * W + Math.min(W - 1, Math.max(0, Math.floor(x0 + (i + u) * wd / 64)))) * 4 + c];
      out[k++] = t / 4;
    }
    return out;
  },
  restore: async () => { log.push('restore'); if (brain.last?.arrow) scr.arrow = brain.last.arrow; }, open: async (n) => { const e = program(engineFile(n)); engines.push(e); return e; },
  overlay: async (d) => { scr.arrow = [d.from, d.to]; log.push(`arrow ${d.from}${d.to}`); }, card: async (d) => { cards.push(d); log.push(`card ${d.kind}`); }, hide: (w) => { if (w === 'overlay') scr.arrow = null; }, mood: () => {}, site: () => {}, label: (t) => { scr.label = t; },
});
const until = async (f, what) => { const t = performance.now(); while (performance.now() - t < 9000) { const c = cards.at(-1); if (c && f(c)) return Math.round(performance.now() - t); await wait(15); } throw new Error(`timeout: ${what}; last card ${JSON.stringify(cards.at(-1))}`); };

await brain.tap();
assert.equal(cards.at(-1).kind, 'move'); assert.equal(cards.at(-1).turn, 'w');
console.log('one tap:', cards.at(-1).text, brain.timing);
await brain.tap(); console.log('second tap:', brain.timing);
// Tapping again keeps the answer: moves that are equally good must not take turns.
{
  const first = cards.at(-1).san, seen = new Set([first]);
  for (let i = 0; i < 3; i++) { await brain.tap(); const c = cards.at(-1); seen.add(c.san); assert.ok(c.san === first || c.was, 'a changed answer must say so'); }
  const t = performance.now(); await brain.tap(); assert.ok(performance.now() - t < 700, 'thought long enough: the answer is known');
  console.log('tapped 6 times, answers:', [...seen].join(' '), '|', cards.at(-1).note);
  assert.equal(seen.size, 1);
  assert.equal(scr.label, 'e2→e4'); assert.equal(cards.at(-1).quiet, true); // just the move, on the pawn
  await brain.details(); assert.equal(cards.at(-1).quiet, false); 
  const lines = () => log.filter((l) => l.startsWith('arrow')).length; // the line can be switched off
  await brain.act({ do: 'line' }); assert.equal(scr.arrow, null); assert.equal(cards.at(-1).line, false); const drawn = lines(); await brain.tap(); assert.equal(lines(), drawn); assert.equal(scr.label, 'e2→e4');
  await brain.act({ do: 'line' }); assert.equal(lines(), drawn + 1);
  await brain.details(); assert.equal(brain.full, false); assert.equal(scr.label, '');
}
await brain.act({ do: 'live' });
cards = []; await move('e4'); await until((c) => c.kind === 'wait' && c.played === 'e4', 'my own move seen');
const times = [];
for (const [reply, mine] of [['e5', 'Nf3'], ['Nc6', 'Bc4'], ['Bc5', 'O-O'], ['Nf6', 'd3']]) {
  await move(reply); times.push(await until((c) => c.kind === 'move' && c.fen.split(' ')[0] === scr.game.fen().split(' ')[0], reply));
  assert.equal(cards.at(-1).turn, 'w'); assert.equal(cards.at(-1).fen.split(' ')[2], scr.game.fen().split(' ')[2]);
  await move(mine); await until((c) => c.kind === 'wait' && c.played === mine, mine);
}
console.log('live: from the end of the other side\'s move to the arrow, ms:', times.join(', '));
scr.y += 77; scr.x += 40; await move('d6'); // scrolled and moved at once
await until((c) => c.kind === 'move' && c.fen.split(' ')[0] === scr.game.fen().split(' ')[0], 'after scrolling');
assert.equal(brain.last.box.y > 160, true);
scr.page = 'news'; await until((c) => c.kind === 'lost', 'page without a board');
scr.page = 'chess'; await until((c) => c.kind === 'move', 'board is back');
await brain.act({ do: 'both' }); await move('c3'); await until((c) => c.kind === 'move' && c.turn === 'b', 'both sides');
// The other side answers while the engines are still thinking about my reply.
await brain.act({ do: 'both' }); await move('h6'); await wait(250); await move('Nbd2'); await move('a5');
await until((c) => c.kind === 'move' && c.fen.split(' ')[0] === scr.game.fen().split(' ')[0], 'change during thinking');
await wait(800);
const reads = log.filter((l) => l === 'read').length; await wait(1200);
assert.equal(log.filter((l) => l === 'read').length, reads, 'a still board must not be read again');
await brain.act({ do: 'live' }); assert.equal(brain.live, false);
scr.up = false; scr.game = new Chess('r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R b KQkq - 0 5'); cards = [];
await brain.tap(); assert.equal(cards.at(-1).turn, 'b'); assert.equal(brain.last.whiteBottom, false);
console.log('playing Black, board turned:', cards.at(-1).text);
// A board read the wrong way up, corrected by hand, must stay corrected in live mode.
await brain.act({ do: 'live' }); await brain.act({ do: 'turn-board' }); assert.equal(brain.last.whiteBottom, true);
await brain.act({ do: 'turn-board' }); assert.equal(brain.last.whiteBottom, false); assert.equal(brain.last.turn, 'b');
await brain.act({ do: 'both' }).catch(() => {}); brain.both = true; cards = [];
await move('O-O'); await until((c) => c.kind === 'move' && c.turn === 'w' && c.fen.split(' ')[0] === scr.game.fen().split(' ')[0], 'after turning');
scr.up = true; await wait(1500); assert.equal(brain.last.whiteBottom, true, 'the page turned its board'); assert.equal(brain.last.turn, 'w');
await brain.act({ do: 'stop' }); assert.equal(brain.live, false);
// Live mode switched on while the other side is thinking: the marked last move says so.
scr.game = new Chess(); scr.up = true; scr.game.move('e4'); scr.marks = [idx('e2'), idx('e4')]; brain.both = false; brain.last = brain.earlier = null; brain.known.clear(); cards = [];
await brain.act({ do: 'live' }); assert.deepEqual(cards.map((c) => c.kind), ['wait']); assert.equal(scr.label, '');
scr.marks = null; await move('e5'); scr.marks = [idx('e7'), idx('e5')]; await until((c) => c.kind === 'move' && c.turn === 'w' && c.mine, 'their move seen');
await wait(5600); assert.ok(brain.known.get(brain.last.fen.split(' ').slice(0, 4).join(' ')).ms >= 3000, 'thinks on while it is my turn');
{ const mid = cards.length; scr.marks = null; await move('Nf3'); await until((c) => c.kind === 'wait', 'my move seen'); await move('Nc6'); const t = await until((c) => c.kind === 'move' && c.fen.split(' ')[0] === scr.game.fen().split(' ')[0], 'next answer'); await wait(600); await move('Bb5'); console.log('live from the other side\'s turn: answer after', t, 'ms, my move seen while still thinking after', await until((c) => c.kind === 'wait' && c.played === 'Bb5', 'my move seen while thinking on'), 'ms'); assert.ok(cards.length > mid); }
await brain.act({ do: 'live' }); cards = []; await brain.act({ do: 'live' }); assert.ok(cards.length, 'off and on again at once must answer'); await brain.act({ do: 'live' });
while (brain.busy) await wait(20);
// Something lies on one square for a while: the answer stands. Only if it stays is it believed.
{
  scr.marks = null; scr.up = true; scr.game = new Chess('6k1/1pqn1r1p/r2p2pB/PR1Pp3/4p3/7P/2PQ1PP1/R5K1 w - - 0 1');
  brain.last = brain.earlier = null; cards = []; await brain.act({ do: 'live' });
  await wait(1800); assert.equal(brain.last.proven, true, 'a board that stays the same for a second is certain');
  const said = scr.label, keep = brain.patience; assert.ok(said); scr.cover = { v: 8, q: 60 }; const reads = log.filter((l) => l === 'read').length; await wait(2500);
  assert.ok(log.filter((l) => l === 'read').length > reads, 'the covered square was not even looked at');
  assert.ok(cards.every((c) => c.kind === 'move' && c.fen === cards[0].fen), 'answered for a covered board'); assert.equal(scr.label.slice(0, 2) + scr.label.slice(3), cards.at(-1).from + cards.at(-1).to);
  scr.cover = null; await wait(800); await move('Rab1'); await until((c) => c.kind === 'wait' && c.played === 'Rab1', 'my move after the cover');
  await move('Nc5'); await until((c) => c.kind === 'move' && c.fen.split(' ')[0] === scr.game.fen().split(' ')[0], 'their move after the cover');
  brain.patience = 1500; scr.cover = { v: 8, q: 60 }; await until((c) => c.kind === 'move' && c.fen.split(' ')[0].endsWith('1R2n1K1'), 'a square that stays different'); scr.cover = null; brain.patience = keep;
  await brain.act({ do: 'live' }); while (brain.busy) await wait(20); console.log('covered square: answer kept, then the game went on');
}
// Whatever goes wrong, nothing pops up: live mode keeps trying until it works.
{
  scr.marks = null; scr.game = new Chess('r1bqk2r/ppp2ppp/2np1n2/2b1p1N1/2B1P3/3P4/PPP2PPP/RNBQK2R w KQkq - 0 1');
  const { read, peek, open } = brain.p;
  for (const [what, breakIt] of [['no picture', () => { brain.p.read = brain.p.peek = async () => { throw new Error('refused'); }; }], ['no engines', () => { brain.p.open = async () => null; }]]) {
    while (brain.busy) await wait(20);
    brain.last = brain.earlier = null; brain.known.clear(); await brain.rest(); cards = []; breakIt();
    await brain.act({ do: 'live' }); await wait(1500);
    assert.ok(cards.length && cards.every((c) => c.quiet && c.kind !== 'move'), what); assert.equal(brain.live, true);
    Object.assign(brain.p, { read, peek, open }); const t = await until((c) => c.kind === 'move' && c.quiet, `${what}, then working again`);
    assert.equal(scr.label, 'g5→f7'); console.log(`${what}: answered by itself ${t} ms after it worked again`);
    await brain.act({ do: 'live' });
  }
  while (brain.busy) await wait(20);
}
// The game ends on my move: say so instead of waiting for the other side.
scr.game = new Chess('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1'); scr.marks = null; brain.last = brain.earlier = null; cards = [];
await brain.act({ do: 'live' }); assert.equal(cards.at(-1).san, 'Ra8#'); await move('Ra8#'); await until((c) => c.kind === 'over' && scr.label === 'mate', 'checkmate'); await brain.act({ do: 'live' });
while (brain.busy) await wait(20);
scr.game = new Chess('r1bqk2r/ppp2ppp/2np1n2/2b1p1N1/2B1P3/3P4/PPP2PPP/RNBQK2R w KQkq - 0 1'); brain.last = brain.earlier = null;
// Engines closed right before, and killed right in the middle of, a tap.
brain.known.clear(); cards = []; brain.rest(); await brain.tap(); assert.equal(cards.at(-1).kind, 'move');
brain.known.clear(); cards = []; const mid = brain.tap(); brain.rest(); await mid; assert.equal(cards.at(-1).kind, 'move');
brain.known.clear(); const before = engines.length, t0 = performance.now(); engines.slice(-2).forEach((e) => e.kill());
cards = []; await brain.tap(); assert.equal(cards.at(-1).kind, 'move'); assert.equal(engines.length, before + 2);
console.log('recovered from killed engines in', Math.round(performance.now() - t0), 'ms');
// An engine that does not run on this device at all: the other one answers alone.
for (const bad of ['stockfish', 'reckless']) {
  await brain.rest(); brain.known.clear(); const open = brain.p.open;
  brain.p.open = async (n) => (n === bad ? program(process.execPath, ['-e', 'process.exit(139)']) : open(n));
  cards = []; const t = performance.now(); await brain.tap(); assert.equal(cards.at(-1).kind, 'move'); assert.equal(cards.at(-1).engines.length, 1);
  console.log(`without ${bad}:`, cards.at(-1).engines[0], 'said', cards.at(-1).san, 'in', Math.round(performance.now() - t), 'ms, engines included');
  brain.p.open = open;
}
await brain.rest(); console.log('ok'); process.exit(0);
