// Puts the pages together: node build.mjs  ->  dist/widget (Windows) and dist/site (GitHub Pages)
import fs from 'node:fs';
import { createHash } from 'node:crypto';
const cp = (a, b) => fs.cpSync(a, b, { recursive: true });
fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist', { recursive: true });
cp('widget', 'dist/widget'); cp('core', 'dist/widget/core');
for (const f of ['android.html', 'android.js']) fs.rmSync(`dist/widget/${f}`);
cp('site', 'dist/site'); cp('core', 'dist/site/core');
fs.copyFileSync('widget/reader-worker.js', 'dist/site/reader-worker.js');
const list = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(`${d}/${e.name}`) : [`${d}/${e.name}`]));
const files = list('dist/site').filter((f) => !/sw\.js$|LICENSE|example\.png$/.test(f));
const h = createHash('sha256');
for (const f of files) h.update(f).update(fs.readFileSync(f));
const sw = 'dist/site/sw.js';
fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace('__VERSION__', h.digest('hex').slice(0, 10)).replace('__FILES__', JSON.stringify(['./', ...files.map((f) => f.slice(10)).filter((f) => f !== 'index.html')])));
fs.writeFileSync('dist/site/.nojekyll', '');
console.log('site', (list('dist/site').reduce((s, f) => s + fs.statSync(f).size, 0) / 1e6).toFixed(1), 'MB; widget pages', (list('dist/widget').reduce((s, f) => s + fs.statSync(f).size, 0) / 1e6).toFixed(1), 'MB');
