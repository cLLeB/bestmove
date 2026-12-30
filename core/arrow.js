// The drawing that sits on the board: two marked squares and an arrow (website),
// or a faint line (over other apps, where the pawn itself names the move).
export function squareAt(box, name, whiteBottom) {
  const f = name.charCodeAt(0) - 97, r = +name[1] - 1, s = box.size / 8;
  return { x: box.x + (whiteBottom ? f : 7 - f) * s, y: box.y + (whiteBottom ? 7 - r : r) * s, s };
}

export function arrow(box, from, to, whiteBottom, color = '#0a84ff') {
  const a = squareAt(box, from, whiteBottom), b = squareAt(box, to, whiteBottom), s = a.s;
  const ax = a.x + s / 2, ay = a.y + s / 2, bx = b.x + s / 2, by = b.y + s / 2;
  const L = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / L, uy = (by - ay) / L;
  const w = s * 0.085, head = s * 0.36, wide = s * 0.23, tail = s * 0.3;
  const p = (d, o) => `${(ax + ux * d - uy * o).toFixed(1)},${(ay + uy * d + ux * o).toFixed(1)}`;
  const tip = L - s * 0.06, neck = tip - head;
  const pts = [p(tail, -w), p(neck, -w), p(neck, -wide), p(tip, 0), p(neck, wide), p(neck, w), p(tail, w)].join(' ');
  const ring = (q) => `<rect x="${(q.x + s * 0.03).toFixed(1)}" y="${(q.y + s * 0.03).toFixed(1)}" width="${(s * 0.94).toFixed(1)}" height="${(s * 0.94).toFixed(1)}" rx="${(s * 0.08).toFixed(1)}" fill="${color}" fill-opacity=".16" stroke="#fff" stroke-width="${(s * 0.085).toFixed(1)}"/>`
    + `<rect x="${(q.x + s * 0.03).toFixed(1)}" y="${(q.y + s * 0.03).toFixed(1)}" width="${(s * 0.94).toFixed(1)}" height="${(s * 0.94).toFixed(1)}" rx="${(s * 0.08).toFixed(1)}" fill="none" stroke="${color}" stroke-width="${(s * 0.05).toFixed(1)}"/>`;
  return `${ring(a)}${ring(b)}<polygon points="${pts}" fill="${color}" stroke="#fff" stroke-width="${(s * 0.04).toFixed(1)}" stroke-linejoin="round" fill-opacity=".92"/>`;
}

export function hint(box, from, to, whiteBottom) {
  const a = squareAt(box, from, whiteBottom), b = squareAt(box, to, whiteBottom), s = a.s;
  const ax = a.x + s / 2, ay = a.y + s / 2, bx = b.x + s / 2, by = b.y + s / 2;
  const L = Math.hypot(bx - ax, by - ay), at = (d) => [(ax + (bx - ax) * d / L).toFixed(1), (ay + (by - ay) * d / L).toFixed(1)];
  const [x1, y1] = at(s * 0.3), [x2, y2] = at(L - s * 0.08);
  return `<g opacity=".18"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#1b1b1b" stroke-width="${(s * 0.035).toFixed(1)}" stroke-linecap="round"/><circle cx="${x2}" cy="${y2}" r="${(s * 0.075).toFixed(1)}" fill="#1b1b1b"/></g>`;
}
