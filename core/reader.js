// Screenshot in, chess position out.
import { findBoards, sameBoard } from './finder.js';
import { run, crop32, normalise } from './net.js';
import { thumbnail } from './track.js';
import { Chess, validateFen } from './vendor/chess.js';

export const PIECES = ['', 'P', 'N', 'B', 'R', 'Q', 'K', 'p', 'n', 'b', 'r', 'q', 'k'];

// How often each piece stands on each rank, seen from its own side (natural
// log, counted over 22,000 real positions). Used to tell which way up the
// board is when it carries no coordinates.
const RANKS = {
  P: [-10.92, -0.5, -1.64, -1.91, -3.2, -5.08, -6.46, -10.92],
  N: [-0.96, -2.45, -0.99, -2.81, -2.72, -4.1, -4.6, -5.54],
  B: [-0.74, -1.63, -2.01, -2.3, -2.83, -3.86, -4.57, -5.34],
  R: [-0.1, -3.82, -4.08, -4.49, -4.5, -4.48, -4.12, -4.82],
  Q: [-0.6, -2.0, -2.03, -2.66, -3.09, -3.61, -3.56, -4.2],
  K: [-0.18, -2.36, -3.29, -4.05, -4.69, -5.14, -5.88, -6.8],
};

function orientationFromPieces(grid) {
  let llr = 0;
  grid.forEach((c, i) => {
    if (!c) return;
    const row = i >> 3, white = c < 7, table = RANKS[PIECES[white ? c : c - 6]];
    const ifUp = white ? 8 - row : row + 1; // own-side rank if White is at the bottom
    llr += table[ifUp - 1] - table[8 - ifUp];
  });
  return llr;
}

// A board under a pop-up or a "game over" veil is darkened. White pieces are
// always on it, so its brightest spots tell by how much.
function veil(img, box) {
  const seen = new Uint32Array(256), n = 64, step = box.size / n;
  let count = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const x = Math.round(box.x + (c + 0.5) * step), y = Math.round(box.y + (r + 0.5) * step);
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
    const i = (y * img.width + x) * 4;
    seen[Math.max(img.data[i], img.data[i + 1], img.data[i + 2])]++; count++;
  }
  let v = 255;
  for (let left = count * 0.006; v > 0 && (left -= seen[v]) > 0;) v--;
  return v < 200 ? Math.min(4, 245 / Math.max(v, 1)) : 1;
}

function lit(crop, gain) {
  if (gain !== 1) for (let i = 0; i < crop.length; i++) crop[i] = Math.min(1, crop[i] * gain);
  return crop;
}

function orientationFromLabels(img, box, net, gain) {
  const s = box.size / 8, w = s * 0.4, r = box.x + box.size, b = box.y + box.size;
  let llr = 0;
  for (let q = 0; q < 8; q++) {
    const spots = [
      [box.x, box.y + q * s, 'rank'], [r - w, box.y + q * s, 'rank'],
      [box.x + q * s, b - w, 'file'], [box.x + (q + 1) * s - w, b - w, 'file'],
    ];
    for (const [x, y, kind] of spots) {
      const p = run(net, normalise(lit(crop32(img, x, y, w), gain)));
      const up = kind === 'rank' ? 8 - q : 9 + q, down = kind === 'rank' ? q + 1 : 16 - q;
      // One odd corner must not decide alone, so each vote is capped.
      llr += Math.max(-3, Math.min(3, Math.max(p[up], -8) - Math.max(p[down], -8)));
    }
  }
  return llr;
}

// Forces the reading to be a possible position: one king each, no pawns on the
// first or last rank. Takes the next most likely piece where it is not.
function makeLegal(probs) {
  const allow = probs.map((_, i) => PIECES.map((_, c) => !((c === 1 || c === 7) && (i < 8 || i > 55))));
  const pick = (i) => {
    let best = -1;
    for (let c = 0; c < 13; c++) if (allow[i][c] && (best < 0 || probs[i][c] > probs[i][best])) best = c;
    return best;
  };
  const grid = probs.map((_, i) => pick(i));
  for (const king of [6, 12]) {
    let best = -1;
    // The square where "king" costs least compared with the best other reading.
    const gain = (i) => probs[i][king] - Math.max(...probs[i].map((v, c) => (c === king ? -99 : v)));
    for (let i = 0; i < 64; i++) if (!(king === 12 && grid[i] === 6) && (best < 0 || gain(i) > gain(best))) best = i;
    for (let i = 0; i < 64; i++) if (i !== best) { allow[i][king] = false; if (grid[i] === king) grid[i] = pick(i); }
    grid[best] = king;
  }
  return grid;
}

export function placement(grid, whiteBottom) {
  const g = whiteBottom ? grid : [...grid].reverse();
  const rows = [];
  for (let r = 0; r < 8; r++) {
    let row = '', gap = 0;
    for (let c = 0; c < 8; c++) {
      const p = PIECES[g[r * 8 + c]];
      if (!p) { gap++; continue; }
      if (gap) { row += gap; gap = 0; }
      row += p;
    }
    rows.push(row + (gap || ''));
  }
  return rows.join('/');
}

export function gridFrom(fen, whiteBottom = true) {
  const grid = [];
  for (const ch of fen.split(' ')[0].replace(/\//g, '')) {
    if (ch >= '1' && ch <= '8') for (let i = 0; i < +ch; i++) grid.push(0);
    else grid.push(PIECES.indexOf(ch));
  }
  return whiteBottom ? grid : grid.reverse();
}

function castling(p) {
  const rows = p.split('/').map((r) => r.replace(/\d/g, (d) => ' '.repeat(+d)));
  const w = rows[7], b = rows[0];
  const c = (w[4] === 'K' ? (w[7] === 'R' ? 'K' : '') + (w[0] === 'R' ? 'Q' : '') : '')
          + (b[4] === 'k' ? (b[7] === 'r' ? 'k' : '') + (b[0] === 'r' ? 'q' : '') : '');
  return c || '-';
}

function inCheck(place, side) {
  try { return new Chess(`${place} ${side} - - 0 1`, { skipValidation: true }).inCheck(); } catch { return false; }
}

// Chess pages colour the two squares of the last move. The piece standing on
// one of them has just moved, so it is the other side's turn.
// Returns 'w' or 'b' for the side that moved, or null if nothing is certain.
export function lastMover(img, box, grid, whiteBottom) {
  const s = box.size / 8, mid = (l) => l.sort((a, b) => a - b)[l.length >> 1];
  const colour = [];
  for (let q = 0; q < 64; q++) {
    const px = [[], [], []];
    for (const u of [0.07, 0.13, 0.87, 0.93]) for (const v of [0.07, 0.13, 0.87, 0.93]) {
      const x = Math.round(box.x + ((q & 7) + u) * s), y = Math.round(box.y + ((q >> 3) + v) * s);
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
      const i = (y * img.width + x) * 4;
      for (let c = 0; c < 3; c++) px[c].push(img.data[i + c]);
    }
    colour.push(px.map((l) => (l.length ? mid(l) : 0)));
  }
  const shade = (q) => ((q >> 3) + q) & 1, all = [...Array(64).keys()];
  const base = [0, 1].map((k) => [0, 1, 2].map((c) => mid(all.filter((q) => shade(q) === k).map((q) => colour[q][c]))));
  const off = all.map((q) => Math.max(...colour[q].map((v, c) => Math.abs(v - base[shade(q)][c]))));
  const limit = Math.max(12, 5 * mid([...off])); // above the grain of wooden or marble boards
  const lit = all.filter((q) => off[q] > limit);
  if (lit.length < 2 || lit.length > 5) return null;
  const movers = new Set();
  for (const from of lit) for (const to of lit) {
    if (grid[from] || !grid[to]) continue;
    const white = grid[to] < 7, piece = PIECES[white ? grid[to] : grid[to] - 6];
    const up = (from >> 3) - (to >> 3), x = Math.abs((from & 7) - (to & 7)), y = Math.abs(up);
    const ahead = white === whiteBottom ? up : -up, end = (white === whiteBottom ? to >> 3 : 7 - (to >> 3)) === 0;
    const pawn = (ahead === 1 && x < 2) || (ahead === 2 && !x && (from >> 3 === 6 || from >> 3 === 1));
    if (piece === 'P' ? pawn
      : (piece === 'N' ? x * y === 2 : piece === 'K' ? Math.max(x, y) === 1 || (y === 0 && x === 2) : (piece !== 'B' && (!x || !y)) || (piece !== 'R' && x === y))
        || (end && ahead === 1 && x < 2 && piece !== 'K')) movers.add(white ? 'w' : 'b');
  }
  return movers.size === 1 ? [...movers][0] : null;
}

// More pieces than a game can have means the reading is wrong. Engines refuse
// such a position, some by ending on the spot.
export function tooMany(place) {
  for (const [side, all, pawn] of [['White', /[PNBRQK]/g, /P/g], ['Black', /[pnbrqk]/g, /p/g]]) {
    const n = (place.match(all) || []).length, p = (place.match(pawn) || []).length;
    if (p > 8) return `${side} has ${p} pawns`;
    if (n > 16) return `${side} has ${n} pieces`;
  }
  return null;
}

// Does this reading deserve a second look? Unsure squares, an impossible
// position, or pieces that are nearly always a mistake: a third rook, bishop or
// knight, or more new pieces than there are pawns gone.
export function strange(r) {
  if (r.problem || r.doubtful.length) return true;
  const n = Array(13).fill(0);
  for (const c of r.grid) n[c]++;
  return [0, 6].some((k) => {
    const more = [2, 3, 4].map((c) => Math.max(0, n[c + k] - 2)), queens = Math.max(0, n[5 + k] - 1);
    return more.some(Boolean) || queens > 8 - n[1 + k];
  });
}

// Turns squares into a full position. `turn` is 'w', 'b' or null (= the player
// at the bottom of the screen, whose move we are normally asked about).
export function toFen(grid, whiteBottom, turn = null) {
  const place = placement(grid, whiteBottom);
  let side = turn || (whiteBottom ? 'w' : 'b'), forced = false;
  const other = side === 'w' ? 'b' : 'w';
  // If the other king is already in check, it must be the other side's move.
  if (inCheck(place, other) && !inCheck(place, side)) { side = other; forced = true; }
  const fen = `${place} ${side} ${castling(place)} - 0 1`;
  const v = validateFen(fen);
  let problem = v.ok ? tooMany(place) : v.error;
  if (!problem && inCheck(place, 'w') && inCheck(place, 'b')) problem = 'Both kings are in check';
  return { fen, turn: side, forced, problem };
}

// The same, told by the empty corners of the light squares: right even when a
// bright window covers part of the board.
function veilFromSquares(img, box) {
  const s = box.size / 8, seen = [[], []];
  for (let q = 0; q < 64; q++) {
    const x = Math.round(box.x + ((q & 7) + 0.1) * s), y = Math.round(box.y + ((q >> 3) + 0.1) * s);
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
    const i = (y * img.width + x) * 4;
    seen[((q >> 3) + q) & 1].push(Math.max(img.data[i], img.data[i + 1], img.data[i + 2]));
  }
  const v = Math.max(...seen.map((l) => l.sort((m, n) => m - n)[l.length >> 1] || 0));
  return v < 170 ? Math.min(4, 235 / Math.max(v, 1)) : 1;
}

function squares(img, box, net, gain) {
  const s = box.size / 8, probs = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    probs.push(run(net, lit(crop32(img, box.x + c * s, box.y + r * s, s), gain)));
  }
  const raw = probs.map((p) => p.indexOf(Math.max(...p)));
  const grid = makeLegal(probs);
  const sure = grid.map((c, i) => Math.exp(probs[i][c]));
  return { gain, grid, sure, changed: grid.filter((c, i) => c !== raw[i]).length, trust: sure.reduce((m, p) => m + p, 0) };
}

export function readBoard(img, box, nets, { turn = null, whiteBottom = null } = {}) {
  let seen = squares(img, box, nets.pieces, veil(img, box));
  if (seen.changed || seen.sure.filter((p) => p < 0.6).length > 1 || tooMany(placement(seen.grid, true))) {
    const gain = veilFromSquares(img, box);
    if (gain !== 1 && Math.abs(gain - seen.gain) > 0.1) {
      const again = squares(img, box, nets.pieces, gain);
      if (again.trust > seen.trust) seen = again;
    }
  }
  const { gain, grid, sure, changed } = seen;
  let up = whiteBottom, tilt = Infinity;
  if (up === null) {
    tilt = orientationFromLabels(img, box, nets.labels, gain) + 0.6 * orientationFromPieces(grid);
    up = tilt >= 0;
  }
  const doubtful = sure.map((p, i) => (p < 0.6 ? i : -1)).filter((i) => i >= 0);
  const moved = lastMover(img, box, grid, up);
  return {
    moved, box, grid, whiteBottom: up, tilt, sure, doubtful, changed,
    // A pattern that is not a chess board gives unsure or impossible squares.
    believable: doubtful.length <= 8 && changed <= 4 && grid.filter(Boolean).length <= 40,
    ...toFen(grid, up, turn || (moved && (moved === 'w' ? 'b' : 'w'))),
  };
}

// A board that runs off the picture has squares nobody can see: do not guess them.
const whole = (b, img) => { const t = b.size / 8 * 0.2; return b.x > -t && b.y > -t && b.x + b.size < img.width + t && b.y + b.size < img.height + t; };

// Reads the most prominent real board in the picture, or null.
// `near`: a board seen before; if it is still there it is used without a search.
// `only`: the picture is just that part of the screen, so do not search it.
export function readImage(img, nets, { near = null, only = false, ...opts } = {}) {
  const known = near && sameBoard(img, near);
  if (known) {
    // The board itself did not move, so neither did its orientation.
    const r = readBoard(img, known, nets, { whiteBottom: near.whiteBottom ?? null, ...opts });
    if (r.believable) return { ...r, thumb: thumbnail(img, r.box) };
  }
  if (only) return null;
  for (const box of findBoards(img)) {
    if (!whole(box, img)) continue;
    const r = readBoard(img, box, nets, opts);
    if (r.believable) return { ...r, thumb: thumbnail(img, r.box) };
  }
  return null;
}
