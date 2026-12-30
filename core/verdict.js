// Turns several engines into one answer.
//
// 1. Every engine searches the position on its own, at the same time.
// 2. If they pick the same move, that is the answer.
// 3. If not, each engine is asked to judge BOTH moves. Scores are converted to
//    winning chances (engines use different scales) and averaged. The first
//    engine is the stronger one: its move is only replaced when, looking again,
//    it finds the other move about as good itself and the average is better.
//    So the second engine can add ideas but cannot talk it into a mistake.
import { Chess } from './vendor/chess.js';

export const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

// Winning chances of the side to move, 0..1.
export function chance(line) {
  if (line.mate !== undefined) return line.mate > 0 ? 1 - line.mate * 1e-4 : -line.mate * 1e-4;
  return 1 / (1 + Math.exp(-0.00368208 * line.cp));
}

function after(fen, uci) {
  const g = new Chess(fen, { skipValidation: true });
  g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  return g;
}

async function judge(engine, fen, moves, movetime, signal) {
  if (engine.canRestrict) {
    const r = await engine.search({ fen, movetime, multipv: moves.length, moves });
    const out = {};
    for (const l of r.lines) out[l.move] = chance(l);
    return out;
  }
  const out = {};
  for (const m of moves) {
    if (signal?.off) break;
    const g = after(fen, m);
    if (g.isCheckmate()) out[m] = 1;
    else if (g.isDraw() || g.isStalemate()) out[m] = 0.5;
    else {
      const r = await engine.search({ fen: g.fen(), movetime: movetime / moves.length, multipv: 1 });
      if (r.lines[0]) out[m] = 1 - chance(r.lines[0]);
    }
  }
  return out;
}

export const WEIGHTS = [0.65, 0.35];
export const MARGIN = 0.005; // half a percent of winning chances
export const TRUST = 0.003;
export const SWITCH = 0.02; // an answer given before is only changed for this much

// How another move compares with the chosen one, in words.
const compare = (gap) => (gap < 0.02 ? 'as good' : gap < 0.06 ? 'slightly worse' : 'worse');

// `keep`: the move given for this position before. Moves that are equally good
// would otherwise take turns at being "the best".
// `signal`: once its `off` is true the answer is no longer wanted: returns null.
export async function decide(engines, fen, { movetime = 1000, lines = 3, onInfo = null, keep = null, signal = null } = {}) {
  const g = new Chess(fen, { skipValidation: true });
  const legal = g.moves({ verbose: true });
  if (!legal.length) return { over: g.inCheck() ? 'checkmate' : 'stalemate' };

  const first = Math.round(movetime * (engines.length > 1 ? 0.6 : 1));
  const results = await Promise.all(engines.map((e, i) => e.search({
    fen, movetime: first, multipv: i === 0 ? Math.min(lines, legal.length) : 1, onInfo: i === 0 ? onInfo : null,
  }).catch((err) => { if (i === 0) throw err; return null; })));

  if (signal?.off) return null;
  const main = results[0];
  const votes = results.map((r, i) => (r ? { engine: engines[i].name, move: r.best, depth: r.depth } : null)).filter(Boolean);
  let move = main.best, agreed = true, second = null;
  const rival = votes.find((v) => v.move && v.move !== main.best);
  // A forced mate found by the main engine needs no second opinion.
  const settled = main.lines[0]?.mate > 0;
  if (rival && !settled) {
    agreed = false;
    const pair = [main.best, rival.move];
    const views = await Promise.all(engines.map((e, i) => (results[i]
      ? judge(e, fen, pair, movetime - first, signal).catch(() => null) : null)));
    let a = 0, b = 0, n = 0;
    views.forEach((v, i) => {
      if (!v || v[pair[0]] === undefined || v[pair[1]] === undefined) return;
      const w = WEIGHTS[i] ?? 0.2;
      a += w * v[pair[0]]; b += w * v[pair[1]]; n += w;
    });
    if (n > 0) {
      a /= n; b /= n;
      const again = views[0] || {};
      if (b > a + MARGIN && again[pair[1]] >= again[pair[0]] - TRUST) move = pair[1];
      second = { move: move === pair[0] ? pair[1] : pair[0], gap: Math.abs(a - b), close: Math.abs(a - b) < 0.02 };
    }
  }
  if (keep && keep !== move && !settled && legal.some((m) => m.from + m.to + (m.promotion || '') === keep)) {
    const pair = [keep, move];
    const views = await Promise.all(engines.map((e, i) => (results[i] ? judge(e, fen, pair, movetime * 0.4, signal).catch(() => null) : null)));
    let gain = 0, n = 0;
    views.forEach((v, i) => {
      if (!v || v[keep] === undefined || v[move] === undefined) return;
      const w = WEIGHTS[i] ?? 0.2;
      gain += w * (v[move] - v[keep]); n += w;
    });
    if (n > 0 && gain / n < SWITCH) move = keep;
  }
  if (signal?.off) return null;
  // Engines treat all winning moves alike and may delay an obvious promotion.
  // Prefer the plain move when the main engine finds it about as good, or when
  // it confirms that a clear win is kept.
  let plain = null;
  const top = main.lines.find((l) => l.move === move) || main.lines[0];
  const queens = legal.filter((m) => m.promotion === 'q').map((m) => m.from + m.to + 'q');
  if (queens.length && engines[0].canRestrict && !queens.includes(move) && top && chance(top) > 0.7 && !(top.mate > 0 && top.mate <= 3)) {
    const r = await engines[0].search({ fen, movetime: 250, multipv: queens.length, moves: queens }).catch(() => null);
    const q = r?.lines[0];
    if (q && (chance(q) > Math.max(0.7, chance(top) - 0.03) || chance(q) > Math.max(0.88, chance(top) - 0.08))) { move = q.move; plain = q; }
  }
  const known = plain || main.lines.find((l) => l.move === move) || results.flatMap((r) => r?.lines || []).find((l) => l.move === move) || main.lines[0];
  const others = main.lines.filter((l, i, all) => l.move !== move && all.findIndex((o) => o.move === l.move) === i).map((l) => ({ ...describe(fen, l.move), score: scoreOf(l), chance: chance(l), rank: compare(chance(known) - chance(l)) }));
  return {
    fen, uci: move, ...describe(fen, move), score: scoreOf(known), chance: chance(known), depth: main.depth,
    line: sanLine(fen, known.pv, 8), why: reason(fen, known), verdict: words(known),
    agreed, votes, second, others, engines: votes.map((v) => v.engine),
  };
}

export function scoreOf(l) {
  if (l.mate !== undefined) return l.mate > 0 ? `M${l.mate}` : `-M${-l.mate}`;
  const v = l.cp / 100;
  return (v > 0 ? '+' : '') + v.toFixed(1);
}

export function describe(fen, uci) {
  const g = new Chess(fen, { skipValidation: true });
  const m = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  const piece = NAMES[m.piece], Piece = piece[0].toUpperCase() + piece.slice(1);
  let text = `${Piece} ${m.from} to ${m.to}`;
  if (m.isKingsideCastle()) text = 'Castle short (king two squares towards h)';
  else if (m.isQueensideCastle()) text = 'Castle long (king two squares towards a)';
  else if (m.captured) text = `${Piece} ${m.from} takes ${NAMES[m.captured]} on ${m.to}`;
  if (m.promotion) text += `, becomes a ${NAMES[m.promotion]}`;
  return { move: uci, san: m.san, from: m.from, to: m.to, piece, text, mates: g.isCheckmate(), checks: g.inCheck() };
}

export function sanLine(fen, pv = [], max = 8) {
  const g = new Chess(fen, { skipValidation: true }), out = [];
  for (const u of pv.slice(0, max)) {
    try { out.push(g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); } catch { break; }
  }
  return out;
}

function words(l) {
  if (l.mate !== undefined) return l.mate > 0 ? 'You are winning by force' : 'You are losing by force, this holds out longest';
  const c = l.cp;
  if (c >= 400) return 'You are winning';
  if (c >= 150) return 'You are clearly better';
  if (c >= 50) return 'You are a little better';
  if (c > -50) return 'About equal';
  if (c > -150) return 'You are a little worse';
  if (c > -400) return 'You are clearly worse';
  return 'You are losing, this is the toughest reply';
}

// A short, checkable reason taken from the engine's own main line.
function reason(fen, l) {
  const g = new Chess(fen, { skipValidation: true }), me = g.turn();
  if (l.mate > 0) return l.mate === 1 ? 'It is checkmate.' : `Checkmate in ${l.mate} moves.`;
  const count = () => {
    let v = 0;
    for (const row of g.board()) for (const p of row) if (p) v += (p.color === me ? 1 : -1) * VALUE[p.type];
    return v;
  };
  const start = count();
  let gain = 0, quiet = 0, first = null, castles = false, checks = false;
  for (const [i, u] of (l.pv || []).slice(0, 9).entries()) {
    let m;
    try { m = g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { break; }
    if (i === 0) { first = m; castles = m.isKingsideCastle() || m.isQueensideCastle(); checks = g.inCheck(); }
    // Count material only when an exchange has finished: after our move is answered quietly.
    if (m.captured || m.promotion) quiet = 0; else quiet++;
    if (quiet >= 1) gain = count() - start;
  }
  if (!first) return '';
  if (castles) return 'Brings your king to safety and the rook into play.';
  if (gain >= 8) return 'Wins a queen’s worth of material.';
  if (gain >= 5) return 'Wins a rook’s worth of material.';
  if (gain >= 3) return 'Wins a piece.';
  if (gain === 2) return 'Wins the better side of an exchange.';
  if (gain === 1) return 'Wins a pawn.';
  if (gain <= -3 && l.cp >= 50) return 'Gives up material for an attack that works.';
  if (first.captured && gain === 0) return 'An even trade that suits you.';
  if (checks) return 'Check, and it keeps the initiative.';
  return '';
}
