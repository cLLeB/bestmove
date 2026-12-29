import assert from 'node:assert'; import fs from 'node:fs';
import { loadWeights, run } from '../core/net.js';
const w = fs.readFileSync(process.argv[2]), nets = loadWeights(w.buffer.slice(w.byteOffset, w.byteOffset + w.byteLength));
let worst = 0; const t = [0, 0];
for (let k = 0; k < 200; k++) for (const n of [nets.pieces, nets.labels]) {
  const x = Float32Array.from({ length: 3072 }, () => Math.random());
  let s = performance.now(); const a = run(n, x); t[0] += performance.now() - s;
  s = performance.now(); const b = run(n, x, true); t[1] += performance.now() - s;
  a.forEach((v, i) => { worst = Math.max(worst, Math.abs(v - b[i])); });
}
assert.ok(worst < 1e-3, `differs by ${worst}`);
console.log(`ok, same answers (largest difference ${worst.toExponential(1)}), fast ${(t[0] / 400).toFixed(2)} ms, plain ${(t[1] / 400).toFixed(2)} ms per square`);
