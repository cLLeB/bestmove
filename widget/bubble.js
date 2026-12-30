// The floating pawn on Windows.
import { Brain } from './brain.js';

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const { getCurrentWindow } = window.__TAURI__.window;
const pip = document.getElementById('pip');

// The reading runs in a worker so the pawn keeps moving meanwhile.
const worker = new Worker('./reader-worker.js', { type: 'module' });
const pending = new Map();
let ticket = 0;
worker.onmessage = ({ data }) => { pending.get(data.id)?.(data); pending.delete(data.id); };
worker.onerror = (e) => { for (const f of pending.values()) f({ error: e.message || 'The reader stopped.' }); pending.clear(); };

const area = (b) => (b ? [Math.round(b.x), Math.round(b.y), Math.round(b.size)] : null);
async function look(box) {
  const buffer = await invoke('capture', { area: area(box) });
  return new Promise((resolve, reject) => {
    const id = ++ticket;
    pending.set(id, (d) => (d.error ? reject(new Error(d.error)) : resolve(d.reading)));
    worker.postMessage({ id, buffer, near: box && { x: box.x, y: box.y, size: box.size } }, [buffer]);
  });
}
const brain = new Brain({
  cores: navigator.hardwareConcurrency || 4,
  pace: { poll: 250, settle: 110 },
  peek: (box) => invoke('peek', { area: area(box) }).then((b) => new Uint8Array(b)),
  restore: () => invoke('restore'),
  // Where the board was: a photograph of just that part is enough, and quick.
  // Not there any more: the whole screen is searched.
  read: async (box) => (box && await look(box)) || look(null),
  async open(name) {
    let cb = () => {};
    const off = await listen(`engine-${name}`, (e) => cb(e.payload));
    if (!(await invoke('engine_start', { name }))) { off(); return null; }
    let queue = Promise.resolve(); // keeps the lines in order
    return {
      send: (line) => { queue = queue.then(() => invoke('engine_send', { name, line })).catch(() => {}); },
      listen: (f) => { cb = f; },
      close: () => { off(); queue = queue.then(() => invoke('engine_stop', { name })).catch(() => {}); return queue; },
    };
  },
  overlay: (data) => invoke('show_overlay', { data }),
  card: (data) => (data.quiet ? invoke('hide_window', { name: 'card' }) : invoke('show_card', { data, height: data.height })),
  label(text) {
    const move = document.getElementById('move');
    pip.classList.toggle('says', !!text);
    pip.setAttribute('aria-label', text ? `Best move: ${text}` : 'Show my best move');
    if (!text) return;
    move.style.fontSize = '';
    move.textContent = text;
    const wide = move.getComputedTextLength();
    if (wide > 59) move.style.fontSize = `${22 * 59 / wide}px`;
  },
  hide: (name) => invoke('hide_window', { name }),
  mood: (m) => { document.body.className = m; },
  site: (fen) => invoke('open_site', { fen }),
});
listen('card-action', ({ payload }) => brain.act(payload));

// Tap: live mode on or off. Drag: move the pawn.
let down = null;
pip.addEventListener('pointerdown', (e) => { if (e.button === 0) down = { x: e.screenX, y: e.screenY }; });
pip.addEventListener('pointermove', (e) => {
  if (!down || Math.hypot(e.screenX - down.x, e.screenY - down.y) < 5) return;
  down = null;
  invoke('hide_window', { name: 'card' });
  getCurrentWindow().startDragging();
});
pip.addEventListener('pointerup', () => { if (down) { down = null; brain.act({ do: 'live' }); } });
// Right click: the details, or a single answer when not following a game.
pip.addEventListener('contextmenu', (e) => { e.preventDefault(); brain.details(); });
window.brain = brain;
