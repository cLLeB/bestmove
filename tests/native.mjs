// Runs the Windows engines from Node, for tests.
import { spawn } from 'node:child_process';
import { Engine } from '../core/uci.js';
export function program(path, args = []) {
  const p = spawn(path, args, { stdio: ['pipe', 'pipe', 'ignore'] });
  p.stdin.on('error', () => {});
  let cb = () => {}, rest = '';
  p.stdout.on('data', (d) => { rest += d; const l = rest.split('\n'); rest = l.pop(); l.forEach((x) => cb(x)); });
  let asked = false;
  p.on('exit', () => { if (!asked) cb('gone'); });
  return { kill: () => p.kill(), send: (l) => { if (p.stdin.writable) p.stdin.write(l + '\n', () => {}); }, listen: (f) => { cb = f; }, close: () => { asked = true; p.kill(); } };
}
const dl = new URL('../engines/dl/', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
export const stockfish = (o = {}) => new Engine('Stockfish 19', program(`${dl}x/stockfish/stockfish-windows-x86-64-universal.exe`)).start({ Threads: 1, Hash: 64, ...o });
export const reckless = (o = {}) => new Engine('Reckless 0.9', program(`${dl}reckless-avx2.exe`), { searchmoves: false }).start({ Threads: 1, Hash: 64, ...o });
export const engineFile = (n) => (n === 'stockfish' ? `${dl}x/stockfish/stockfish-windows-x86-64-universal.exe` : `${dl}reckless-avx2.exe`);
