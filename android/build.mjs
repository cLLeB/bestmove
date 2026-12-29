// Builds the APK with the Android command line tools only (no Gradle).
//   node android/build.mjs [--test | --x86]   (--test can be inspected, --x86 also adds emulator engines)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), root = path.dirname(here);
const sdk = process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA || '', 'Android/Sdk');
const tools = path.join(sdk, 'build-tools/34.0.0'), jar = path.join(sdk, 'platforms/android-34/android.jar');
const exe = process.platform === 'win32' ? '.exe' : '';
const out = path.join(here, 'build');
const x86 = process.argv.includes('--x86'), test = x86 || process.argv.includes('--test');
const sh = (f, a) => execFileSync(f, a, { stdio: ['ignore', 'inherit', 'inherit'] });
const java = (j, main, a) => sh('java', ['-cp', path.join(tools, 'lib', j), main, ...a]);
fs.rmSync(out, { recursive: true, force: true });
for (const d of ['gen', 'classes', 'dex', 'root/assets/web']) fs.mkdirSync(path.join(out, d), { recursive: true });

// the shared code
const web = path.join(out, 'root/assets/web');
for (const f of ['android.html', 'android.js', 'brain.js']) fs.copyFileSync(path.join(root, 'widget', f), path.join(web, f));
fs.cpSync(path.join(root, 'core'), path.join(web, 'core'), { recursive: true });

// the engines, as "native libraries" so that Android lets the app run them
const put = (abi, list) => {
  const d = path.join(out, 'root/lib', abi);
  fs.mkdirSync(d, { recursive: true });
  for (const [n, f] of list) fs.copyFileSync(path.join(root, 'engines', f), path.join(d, `lib${n}.so`));
};
put('arm64-v8a', [['stockfish', 'android/stockfish'], ['reckless', 'android/reckless']]);
if (x86) put('x86_64', [['stockfish', 'x86/stockfish'], ['reckless', 'x86/reckless']]);

const base = path.join(out, 'base.apk'), res = path.join(out, 'res.zip');
sh(path.join(tools, 'aapt2' + exe), ['compile', '--dir', path.join(here, 'res'), '-o', res]);
sh(path.join(tools, 'aapt2' + exe), ['link', '-o', base, '-I', jar, '--manifest', path.join(here, 'AndroidManifest.xml'), '--java', path.join(out, 'gen'), '--auto-add-overlay', ...(test ? ['--debug-mode'] : []), res]);
const find = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? find(path.join(d, e.name)) : e.name.endsWith('.java') ? [path.join(d, e.name)] : []));
sh('javac', ['-nowarn', '-Xlint:-options', '-Xlint:-deprecation', '-source', '8', '-target', '8', '-encoding', 'UTF-8', '-bootclasspath', [jar, path.join(tools, 'core-lambda-stubs.jar')].join(path.delimiter), '-d', path.join(out, 'classes'), ...find(path.join(here, 'src')), ...find(path.join(out, 'gen'))]);
const classes = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? classes(path.join(d, e.name)) : [path.join(d, e.name)]));
java('d8.jar', 'com.android.tools.r8.D8', ['--release', '--min-api', '30', '--lib', jar, '--output', path.join(out, 'root'), ...classes(path.join(out, 'classes'))]);
sh('jar', [test ? 'uf0' : 'uf', base, '-C', path.join(out, 'root'), '.']);
const aligned = path.join(out, 'aligned.apk'), final = path.join(out, test ? 'bestmove-test.apk' : 'Bestmove.apk');
sh(path.join(tools, 'zipalign' + exe), ['-f', '-p', '4', base, aligned]);

// The signing key stays on this computer. Losing it means updates cannot be installed over the old app.
const keyDir = path.join(here, 'signing'), ks = path.join(keyDir, 'release.jks'), pw = path.join(keyDir, 'password.txt');
if (!fs.existsSync(ks)) {
  fs.mkdirSync(keyDir, { recursive: true });
  fs.writeFileSync(pw, [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join(''));
  sh('keytool', ['-genkeypair', '-keystore', ks, '-storepass:file', pw, '-keypass:file', pw, '-alias', 'bestmove', '-keyalg', 'RSA', '-keysize', '3072', '-validity', '10950', '-dname', 'CN=Bestmove']);
}
java('apksigner.jar', 'com.android.apksigner.ApkSignerTool', ['sign', '--ks', ks, '--ks-pass', `file:${pw}`, '--out', final, aligned]);
console.log(final, (fs.statSync(final).size / 1e6).toFixed(1), 'MB');
