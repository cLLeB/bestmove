// The Android side: the service (PawnService.java) is reachable as `phone`.
import { Brain } from './brain.js';
import { loadWeights } from './core/net.js';
import { readImage } from './core/reader.js';

const nets = fetch('./core/reader.weights.bin').then((r) => r.arrayBuffer()).then(loadWeights);
const waiting = new Map(), ears = new Map();
let n = 0;

window.shot = async (id, ok) => {
  const f = waiting.get(id);
  waiting.delete(id);
  if (!f) return;
  if (!ok) { f.reject(new Error('Android would not let me see this screen. Some apps block screenshots.')); return; }
  fetch(`./shot/${id}`).then((r) => r.arrayBuffer()).then(f.resolve, f.reject);
};
window.heard = (name, text) => { const f = ears.get(name); if (f) for (const l of text.split('\n')) if (l) f(l); };

function shoot(kind, box) {
  return new Promise((resolve, reject) => {
    const id = ++n;
    waiting.set(id, { resolve, reject });
    phone.shoot(id, kind, Math.round(box?.x || 0), Math.round(box?.y || 0), Math.round(box?.size || 0));
  });
}

window.brain = new Brain({
  cores: phone.cores(),
  hash: 64,
  pace: { poll: 380, settle: 120, direct: true }, // Android allows about three screenshots a second
  async read(box) {
    const b = await shoot('full', box), v = new DataView(b);
    return readImage({ width: v.getUint32(0, true), height: v.getUint32(4, true), data: new Uint8ClampedArray(b, 8) }, await nets, { near: box });
  },
  peek: (box) => shoot('peek', box).then((b) => new Uint8Array(b)),
  restore: () => phone.restore(),
  async open(name) {
    if (!phone.open(name)) return null;
    return { send: (l) => phone.send(name, l), listen: (f) => ears.set(name, f), close: () => { ears.delete(name); phone.close(name); } };
  },
  overlay: (d) => phone.overlay(JSON.stringify(d)),
  card: (d) => phone.card(JSON.stringify(d)),
  label: (t) => phone.label(t),
  hide: (w) => phone.hide(w),
  mood: (m) => phone.mood(m),
  site: (fen) => phone.site(fen || ''),
});
