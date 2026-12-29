import { Engine } from './core/uci.js';
import { decide } from './core/verdict.js';
import { arrow } from './core/arrow.js';
import { gridFrom, toFen, placement, PIECES } from './core/reader.js';
import { Chess, validateFen } from './core/vendor/chess.js';

const $ = (id) => document.getElementById(id);
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const art = (c) => `pieces/${c < 7 ? 'w' : 'b'}${PIECES[c].toUpperCase()}.svg`;
const NAME = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };
const side = (t) => (t === 'w' ? 'White' : 'Black');

const s = { fen: START, up: true, doubtful: [], fix: false, brush: 0, sel: null, back: [], show: null };

/* ---------- engine: Stockfish's light build, loaded on first use ---------- */
let engine = null;
function getEngine() {
  engine ??= (async () => {
    const w = new Worker('engine/stockfish-19-lite-single.js');
    const io = { send: (l) => w.postMessage(l), listen: (f) => { w.onmessage = (e) => String(e.data).split('\n').forEach((l) => f(l)); }, close: () => w.terminate() };
    return new Engine('Stockfish 19', io).start({ Hash: 32 });
  })();
  engine.catch(() => { engine = null; });
  return engine;
}

/* ---------- reading pictures ---------- */
const reader = new Worker('reader-worker.js', { type: 'module' });
let jobs = 0;
function read(img) {
  return new Promise((resolve, reject) => {
    const id = ++jobs;
    const on = ({ data }) => { if (data.id !== id) return; reader.removeEventListener('message', on); data.error ? reject(new Error(data.error)) : resolve(data.reading); };
    reader.addEventListener('message', on);
    reader.postMessage({ id, img }, [img.data.buffer]);
  });
}

async function take(blob) {
  say('Reading the picture…');
  let bmp;
  try { bmp = await createImageBitmap(blob); } catch { say('That file is not a picture I can open.'); return; }
  // Very large photos are scaled down: a board needs no more than this.
  const k = Math.min(1, 3000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height);
  try {
    const r = await read({ width: d.width, height: d.height, data: d.data });
    if (!r) { say('I could not find a flat chess board in that picture.', 'All 64 squares must be visible, seen straight from above.'); return; }
    s.back = [];
    set(r.fen, { up: r.whiteBottom, doubtful: r.doubtful.map((i) => (r.whiteBottom ? i : 63 - i)) });
  } catch (e) { say('Something went wrong while reading.', e.message); }
}

/* ---------- board ---------- */
const name = (i) => 'abcdefgh'[i % 8] + (8 - (i >> 3)); // i counts from a8
function draw() {
  const grid = gridFrom(s.fen), b = $('board');
  const legal = s.sel === null || s.fix ? [] : movesFrom(name(s.sel));
  b.replaceChildren();
  for (let v = 0; v < 64; v++) {
    const i = s.up ? v : 63 - v, q = document.createElement('button');
    q.className = `sq${((v >> 3) + v) & 1 ? ' d' : ''}${s.sel === i ? ' sel' : ''}${legal.some((m) => m.to === name(i)) ? ' dot' : ''}${s.doubtful.includes(i) ? ' odd' : ''}`;
    q.setAttribute('aria-label', `${name(i)} ${grid[i] ? `${grid[i] < 7 ? 'white' : 'black'} ${NAME[PIECES[grid[i]].toUpperCase()]}` : 'empty'}`);
    if (grid[i]) { const im = new Image(); im.src = art(grid[i]); im.alt = ''; im.draggable = false; q.append(im); }
    if (v % 8 === 0) q.insertAdjacentHTML('beforeend', `<i class="r">${name(i)[1]}</i>`);
    if (v > 55) q.insertAdjacentHTML('beforeend', `<i class="f">${name(i)[0]}</i>`);
    q.onclick = () => tapped(i);
    b.append(q);
  }
  if (s.show && !s.fix) b.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 800 800" aria-hidden="true">${arrow({ x: 0, y: 0, size: 800 }, s.show.from, s.show.to, s.up)}</svg>`);
  $('side').textContent = `${s.fen.split(' ')[1] === 'w' ? 'Black' : 'White'} to move`;
  $('fen').value = s.fen;
  $('undo').disabled = !s.back.length;
}

function movesFrom(sq) {
  try { return new Chess(s.fen, { skipValidation: true }).moves({ square: sq, verbose: true }); } catch { return []; }
}

function tapped(i) {
  if (s.fix) {
    const grid = gridFrom(s.fen);
    grid[i] = grid[i] === s.brush ? 0 : s.brush;
    s.doubtful = s.doubtful.filter((d) => d !== i);
    s.fen = toFen(grid, true, s.fen.split(' ')[1]).fen;
    draw();
    return;
  }
  if (s.sel !== null) {
    const m = movesFrom(name(s.sel)).find((m) => m.to === name(i) && (!m.promotion || m.promotion === 'q'));
    if (m) { play(m.from + m.to + (m.promotion || '')); return; }
  }
  s.sel = gridFrom(s.fen)[i] && s.sel !== i && movesFrom(name(i)).length ? i : null;
  draw();
}

function play(u) {
  const g = new Chess(s.fen, { skipValidation: true });
  g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  s.back.push(s.fen);
  set(g.fen(), { keep: true });
}

function set(fen, { up = s.up, doubtful = [] } = {}) {
  Object.assign(s, { fen, up, doubtful, sel: null, show: null });
  draw();
  solve();
}

/* ---------- answer ---------- */
function say(big, soft = '') {
  const a = $('answer');
  a.replaceChildren();
  a.insertAdjacentHTML('beforeend', '<p class="big"></p>');
  a.lastChild.textContent = big;
  if (soft) { a.insertAdjacentHTML('beforeend', '<p class="soft"></p>'); a.lastChild.textContent = soft; }
}

let round = 0;
async function solve() {
  const mine = ++round, fen = s.fen, turn = fen.split(' ')[1];
  const v = validateFen(fen);
  if (!v.ok) { say('This position is not possible yet.', `${v.error.replace(/^Invalid FEN: /, '')}. Use “Fix pieces” to correct it.`); return; }
  const other = fen.replace(/ [wb] /, turn === 'w' ? ' b ' : ' w ').replace(/ [a-h][36] /, ' - ');
  if (new Chess(other, { skipValidation: true }).inCheck()) {
    say(`${side(turn === 'w' ? 'b' : 'w')} is in check, so it must be their move.`, 'Press the “to move” button, or fix the pieces.');
    return;
  }
  say('Thinking…');
  try {
    const e = await getEngine();
    if (mine !== round) return;
    const r = await decide([e], fen, { movetime: 700 });
    if (mine !== round) return;
    if (r.over) { say(r.over === 'checkmate' ? `Checkmate: ${side(turn === 'w' ? 'b' : 'w')} won` : 'Stalemate: a draw'); return; }
    s.show = r;
    draw();
    const a = $('answer');
    say(r.text, `${r.san}, ${r.score}. ${r.verdict}.${r.why ? ` ${r.why}` : ''}`);
    a.insertAdjacentHTML('afterbegin', '<p class="soft"></p>');
    a.firstChild.textContent = `Best move for ${side(turn)}`;
    if (s.doubtful.length) { a.insertAdjacentHTML('beforeend', '<p class="soft">I was not sure about the squares marked in red. Check them first.</p>'); }
    if (r.line.length > 1) { a.insertAdjacentHTML('beforeend', '<p class="soft"></p>'); a.lastChild.textContent = `Expected: ${r.line.slice(0, 6).join(' ')}`; }
    const chips = document.createElement('div');
    chips.className = 'chips';
    const go = document.createElement('button');
    go.className = 'go'; go.textContent = `Play ${r.san}`; go.onclick = () => play(r.uci);
    chips.append(go);
    for (const m of r.others.slice(0, 2)) {
      const b = document.createElement('button');
      b.textContent = `${m.san}, ${m.rank}`; b.title = m.text;
      b.onclick = () => { s.show = m; draw(); };
      chips.append(b);
    }
    a.append(chips);
  } catch (e) { say('The engine could not start.', e.message); }
}

/* ---------- controls ---------- */
$('file').onchange = (e) => { const f = e.target.files[0]; if (f) take(f); e.target.value = ''; };
$('paste').onclick = async () => {
  try {
    for (const it of await navigator.clipboard.read()) {
      const t = it.types.find((x) => x.startsWith('image/'));
      if (t) { take(await it.getType(t)); return; }
    }
    say('There is no picture on the clipboard.', 'Take a screenshot first, then press Paste.');
  } catch { say('Your browser did not let me read the clipboard.', 'Press Ctrl+V instead, or choose the file.'); }
};
addEventListener('paste', (e) => {
  const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
  if (f) { e.preventDefault(); take(f); }
});
let over = 0;
addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { over++; $('drop').hidden = false; } });
addEventListener('dragleave', () => { if (--over <= 0) { over = 0; $('drop').hidden = true; } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); over = 0; $('drop').hidden = true; const f = e.dataTransfer.files[0]; if (f) take(f); });
$('example').onclick = async () => take(await (await fetch('example.png')).blob());
$('side').onclick = () => { const g = gridFrom(s.fen); s.back = []; const t = s.fen.split(' ')[1] === 'w' ? 'b' : 'w'; const f = s.fen.split(' '); f[1] = t; f[3] = '-'; set(f.join(' '), { doubtful: s.doubtful }); void g; };
$('turn').onclick = () => { s.up = !s.up; draw(); };
$('start').onclick = () => { s.back = []; set(START, { up: true }); };
$('undo').onclick = () => { const f = s.back.pop(); if (f) set(f); };
$('fix').onclick = () => {
  s.fix = !s.fix;
  $('fix').setAttribute('aria-pressed', s.fix);
  $('fix').textContent = s.fix ? 'Done fixing' : 'Fix pieces';
  $('palette').hidden = !s.fix;
  s.sel = null;
  if (s.fix) { round++; s.show = null; say('Pick a piece, then tap squares.', 'Tap a square again to empty it. Press “Done fixing” for the answer.'); draw(); } else set(s.fen);
};
$('fen').onchange = (e) => {
  let f = e.target.value.trim();
  if (f.split(/\s+/).length === 1) f += ' w - - 0 1';
  if (/^([1-8KQRBNPkqrbnp]{1,8}\/){7}[1-8KQRBNPkqrbnp]{1,8} [wb] \S+ \S+/.test(f)) { s.back = []; set(f); } else say('That is not a position I understand.');
};
for (const c of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
  const b = document.createElement('button');
  b.setAttribute('aria-pressed', c === 0);
  b.setAttribute('aria-label', c ? `${c < 7 ? 'white' : 'black'} ${NAME[PIECES[c].toUpperCase()]}` : 'empty');
  if (c) { const im = new Image(); im.src = art(c); im.alt = ''; b.append(im); } else b.textContent = '✕';
  b.onclick = () => { s.brush = c; [...$('palette').children].forEach((x) => x.setAttribute('aria-pressed', x === b)); };
  $('palette').append(b);
}

/* ---------- start ---------- */
function fromLink() {
  const m = location.hash.match(/^#fen=([^&]+)/);
  if (!m) return false;
  const f = decodeURIComponent(m[1]).replace(/_/g, ' ');
  if (!/^([1-8KQRBNPkqrbnp]{1,8}\/){7}[1-8KQRBNPkqrbnp]{1,8} [wb] \S+ \S+/.test(f)) return false;
  s.back = [];
  set(f, { up: f.split(' ')[1] === 'w' });
  return true;
}
addEventListener('hashchange', fromLink);
if (!fromLink()) draw();
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').then(async () => {
    if (!location.search.includes('shared')) return;
    const c = await caches.open('shared'), r = await c.match('picture');
    if (r) { await c.delete('picture'); take(await r.blob()); }
    history.replaceState(null, '', './');
  }).catch(() => {}); // only offline use is lost
}
window.bestmove = { state: s, take };
void placement;
