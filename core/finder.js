// Finds flat (2D) chess boards in a screenshot.
//
// The idea: where four squares of a chess board meet, the diagonal neighbours
// have the same shade and the direct neighbours the opposite one. That
// "saddle" pattern flips sign from one crossing to the next, 7 x 7 times.
// Almost nothing else on a screen does that, whatever the colours are, and
// pieces rarely cover the crossings.

export function toGray(img, factor = 1, weights = [0.3, 0.59, 0.11]) {
  const { width, height, data } = img;
  const w = Math.floor(width / factor), h = Math.floor(height / factor);
  const out = new Float32Array(w * h);
  const [wr, wg, wb] = weights;
  if (factor === 1) {
    for (let i = 0, p = 0; i < out.length; i++, p += 4) {
      out[i] = data[p] * wr + data[p + 1] * wg + data[p + 2] * wb;
    }
    return { w, h, data: out };
  }
  const inv = 1 / (factor * factor);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let v = 0; v < factor; v++) {
        let p = ((y * factor + v) * width + x * factor) * 4;
        for (let u = 0; u < factor; u++, p += 4) {
          sum += data[p] * wr + data[p + 1] * wg + data[p + 2] * wb;
        }
      }
      out[y * w + x] = sum * inv;
    }
  }
  return { w, h, data: out };
}

function boxBlur3(g) {
  const { w, h, data } = g;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      tmp[i] = (data[x > 0 ? i - 1 : i] + data[i] + data[x < w - 1 ? i + 1 : i]) / 3;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      out[i] = (tmp[y > 0 ? i - w : i] + tmp[i] + tmp[y < h - 1 ? i + w : i]) / 3;
    }
  }
  return { w, h, data: out };
}

// Saddle strength in [-1, 1] for the four samples around a crossing.
// `soft` keeps faint noise from looking like a strong pattern.
function saddle(a, b, c, d, soft) {
  const n = a + d - b - c;
  const t = Math.abs(a - b) + Math.abs(c - d) + Math.abs(a - c) + Math.abs(b - d);
  return (2 * n) / (t + soft);
}

function saddleMap(g, d) {
  const { w, h, data } = g;
  const out = new Float32Array(w * h);
  for (let y = d; y < h - d; y++) {
    for (let x = d; x < w - d; x++) {
      const up = (y - d) * w + x, dn = (y + d) * w + x;
      out[y * w + x] = saddle(data[up - d], data[up + d], data[dn - d], data[dn + d], 10);
    }
  }
  return { w, h, data: out };
}

const SPAN = 15; // lattice window used to look for the best 7 x 7 block

function latticeBest(r, px, py, s, sign, buf, integ) {
  // Samples crossings around (px, py) and returns the best 7 x 7 block of them.
  const { w, h, data } = r;
  const half = 7;
  for (let j = 0; j < SPAN; j++) {
    const y = Math.round(py + (j - half) * s);
    for (let i = 0; i < SPAN; i++) {
      const x = Math.round(px + (i - half) * s);
      let v = 0;
      if (x >= 1 && y >= 1 && x < w - 1 && y < h - 1) {
        v = data[y * w + x] * (((i + j) & 1) ? -sign : sign);
      }
      buf[j * SPAN + i] = v;
    }
  }
  const W = SPAN + 1;
  for (let j = 0; j < SPAN; j++) {
    let row = 0;
    for (let i = 0; i < SPAN; i++) {
      row += buf[j * SPAN + i];
      integ[(j + 1) * W + i + 1] = integ[j * W + i + 1] + row;
    }
  }
  let best = -1e9, bi = 0, bj = 0;
  for (let j = 0; j + 7 <= SPAN; j++) {
    for (let i = 0; i + 7 <= SPAN; i++) {
      const v = integ[(j + 7) * W + i + 7] - integ[j * W + i + 7]
              - integ[(j + 7) * W + i] + integ[j * W + i];
      if (v > best) { best = v; bi = i; bj = j; }
    }
  }
  return { score: best / 49, i: bi - half, j: bj - half };
}

function searchAt(img, factor, weights) {
  const g = boxBlur3(toGray(img, factor, weights));
  const { w, h } = g;
  const r = saddleMap(g, 2);
  // Local peaks of the saddle map, by row.
  const rows = Array.from({ length: h }, () => []);
  const R = r.data;
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x, v = R[i], a = Math.abs(v);
      if (a < 0.55) continue;
      if (a < Math.abs(R[i - 1]) || a <= Math.abs(R[i + 1]) ||
          a < Math.abs(R[i - w]) || a <= Math.abs(R[i + w])) continue;
      rows[y].push(x, v > 0 ? 1 : -1);
    }
  }
  const at = (x, y) => {
    x = Math.round(x); y = Math.round(y);
    if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) return 0;
    return R[y * w + x];
  };
  const near = (x, y, sign) => {
    let m = 0;
    for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) {
      m = Math.max(m, at(x + u, y + v) * sign);
    }
    return m;
  };
  const buf = new Float32Array(SPAN * SPAN);
  const integ = new Float32Array((SPAN + 1) * (SPAN + 1));
  const minS = 9, maxS = Math.min(w, h) / 7.6;
  const seen = new Set();
  const found = [];
  let budget = 60000;
  for (let y = 2; y < h - 2 && budget > 0; y++) {
    const A = rows[y];
    if (!A.length) continue;
    for (let k = 0; k < A.length; k += 2) {
      const x = A[k], sg = A[k + 1];
      for (let dy = -1; dy <= 1; dy++) {
        const B = rows[y + dy];
        for (let q = 0; q < B.length; q += 2) {
          const s = B[q] - x;
          if (s < minS || s > maxS || B[q + 1] === sg) continue;
          if (near(x, y + s, -sg) < 0.45 || near(x + s, y + s, sg) < 0.45) continue;
          const key = `${s}|${Math.round((x % s) / 2)}|${Math.round((y % s) / 2)}|${Math.floor(x / (3 * s))}|${Math.floor(y / (3 * s))}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (--budget <= 0) break;
          let best = { ...latticeBest(r, x, y, s, sg, buf, integ), s };
          if (best.score < 0.2) continue; // nothing like a board around here
          for (let ds = -0.6; ds <= 0.601; ds += 0.15) {
            const c = latticeBest(r, x, y, s + ds, sg, buf, integ);
            if (c.score > best.score) best = { ...c, s: s + ds };
          }
          if (best.score < 0.5) continue;
          found.push({
            x: (x + (best.i - 1) * best.s) * factor,
            y: (y + (best.j - 1) * best.s) * factor,
            size: best.s * 8 * factor,
            score: best.score,
          });
        }
      }
    }
  }
  return found;
}

// Share of neighbouring squares whose shades alternate as on a chess board.
// Looks at the corners of every square, which pieces leave free. This is what
// tells the real edge of the board from a page background of a similar colour.
function alternation(gray, x0, y0, s) {
  const { w, h, data } = gray;
  const v = new Float32Array(64);
  const d = s * 0.1, k = Math.max(1, Math.round(s * 0.03));
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    const c = [];
    for (const [u, t] of [[d, d], [s - d, d], [d, s - d], [s - d, s - d]]) {
      let sum = 0, n = 0;
      for (let q = -k; q <= k; q++) for (let p = -k; p <= k; p++) {
        const x = Math.round(x0 + i * s + u) + p, y = Math.round(y0 + j * s + t) + q;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        sum += data[y * w + x]; n++;
      }
      if (n) c.push(sum / n);
    }
    if (c.length < 4) { v[j * 8 + i] = NaN; continue; }
    c.sort((a, b) => a - b);
    v[j * 8 + i] = (c[1] + c[2]) / 2;
  }
  let score = 0;
  const vote = (a, b, sg) => { const t = (a - b) * sg; score += Number.isNaN(t) ? 0 : t > 4 ? 1 : t < -4 ? -1 : 0; };
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    const sg = ((i + j) & 1) ? -1 : 1, q = j * 8 + i;
    if (i < 7) vote(v[q], v[q + 1], sg);
    if (j < 7) vote(v[q], v[q + 8], sg);
  }
  return score / 112; // positive: top-left square is light, as on every real board
}

function settle(gray, box) {
  const s = box.size / 8;
  let best = null;
  for (const dy of [0, -1, 1]) for (const dx of [0, -1, 1]) {
    const x = box.x + dx * s, y = box.y + dy * s;
    const a = alternation(gray, x, y, s) - (dx || dy ? 0.02 : 0);
    if (!best || a > best.a) best = { a, x, y };
  }
  return { ...box, x: best.x, y: best.y, alternates: best.a };
}

function overlap(a, b) {
  const x = Math.max(0, Math.min(a.x + a.size, b.x + b.size) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y + a.size, b.y + b.size) - Math.max(a.y, b.y));
  const i = x * y;
  return i / Math.min(a.size * a.size, b.size * b.size);
}

// Pixel-accurate alignment on the full-size image.
function refine(gray, box) {
  const { w, h, data } = gray;
  const px = (x, y) => {
    x = x < 0 ? 0 : x > w - 1 ? w - 1 : x;
    y = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
    return data[(y | 0) * w + (x | 0)];
  };
  const score = (x0, y0, s) => {
    const d1 = Math.max(1, s * 0.03), d2 = Math.max(2, s * 0.08);
    let sum = 0;
    for (let j = 1; j < 8; j++) for (let i = 1; i < 8; i++) {
      const x = x0 + i * s, y = y0 + j * s;
      const sg = ((i + j) & 1) ? -1 : 1;
      for (const d of [d1, d2]) {
        sum += sg * saddle(px(x - d, y - d), px(x + d, y - d), px(x - d, y + d), px(x + d, y + d), 10);
      }
    }
    return Math.abs(sum) / 98;
  };
  let x = box.x, y = box.y, s = box.size / 8, best = score(x, y, s);
  for (let step = Math.max(1, s * 0.06); step >= 0.25; step /= 1.6) {
    for (let guard = 0; guard < 12; guard++) {
      let moved = false;
      for (const [dx, dy, ds] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0],
        [-4, -4, 1], [4, 4, -1], [0, 0, 1], [0, 0, -1], [-8, 0, 1], [0, -8, 1], [8, 0, -1], [0, 8, -1]]) {
        const k = ds ? step / 8 : step;
        const nx = x + dx * k, ny = y + dy * k, ns = s + ds * k;
        const v = score(nx, ny, ns);
        if (v > best + 1e-6) { best = v; x = nx; y = ny; s = ns; moved = true; }
      }
      if (!moved) break;
    }
  }
  return { x, y, size: s * 8, score: Math.max(best, box.score) };
}

// Returns boards sorted by how likely each is the one the person means.
export function findBoards(img, { max = 6 } = {}) {
  const longest = Math.max(img.width, img.height);
  const base = Math.max(1, Math.round(longest / 900));
  const plans = [[base, [0.3, 0.59, 0.11]]];
  if (base > 1) plans.push([Math.max(1, base >> 1), [0.3, 0.59, 0.11]]);
  // Some themes have two colours of nearly the same brightness.
  plans.push([base, [1, 0, 0]], [base, [0, 0, 1]]);
  let found = [], used = plans[0][1];
  for (const [factor, weights] of plans) {
    found = searchAt(img, factor, weights);
    if (found.some((b) => b.score > 0.6)) { used = weights; break; }
  }
  if (!found.length) return [];
  found.sort((a, b) => b.score - a.score);
  const keep = [];
  for (const b of found) {
    if (keep.length >= max) break;
    if (keep.some((k) => overlap(k, b) > 0.35)) continue;
    keep.push(b);
  }
  const gray = toGray(img, 1, used);
  return keep.map((b) => settle(gray, refine(gray, b)))
    .filter((b) => b.score > 0.5 && b.alternates > 0.75)
    .sort((a, b) => b.score * Math.sqrt(b.size) - a.score * Math.sqrt(a.size));
}

// Is the board still where it was? Much quicker than searching the whole screen.
export function sameBoard(img, box) {
  if (box.x < -2 || box.y < -2 || box.x + box.size > img.width + 2 || box.y + box.size > img.height + 2) return null;
  const gray = toGray(img), b = settle(gray, box), r = refine(gray, { ...b, score: 0 });
  return Math.abs(b.x - box.x) < 2 && Math.abs(b.y - box.y) < 2 && r.score > 0.6 && b.alternates > 0.6 ? { ...r, x: box.x, y: box.y, size: box.size, alternates: b.alternates } : null;
}
