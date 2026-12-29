// End to end: picture in, position out. node tests/reader.mjs <weights> <dir> [dir...]
import fs from 'node:fs';
import { loadWeights } from '../core/net.js';
import { readImage, gridFrom, placement } from '../core/reader.js';
const w = fs.readFileSync(process.argv[2]);
const nets = loadWeights(w.buffer.slice(w.byteOffset, w.byteOffset + w.byteLength));
for (const dir of process.argv.slice(3)) {
  let exact = 0, up = 0, squares = 0, total = 0, none = 0; const bad = [], ms = [], sets = {};
  const meta = JSON.parse(fs.readFileSync(`${dir}/meta.json`));
  for (const m of meta) {
    const img = { width: m.w, height: m.h, data: new Uint8ClampedArray(fs.readFileSync(`${dir}/${m.file}`)) };
    const t = performance.now(), r = readImage(img, nets); ms.push(performance.now() - t);
    const want = gridFrom(m.fen, m.white_bottom); total += 64;
    const s = (sets[m.set] ??= [0, 0]); s[1]++;
    if (!r) { none++; bad.push(`${m.file} ${m.set}: no board`); continue; }
    const wrong = want.filter((v, i) => v !== r.grid[i]).length;
    squares += 64 - wrong;
    if (r.whiteBottom === m.white_bottom) up++;
    if (!wrong && r.whiteBottom === m.white_bottom) { exact++; s[0]++; } else bad.push(`${m.file} ${m.set}: ${wrong} wrong squares, ${r.whiteBottom === m.white_bottom ? '' : 'upside down, '}doubtful ${r.doubtful.length}${wrong && wrong < 4 ? ' ' + want.map((v, i) => (v !== r.grid[i] ? `${' PNBRQKpnbrqk'[v]}->${' PNBRQKpnbrqk'[r.grid[i]]}` : '')).filter(Boolean).join(' ') : ''}`);
  }
  ms.sort((a, b) => a - b);
  console.log(`${dir.split('/').pop()}: whole board right ${exact}/${meta.length}, squares ${(100 * squares / total).toFixed(2)}%, right way up ${up}/${meta.length}, missed ${none}, median ${ms[ms.length >> 1].toFixed(0)} ms`);
  console.log('  by set:', Object.entries(sets).map(([k, v]) => `${k} ${v[0]}/${v[1]}`).join(', '));
  console.log('  ' + bad.slice(0, 14).join('\n  '));
}
