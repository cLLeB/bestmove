// Drives the real Windows app, started with launch.py on a hidden desktop.
// Only the picture of the screen is pretend; windows, reader and engines are real.
//   node tests/windows/app.mjs <port> <folder for pictures>
import assert from 'node:assert'; import fs from 'node:fs';
import { Chess } from '../../core/vendor/chess.js'; import { gridFrom } from '../../core/reader.js';
const [port, shots] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function page(name) {
  let t;
  for (let i = 0; i < 60 && !t; i++) { try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page' && x.url.includes(`${name}.html`)); } catch { /* not up yet */ } if (!t) await sleep(300); }
  if (!t) throw new Error(`no ${name} window`);
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const wait = new Map(), log = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { wait.get(m.id)?.(m); wait.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') log.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') log.push(m.params.entry.text);
  });
  const send = (method, params = {}) => new Promise((r) => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');
  const ev = async (x) => { const { result: r } = await send('Runtime.evaluate', { expression: `(async()=>{${x}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(`${name}: ${r.exceptionDetails.exception?.description}`); return r.result.value; };
  const shot = async (n) => { const m = await Promise.race([send('Page.captureScreenshot', { format: 'png' }), sleep(5000)]); if (m?.result) fs.writeFileSync(`${shots}/${n}.png`, Buffer.from(m.result.data, 'base64')); else console.log('no picture of', name); };
  const press = async (sel, button = 'left') => { await sleep(60); const [x, y] = await ev(`const r=${sel}.getBoundingClientRect(); return [r.x+r.width/2, r.y+r.height/2]`); for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 }); };
  return { ev, shot, press, send, log, text: () => ev('return document.body.innerText.replace(/\\n+/g," | ")') };
}
const until = async (f, what, ms = 12000) => { const t = performance.now(); let v; while (performance.now() - t < ms) { v = await f(); if (v) return Math.round(performance.now() - t); await sleep(20); } throw new Error(`timeout: ${what}; card says: ${await card.text()}; mood ${await bubble.ev('return document.body.className')}; ${JSON.stringify([bubble.log, card.log, overlay.log])}`); };

const [bubble, card, overlay] = await Promise.all(['bubble', 'card', 'overlay'].map(page));
await until(() => bubble.ev('return !!window.brain'), 'the pawn');
// Right click opens the details (or closes them, so close them first).
const single = async () => { await bubble.ev("if (brain.full) await brain.act({ do: 'close' })"); await bubble.press("document.getElementById('pip')", 'right'); };
const says = () => bubble.ev("return document.getElementById('pip').classList.contains('says') ? document.getElementById('move').textContent : ''");
const kind = () => bubble.ev('return brain.shown?.kind');
await single(); // right click: a single answer
await until(async () => /Something went wrong/.test(await card.text()), 'a refused photograph must be reported');
await until(() => bubble.ev('return !brain.busy'), 'free again');
const sheet = fs.readFileSync(new URL('../fixtures/pieces-60px.rgba', import.meta.url)).toString('base64');
const setup = await bubble.ev(`
  const inv = window.__TAURI__.core.invoke, Q = 60;
  const m = await inv('plugin:window|current_monitor', { label: 'bubble' }).catch(() => null) || { size: { width: screen.width * devicePixelRatio, height: screen.height * devicePixelRatio } };
  const s = window.scr = { W: Math.round(m.size.width), H: Math.round(m.size.height), x: 200, y: 150, grid: null, real: [] };
  const sheet = Uint8Array.from(atob('${sheet}'), (c) => c.charCodeAt(0));
  s.paint = (part) => { // part: like the app, only the board and one square around it
    const d = new Uint8Array(16 + s.W * s.H * 4).fill(40), head = (b, ...v) => v.forEach((x, i) => new DataView(b).setUint32(i * 4, x, true)); head(d.buffer, s.W, s.H, 0, 0);
    if (s.grid) for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const col = (r + c) & 1 ? [118, 150, 86] : [238, 238, 210], v = s.grid[r * 8 + c];
      for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) {
        const p = 16 + ((s.y + r * Q + j) * s.W + s.x + c * Q + i) * 4, k = v ? ((v - 1) * Q * Q + j * Q + i) * 4 : 0, a = v ? sheet[k + 3] / 255 : 0;
        for (let q = 0; q < 3; q++) d[p + q] = col[q] * (1 - a) + (v ? sheet[k + q] * a : 0); d[p + 3] = 255;
      }
    }
    if (!part) return d.buffer;
    const [x, y, n] = part, m = (n >> 3) + 8, l = Math.max(0, x - m), t = Math.max(0, y - m), w = Math.min(s.W, x + n + m) - l, h = Math.min(s.H, y + n + m) - t, o = new Uint8Array(16 + w * h * 4);
    head(o.buffer, w, h, l, t); for (let j = 0; j < h; j++) o.set(d.subarray(16 + ((t + j) * s.W + l) * 4, 16 + ((t + j) * s.W + l + w) * 4), 16 + j * w * 4);
    return o.buffer;
  };
  // Windows cannot photograph a hidden desktop, so the real call is made (it
  // hides and shows the windows as usual), and its failure is replaced by a picture.
  const timed = async (cmd, a) => { const t = performance.now(), b = await inv(cmd, a).catch((e) => String(e)); s.real.push([cmd, b.byteLength ?? b, Math.round(performance.now() - t)]); };
  const worker = new Worker('./reader-worker.js', { type: 'module' }), jobs = new Map(); let n = 0;
  worker.onmessage = ({ data }) => { jobs.get(data.id)(data); jobs.delete(data.id); };
  brain.p.read = async (box) => {
    const area = box ? [box.x, box.y, box.size].map(Math.round) : null; await timed('capture', { area });
    const buffer = s.paint(area), id = ++n;
    const d = await new Promise((r) => { jobs.set(id, r); worker.postMessage({ id, buffer, near: box && { x: box.x, y: box.y, size: box.size } }, [buffer]); });
    if (d.error) throw new Error(d.error);
    return d.reading || (box ? brain.p.read(null) : null);
  };
  brain.p.peek = async (box) => {
    await timed('peek', { area: box ? [box.x, box.y, box.size].map(Math.round) : null });
    const px = new Uint8Array(s.paint(), 16), out = new Uint8Array(12288), x = box?.x || 0, y = box?.y || 0, w = box?.size || s.W, h = box?.size || s.H;
    for (let j = 0, k = 0; j < 64; j++) for (let i = 0; i < 64; i++) for (let q = 0; q < 3; q++) out[k++] = px[(Math.floor(y + (j + .5) * h / 64) * s.W + Math.floor(x + (i + .5) * w / 64)) * 4 + q];
    return out;
  };
  return { W: s.W, H: s.H, dpr: devicePixelRatio, cores: navigator.hardwareConcurrency };`);
console.log(setup);
const show = (g) => bubble.ev(`scr.grid = ${JSON.stringify([...gridFrom(g.fen(), true)])}`);
const last = () => bubble.ev('return brain.last && { fen: brain.last.fen, box: brain.last.box, arrow: brain.last.arrow, timing: brain.timing }');
const place = (p) => p.ev('const w = window.__TAURI__.window.getCurrentWindow(), [a, b, v] = await Promise.all([w.outerPosition(), w.outerSize(), w.isVisible()]); return { x: a.x, y: a.y, w: b.width, h: b.height, visible: v }');

/* nothing on screen */
await single();
await until(async () => /No board found/.test(await card.text()), 'no board');
await card.shot('card-none'); await bubble.shot('bubble-puzzled');

/* one tap */
const g = new Chess('r1bqk2r/ppp2ppp/2np1n2/2b1p1N1/2B1P3/3P4/PPP2PPP/RNBQK2R w KQkq - 0 1'); await show(g);
for (const n of ['first', 'second', 'third']) {
  await bubble.ev("document.body.className = ''; await window.__TAURI__.core.invoke('hide_window', { name: 'card' })"); const t = performance.now();
  await single();
  await until(() => bubble.ev("return document.body.className === 'happy' && !brain.busy"), 'answer');
  console.log(`${n} tap: ${Math.round(performance.now() - t)} ms`, JSON.stringify((await last()).timing), await card.text());
}
assert.match(await card.text(), /Best move for White.*Knight g5 takes pawn on f7.*Line off/); assert.equal(await says(), 'g5→f7');
{ const w = await bubble.ev("return document.getElementById('move').getComputedTextLength()"); assert.ok(w <= 60, `the move is wider than the pawn: ${w}`); }
assert.equal((await last()).fen.split(' ')[0], g.fen().split(' ')[0]);
const pos = { bubble: await place(bubble), card: await place(card), overlay: await place(overlay) };
console.log(JSON.stringify(pos), 'real capture calls:', JSON.stringify(await bubble.ev('return scr.real.slice(-3)')));
assert.ok(pos.bubble.visible && pos.card.visible && pos.overlay.visible);
assert.deepEqual([pos.bubble.w, pos.bubble.h], [40, 40].map((v) => Math.round(v * setup.dpr)), 'the pawn window has the wrong size');
assert.ok(pos.bubble.x >= 0 && pos.bubble.x + pos.bubble.w <= setup.W, 'the pawn hangs over the edge');
assert.deepEqual([pos.overlay.w, pos.overlay.h], [setup.W, setup.H]);
assert.ok(pos.card.x >= 0 && pos.card.x + pos.card.w <= setup.W && (pos.card.x + pos.card.w <= pos.bubble.x || pos.card.x >= pos.bubble.x + pos.bubble.w), 'card must not cover the pawn');
const drawn = await overlay.ev("const r = document.getElementById('layer').getBBox(); return [r.x, r.y, r.x + r.width, r.y + r.height].map((v) => v * devicePixelRatio)");
console.log('line covers, in screen pixels:', drawn.map(Math.round).join(', '), '(from g5, middle at 590,360, to f7, middle at 530,240)');
assert.ok([528, 240, 582, 344].every((v, n) => Math.abs(drawn[n] - v) < 8), 'the line is in the wrong place');
await Promise.all([bubble.shot('bubble-happy'), card.shot('card-move'), overlay.shot('overlay')]);
const over = await card.ev("const m = document.getElementById('card'); return { needs: m.scrollHeight, has: innerHeight, wide: m.scrollWidth - innerWidth }");
console.log('card room:', over); assert.ok(over.needs <= over.has && over.wide <= 0, 'the card text is cut off');

/* out of the way for a photograph */
const seen = await bubble.ev(`
  const W = window.__TAURI__.window, all = await W.getAllWindows(), look = async () => Object.fromEntries(await Promise.all(all.map(async (w) => [w.label, await w.isVisible()])));
  const before = await look(), p = window.__TAURI__.core.invoke('capture', { area: null }).catch(() => {}); let hidden = {};
  for (let i = 0; i < 40; i++) { const l = await look(); for (const k in l) if (!l[k]) hidden[k] = true; if (await Promise.race([p.then(() => true), null])) break; }
  await p; const after = await look();
  const near = window.__TAURI__.core.invoke('capture', { area: [0, 0, 100] }).catch(() => {}); let moved = {};
  for (let i = 0; i < 40; i++) { const l = await look(); if (!l.bubble) moved.bubble = true; if (await Promise.race([near.then(() => true), null])) break; }
  return { before, hidden, after, moved };`);
console.log('photograph:', JSON.stringify(seen));
assert.deepEqual(seen.hidden, { bubble: true, card: true, overlay: true }); assert.equal(seen.after.bubble, true); assert.deepEqual(seen.moved, {}, 'the pawn should not blink when it is not over the board');
await single(); await until(async () => (await place(card)).visible && (await place(overlay)).visible, 'card and arrow are back');

/* no card may cut off its text or buttons */
for (const [d, h] of [[{ kind: 'wait', played: 'Nxf7', live: true }, 146], [{ kind: 'lost', live: true }, 146], [{ kind: 'none', live: true }, 176], [{ kind: 'none' }, 128], [{ kind: 'over', over: 'checkmate', turn: 'w', live: true }, 128], [{ kind: 'over', over: 'stalemate', turn: 'w' }, 96], [{ kind: 'odd', text: 'missing black king' }, 150], [{ kind: 'error', text: 'Android would not let me see this screen. Some apps block screenshots.' }, 128],
  [{ kind: 'move', turn: 'b', text: 'Pawn e2 takes knight on d1, becomes a queen', san: 'exd1=Q+', score: '+12.4', verdict: 'You are losing, this is the toughest reply', why: 'Gives up material for an attack that works.', others: [{ san: 'exd1=R+', rank: 'slightly worse' }, { san: 'exf1=Q+', rank: 'slightly worse' }], line: true, engines: ['a', 'b'], agreed: false, note: 'Still exd1=Q+ after 7.5 s of thinking. exd1=R+ and exf1=Q+ are just as good.', live: true, both: true }, 236]]) {
  await bubble.ev(`await window.__TAURI__.core.invoke('show_card', { data: ${JSON.stringify(d)}, height: ${h} })`); await sleep(250);
  const r = await card.ev("const m = document.getElementById('card'), edge = m.getBoundingClientRect(), b = [...m.querySelectorAll('button')].filter((x) => x.scrollWidth > x.clientWidth + 1 || x.getBoundingClientRect().right > edge.right - 8 || x.getBoundingClientRect().bottom > edge.bottom - 4).map((x) => x.textContent); return { needs: m.scrollHeight, has: m.clientHeight, b }");
  if (d.kind === 'move') { const c = await place(card); await card.shot('card-longest'); assert.ok(c.y >= 0 && c.y + c.h <= setup.H); }
  if (r.needs > r.has || r.b.length) { await card.shot(`cut-${d.kind}`); console.log('CUT OFF', d.kind, h, JSON.stringify(r)); process.exitCode = 1; }
}

/* live */
await single(); await until(async () => /Go live/.test(await card.text()) && !(await bubble.ev('return brain.busy')), 'a real card again');
await card.press("document.querySelector('.x')"); await until(async () => !(await place(card)).visible, 'closed');
const button = (t) => `[...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('${t}'))`;
await bubble.press("document.getElementById('pip')"); // tap: live
await until(() => bubble.ev("return document.body.className === 'live' && !brain.busy"), 'live');
await until(async () => (await says()) === 'g5→f7', 'the move on the pawn'); assert.equal((await place(card)).visible, false, 'nothing may pop out of the pawn'); await bubble.shot('bubble-live');
const times = [];
for (const [mine, reply] of [['Nxf7', 'Qe7'], ['Nxh8', 'Ng4'], ['Rf1', 'Qf6']]) {
  g.move(mine); await show(g); await until(async () => (await kind()) === 'wait' && (await says()) === '', `waiting after ${mine}`); if (mine === 'Nxf7') await bubble.shot('bubble-wait');
  g.move(reply); await show(g);
  times.push(await until(async () => (await kind()) === 'move' && (await says()) && (await last()).fen.split(' ')[0] === g.fen().split(' ')[0], `answer to ${reply}`));
}
console.log('live, from the move on screen to the new answer, ms:', times.join(', '));
// Replies that come while the pawn is still busy with my move: it must never get stuck on its face.
{
  const quick = [], b = new Chess(); await show(b); await until(async () => (await kind()) === 'move' && (await last()).fen.split(' ')[0] === b.fen().split(' ')[0], 'a new game');
  for (let k = 0; k < 12; k++) {
    const any = () => { const l = b.moves().filter((m) => !/[+#=]/.test(m)); return l[(k * 7 + 3) % l.length]; };
    b.move(any()); await show(b); await sleep(k * 90); b.move(any()); await show(b);
    quick.push(await until(async () => (await kind()) === 'move' && (await says()) && (await last()).fen.split(' ')[0] === b.fen().split(' ')[0], `answer ${k * 90} ms after my move`, 6000));
  }
  console.log('quick replies, ms:', quick.join(', ')); await show(g); await until(async () => (await kind()) === 'move' && (await last()).fen.split(' ')[0] === g.fen().split(' ')[0], 'back to the game');
}
await bubble.ev('scr.grid = null'); await until(async () => (await kind()) === 'lost', 'board gone');
await show(g); await until(async () => (await kind()) === 'move' && !!(await says()), 'board back'); assert.equal((await place(card)).visible, false);
await bubble.ev("await brain.act({ do: 'line' })"); await until(async () => !(await place(overlay)).visible, 'the line switched off'); assert.equal(await bubble.ev("return localStorage.getItem('line')"), 'off'); await bubble.ev("await brain.act({ do: 'line' })"); await until(async () => (await place(overlay)).visible, 'the line switched on');
await bubble.press("document.getElementById('pip')"); // tap again: off
await until(async () => !(await place(card)).visible && !(await place(overlay)).visible, 'live off');
assert.equal(await bubble.ev('return brain.live'), false);
const real = await bubble.ev('return scr.real'); const med = (c) => { const l = real.filter((r) => r[0] === c).map((r) => r[2]).sort((a, b) => a - b); return `${c}: ${l.length} calls, median ${l[l.length >> 1]} ms, slowest ${l.at(-1)} ms, sizes ${[...new Set(real.filter((r) => r[0] === c).map((r) => r[1]))]}`; };
console.log(med('capture')); console.log(med('peek'));
for (const p of [bubble, card, overlay]) assert.deepEqual(p.log.filter((l) => !/status of 500/.test(l)), []); // 500: the photograph refused on a hidden desktop
console.log(process.exitCode ? 'cards need work' : 'ok'); process.exit();
