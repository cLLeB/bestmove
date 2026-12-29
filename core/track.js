// Follows a game from one screen reading to the next. Knowing the move that was
// played tells us whose turn it is, and keeps castling and en passant right.
import { Chess } from './vendor/chess.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

function withTurn(fen, side) {
  const p = fen.split(' ');
  if (p[1] === side) return fen;
  p[1] = side; p[3] = '-';
  return p.join(' ');
}

function open(fen) {
  try { return new Chess(fen, { skipValidation: true }); } catch { return null; }
}

const spread = (place) => place.replace(/\//g, '').replace(/\d/g, (n) => ' '.repeat(+n));

// The squares that differ. Whoever moves leaves a square that then stands empty
// or holds an enemy piece, so every move played starts on one of these.
function differing(a, b) {
  const x = spread(a), y = spread(b), out = [];
  for (let i = 0; i < 64; i++) if (x[i] !== y[i]) out.push('abcdefgh'[i & 7] + (8 - (i >> 3)));
  return out;
}

function step(fen, place, depth) {
  const off = differing(fen.split(' ')[0], place);
  if (off.length < 2 || off.length > 4 * depth) return null; // a move changes two squares, castling four
  const g = open(fen);
  if (!g) return null;
  let list;
  try { list = off.flatMap((square) => g.moves({ verbose: true, square })); } catch { return null; }
  for (const m of list) if (m.after.split(' ')[0] === place) return { fen: m.after, moves: [m.san] };
  if (depth < 2) return null;
  for (const m of list) {
    const r = step(m.after, place, 1);
    if (r) return { fen: r.fen, moves: [m.san, ...r.moves] };
  }
  return null;
}

// Returns { fen, moves } when `place` follows from `fen` by one or two moves.
export function follow(fen, place) {
  if (!fen) return null;
  const side = fen.split(' ')[1], other = side === 'w' ? 'b' : 'w';
  return step(fen, place, 1) || step(withTurn(fen, other), place, 1)
    || step(fen, place, 2) || step(withTurn(fen, other), place, 2);
}

export const isStart = (place) => place === START;

// Two small pictures of the board (64 x 64 RGB). True if some square changed.
// `skip`: squares (row * 8 + column on screen) that do not count.
export function changed(a, b, limit = 9, skip = null) {
  if (!a || !b || a.length !== b.length) return true;
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    if (skip?.has(r * 8 + c)) continue;
    let sum = 0;
    for (let y = 0; y < 8; y++) {
      let i = ((r * 8 + y) * 64 + c * 8) * 3;
      for (let x = 0; x < 24; x++, i++) sum += Math.abs(a[i] - b[i]);
    }
    if (sum / 192 > limit) return true;
  }
  return false;
}

// The same small picture, cut from a full screenshot.
export function thumbnail(img, box) {
  const out = new Uint8Array(64 * 64 * 3), s = box.size / 64;
  for (let j = 0, k = 0; j < 64; j++) for (let i = 0; i < 64; i++, k += 3) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = Math.max(0, Math.floor(box.y + j * s)); y < Math.min(img.height, box.y + (j + 1) * s); y++) {
      for (let x = Math.max(0, Math.floor(box.x + i * s)); x < Math.min(img.width, box.x + (i + 1) * s); x++) {
        const p = (y * img.width + x) * 4;
        r += img.data[p]; g += img.data[p + 1]; b += img.data[p + 2]; n++;
      }
    }
    if (n) { out[k] = r / n; out[k + 1] = g / n; out[k + 2] = b / n; }
  }
  return out;
}

// Squares our own arrow is drawn on.
export function underArrow(from, to, whiteBottom) {
  const at = (n) => { const f = n.charCodeAt(0) - 97, r = +n[1] - 1; return whiteBottom ? [f, 7 - r] : [7 - f, r]; };
  const [ax, ay] = at(from), [bx, by] = at(to), L = (bx - ax) ** 2 + (by - ay) ** 2, out = new Set();
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const t = Math.max(0, Math.min(1, ((c - ax) * (bx - ax) + (r - ay) * (by - ay)) / L));
    if (Math.hypot(c - ax - t * (bx - ax), r - ay - t * (by - ay)) < 0.85) out.add(r * 8 + c);
  }
  return out;
}
