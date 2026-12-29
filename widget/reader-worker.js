import { loadWeights } from './core/net.js';
import { readImage } from './core/reader.js';
const nets = fetch(new URL('./core/reader.weights.bin', import.meta.url)).then((r) => r.arrayBuffer()).then(loadWeights);
onmessage = async ({ data: { id, buffer, img, near } }) => {
  try {
    const n = await nets;
    if (!img) {
      const v = new DataView(buffer);
      img = { width: v.getUint32(0, true), height: v.getUint32(4, true), data: new Uint8ClampedArray(buffer, 8) };
    }
    postMessage({ id, reading: readImage(img, n, { near }) });
  } catch (e) { postMessage({ id, error: String(e?.message || e) }); }
};
