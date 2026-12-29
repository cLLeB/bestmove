// widget/brain.js expects ./core beside it, as in the built pages: load the built copy's twin.
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const root = path.resolve(import.meta.dirname, '..'), out = path.join(root, 'dist', 'test-brain.mjs');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, fs.readFileSync(path.join(root, 'widget/brain.js'), 'utf8').replaceAll("'./core/", "'../core/"));
export const { Brain } = await import(pathToFileURL(out));
