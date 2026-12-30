import { loadWeights } from './core/net.js';
import { readImage } from './core/reader.js';
const nets = fetch(new URL('./core/reader.weights.bin', import.meta.url)).then((r) => r.arrayBuffer()).then(loadWeights);
onmessage = async ({ data: { id, buffer, img, near } }) => {
  try {
    const n = await nets;
    let x = 0, y = 0;
    if (!img) { // width, height, and where on the screen this cut-out starts
      const v = new DataView(buffer);
      [x, y] = [v.getUint32(8, true), v.getUint32(12, true)];
      img = { width: v.getUint32(0, true), height: v.getUint32(4, true), data: new Uint8ClampedArray(buffer, 16) };
    }
    const reading = readImage(img, n, { near: near && { ...near, x: near.x - x, y: near.y - y }, only: !!near });
    if (reading) reading.box = { ...reading.box, x: reading.box.x + x, y: reading.box.y + y };
    postMessage({ id, reading });
  } catch (e) { postMessage({ id, error: String(e?.message || e) }); }
};
