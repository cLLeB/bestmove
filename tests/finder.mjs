// Finder accuracy on generated pages: node tests/finder.mjs <pages dir>
import fs from 'node:fs';
import { findBoards } from '../core/finder.js';
const dir = process.argv[2];
const meta = JSON.parse(fs.readFileSync(`${dir}/meta.json`));
let ok = 0, off = 0; const times = [], bad = [], errs = [];
for (const m of meta) {
  const img = { width: m.w, height: m.h, data: new Uint8ClampedArray(fs.readFileSync(`${dir}/${m.file}`)) };
  const t = performance.now(); const b = findBoards(img)[0]; times.push(performance.now() - t);
  const s = m.size / 8;
  const e = b ? Math.max(Math.abs(b.x - m.x), Math.abs(b.y - m.y), Math.abs(b.x + b.size - m.x - m.size), Math.abs(b.y + b.size - m.y - m.size)) / s : 9;
  if (e < 0.08) ok++; else { if (e < 0.5) off++; bad.push(`${m.file} ${m.w}x${m.h} set=${m.set} sq=${s.toFixed(1)} err=${e.toFixed(2)} n=${b ? b.score.toFixed(2) : '-'}`); }
  if (e < 9) errs.push(e);
}
times.sort((a, b) => a - b);
console.log(`found ${ok}/${meta.length} (slightly off: ${off}), median ${times[times.length >> 1].toFixed(0)} ms, slowest ${times.at(-1).toFixed(0)} ms`);
console.log(bad.slice(0, 15).join('\n'));
