const { listen, emitTo } = window.__TAURI__.event;
const { invoke } = window.__TAURI__.core;
const box = document.getElementById('card');
const say = (payload) => emitTo('bubble', 'card-action', payload);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const btn = (text, action, title) => { const b = el('button', '', text); if (title) b.title = title; b.onclick = () => say(action); return b; };
const side = (t) => (t === 'w' ? 'White' : 'Black');

const live = (on) => { const b = btn(on ? 'Stop live' : 'Go live', { do: 'live' }, on ? 'Stop watching the board' : 'Follow the game and update by myself'); b.className = 'dark'; return b; };

function draw(d) {
  box.replaceChildren();
  document.body.classList.toggle('tiny', !!d.tiny);
  if (d.tiny) {
    const t = btn(d.tiny, { do: 'more' }, 'Show details'), x = btn('×', { do: 'close' }, 'Close');
    t.className = 'line'; x.className = 'x'; x.setAttribute('aria-label', 'Close');
    box.append(t, x);
    return;
  }
  const top = el('div', 'top');
  const x = btn('×', { do: 'close' }, 'Close'); x.className = 'x'; x.setAttribute('aria-label', 'Close');
  const acts = el('div', 'acts');
  if (d.kind === 'move') {
    top.append(el('span', '', d.mine || d.both ? `Best move for ${side(d.turn)}` : `${side(d.turn)} to move, their best`), x);
    box.append(top, el('h1', '', d.text), el('p', '', `${d.san}, ${d.score}. ${d.verdict}.`));
    if (d.why) box.append(el('p', '', d.why));
    if (d.others?.length) {
      const o = el('div', 'others', 'Others:');
      for (const m of d.others.slice(0, 2)) o.append(btn(`${m.san} ${m.rank}`, { do: 'other', move: m }, m.text));
      box.append(o);
    }
    if (d.doubtful) box.append(el('p', 'soft', 'Some squares were hard to read. Check it on the site if this looks wrong.'));
    else if (d.note) box.append(el('p', 'soft', d.note));
    acts.append(live(d.live));
    if (d.live) acts.append(btn(d.both ? 'Only my side' : 'Both sides', { do: 'both' }, 'Whose moves to suggest'));
    else acts.append(btn(`I play ${side(d.turn === 'w' ? 'b' : 'w')}`, { do: 'side' }, 'Show the best move for the other side'));
    acts.append(btn('Turn', { do: 'turn-board' }, 'The board was read upside down'), btn('Explore', { do: 'site' }, 'Open this position on the website'));
  } else if (d.kind === 'wait') {
    top.append(el('span', '', 'Live'), x);
    box.append(top, el('h1', '', 'Waiting for the other side'));
    if (d.played) box.append(el('p', '', `Seen: ${d.played}`));
    acts.append(live(true), btn('Both sides', { do: 'both' }, 'Suggest moves for both sides'));
  } else if (d.kind === 'lost') {
    top.append(el('span', '', 'Live'), x);
    box.append(top, el('h1', '', 'Looking for a board'), el('p', '', 'I will carry on when I see one.'));
    acts.append(live(true));
  } else if (d.kind === 'none') {
    top.append(el('span', '', 'No board found'), x);
    box.append(top, el('p', '', 'I could not see a flat chess board on this screen. Make sure all 64 squares are visible, then tap me again.'));
  } else if (d.kind === 'odd') {
    top.append(el('span', '', 'That position looks wrong'), x);
    box.append(top, el('p', '', `I read a board, but it is not a possible position (${d.text}).`));
    acts.append(btn('Turn board', { do: 'turn-board' }), btn('Fix it on the site', { do: 'site' }));
  } else if (d.kind === 'over') {
    top.append(el('span', '', 'Game over'), x);
    box.append(top, el('h1', '', d.over === 'checkmate' ? `Checkmate: ${side(d.turn === 'w' ? 'b' : 'w')} won` : 'Stalemate: a draw'));
  } else {
    top.append(el('span', '', 'Something went wrong'), x);
    box.append(top, el('p', '', d.text));
  }
  if (d.live && !acts.children.length) acts.append(live(true));
  if (acts.children.length) box.append(acts);
}
listen('card', ({ payload }) => {
  draw(payload);
  if (payload.tiny) {
    // Exactly as wide as the move needs.
    const line = box.firstChild, need = Math.ceil(innerWidth + line.scrollWidth - line.clientWidth);
    if (need > innerWidth) invoke('fit_card', { width: Math.min(420, need), height: innerHeight });
    return;
  }
  const extra = box.scrollHeight - box.clientHeight;
  if (extra > 0) invoke('fit_card', { height: innerHeight + extra });
});
