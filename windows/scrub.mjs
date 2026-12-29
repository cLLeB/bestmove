// Compiled programs remember the folder they were built in. Replaces the user
// name in those paths with a neutral word of the same length.
//   node scrub.mjs <program...>
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const user = os.userInfo().username, to = 'x'.repeat(user.length);
const files = process.argv.slice(2).length ? process.argv.slice(2) : [path.join(import.meta.dirname, 'target/release/bestmove.exe')];
for (const f of files) {
  const b = fs.readFileSync(f);
  let n = 0;
  for (const enc of ['latin1', 'utf16le']) for (const sep of ['\\', '/', '\\\\']) {
    const a = Buffer.from(`Users${sep}${user}`, enc), c = Buffer.from(`Users${sep}${to}`, enc);
    for (let i = b.indexOf(a); i >= 0; i = b.indexOf(a, i)) { c.copy(b, i); n++; }
  }
  if (n) fs.writeFileSync(f, b);
  console.log(`${path.basename(f)}: ${n} paths cleaned`);
}
