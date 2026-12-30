// A whole live game on an Android emulator or a phone with the test build and the practice board app:
//   node tests/android/live.mjs <adb> <device>
import assert from 'node:assert'; import { execFileSync } from 'node:child_process';
import { Chess } from '../../core/vendor/chess.js';
const [adb, dev] = process.argv.slice(2), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const a = (...x) => execFileSync(adb, ['-s', dev, ...x], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const pid = a('shell', 'pidof', 'io.github.clleb.bestmove'); a('forward', 'tcp:19778', `localabstract:webview_devtools_remote_${pid}`);
const t0 = (await (await fetch('http://127.0.0.1:19778/json')).json()).find((x) => x.url.includes('android.html'));
const ws = new WebSocket(t0.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const wait = new Map(); ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); wait.get(m.id)?.(m); wait.delete(m.id); });
const ev = async (x) => { const m = await new Promise((r) => { wait.set(++id, r); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `(async()=>{${x}})()`, awaitPromise: true, returnByValue: true } })); }); if (m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description); return m.result.result.value; };
const until = async (x, what, ms = 15000) => { const t = performance.now(); while (performance.now() - t < ms) { if (await ev(x)) return Math.round(performance.now() - t); await sleep(25); } throw new Error(`timeout: ${what}: ${JSON.stringify(await ev('return [window.cards.at(-1), brain.live, brain.busy, brain.timing]'))}`); };
const show = (g, m) => a('shell', `am start -n test.board/.BoardActivity --es fen '${g.fen().replaceAll(' ', '_')}'${m ? ` --es from ${m.from} --es to ${m.to}` : ''}`);
for (let i = 0; i < 40 && !(await ev('return !!window.brain')); i++) await sleep(250);
await ev(`if (!window.wrapped) { window.wrapped = true; window.cards = []; const c = brain.p.card; brain.p.card = (d) => { cards.push(d); return c(d); };
  window.cost = []; const r = brain.p.read, k = brain.p.peek; brain.p.read = async (b) => { const t = performance.now(), v = await r(b); cost.push(['read', Math.round(performance.now() - t)]); return v; }; brain.p.peek = async (b) => { const t = performance.now(), v = await k(b); cost.push(['peek', Math.round(performance.now() - t)]); return v; }; }
  window.cards.length = 0; await brain.setLive(false); brain.last = brain.earlier = null; brain.both = false;`);
const g = new Chess(); show(g); await sleep(900);
await ev('brain.act({ do: "live" })');
console.log('first answer', await until('return cards.at(-1)?.kind === "move"', 'first answer'), 'ms');
const times = [], own = [];
for (const [mine, reply] of [['e4', 'e5'], ['Nf3', 'Nc6'], ['Bc4', 'Bc5'], ['O-O', 'Nf6'], ['d3', 'O-O']]) {
  show(g, g.move(mine)); own.push(await until(`const c = cards.at(-1); return c.kind === 'wait' && c.played === '${mine}'`, `seeing ${mine}`));
  show(g, g.move(reply)); times.push(await until(`const c = cards.at(-1); return c.kind === 'move' && c.fen.split(' ')[0] === '${g.fen().split(' ')[0]}'`, `answer to ${reply}`));
  assert.equal((await ev('return cards.at(-1).fen')).split(' ').slice(1, 3).join(' '), g.fen().split(' ').slice(1, 3).join(' '));
}
console.log('own moves noticed, ms:', own.join(', ')); console.log('their move to my new arrow, ms:', times.join(', '));
const n = await ev('return cards.length'); await sleep(2500); assert.equal(await ev('return cards.length'), n, 'a still board must not be answered again');
// The other side answers while the pawn is still busy with my move: it must never get stuck.
const quick = [];
for (const [k, [mine, reply]] of [['Re1', 'd6'], ['c3', 'a6'], ['h3', 'h6'], ['a4', 'Ba7'], ['Nbd2', 'Re8'], ['b4', 'Be6']].entries()) {
  show(g, g.move(mine)); await sleep(k * 250); show(g, g.move(reply));
  quick.push(await until(`const c = cards.at(-1); return c.kind === 'move' && c.fen.split(' ')[0] === '${g.fen().split(' ')[0]}'`, `answer to the quick ${reply}`));
}
console.log('quick replies to my new move, ms:', quick.join(', '));
const cost = await ev('return cost'); for (const k of ['read', 'peek']) { const l = cost.filter((c) => c[0] === k).map((c) => c[1]).sort((x, y) => x - y); console.log(k, 'median', l[l.length >> 1], 'ms, slowest', l.at(-1), 'ms, of', l.length); }
a('shell', 'input', 'keyevent', 'KEYCODE_SLEEP'); await until('return !brain.live', 'live mode must stop when the screen goes off', 8000);
a('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'); a('shell', 'wm', 'dismiss-keyguard');
console.log('ok'); process.exit(0);
