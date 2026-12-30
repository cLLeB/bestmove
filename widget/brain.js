// What happens after a tap, and in live mode, the same on Windows and Android.
// The platform supplies:
//   cores, hash, pace { poll, settle } in milliseconds, pace.direct where peek is slow
//   read(box)   photographs the screen without the widget and reads the board
//               (box: where the board was, or null) -> reading or null
//   peek(box)   64 x 64 RGB thumbnail of that area as it looks now
//   open(name)  starts an engine -> transport, or null
//   overlay(data), card(data), hide(what), mood(name), site(fen)
//   label(text) writes a move of a few letters on the pawn, '' shows its face
import { Engine } from './core/uci.js';
import { decide } from './core/verdict.js';
import { toFen, placement, strange } from './core/reader.js';
import { Chess } from './core/vendor/chess.js';
import { follow, isStart, changed } from './core/track.js';

const IDLE = 5 * 60 * 1000; // engines are closed after this long, to free memory
const DEEP = 3000; // live mode goes on thinking this long about a position when it is our turn
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function ended(fen) {
  const g = new Chess(fen, { skipValidation: true });
  return g.isCheckmate() ? 'checkmate' : g.isStalemate() ? 'stalemate' : null;
}

const mine = (reading) => (reading.whiteBottom ? 'w' : 'b'); // the player at the bottom of the screen

// What the pawn itself shows: the move from square to square, nothing else.
function short(d) {
  switch (d.kind) {
    case 'move': return `${d.from}\u2192${d.to}${/=([QRBN])/.exec(d.san)?.[1] || ''}`;
    case 'over': return d.over === 'checkmate' ? 'mate' : 'draw';
    default: return ''; // the pawn's face: their turn, no board, or trying again
  }
}

// One line on how firm the answer is.
function note(r) {
  const equal = r.others.filter((m) => m.rank === 'as good').slice(0, 2).map((m) => m.san);
  const too = equal.length ? ` ${equal.join(' and ')} ${equal.length > 1 ? 'are' : 'is'} just as good.` : '';
  const s = +r.seconds.toFixed(1);
  if (r.was) return `Thought longer (${s} s) and found something better than ${r.was}.`;
  if (s) return `Still ${r.san} after ${s} s of thinking.${too}`;
  return `${r.engines.length < 2 ? '' : r.agreed ? 'Both engines agree.' : 'The engines compared two moves.'}${too}`.trim();
}

// Choices that outlast a restart.
const saved = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* only for this session then */ } },
};

// A move changes two squares or more. If only one looks different, or only ones
// that were hard to read, something lies on the board: a finger, a message.
function covered(before, now) {
  const off = [...now.grid.keys()].filter((q) => now.grid[q] !== before.grid[q]);
  return off.length > 0 && !off.some((q) => before.doubtful.includes(q)) && (off.length === 1 || off.every((q) => now.doubtful.includes(q)));
}

// A picture that never arrives must not stop everything.
const soon = (work, ms) => { let t; return Promise.race([work, new Promise((_, no) => { t = setTimeout(() => no(new Error('The screen could not be read in time.')), ms); })]).finally(() => clearTimeout(t)); };

export class Brain {
  constructor(platform, { think = 500 } = {}) {
    this.p = platform;
    this.ms = think;
    this.busy = false;
    this.last = null; // the latest reading, and one a step back
    this.earlier = null;
    this.engines = null;
    this.live = false;
    this.both = false; // live mode: suggest for both sides
    this.line = saved.get('line') !== 'off'; // the faint line on the board
    this.patience = 6000; // ms to wait for a covered square to clear
    this.full = false; // details are asked for
    this.shown = null;
    this.timing = {};
    this.known = new Map(); // positions already answered -> { r, ms, total }
  }

  /* ---------- engines ---------- */
  async #launch(name, label, options, extra) {
    const io = await this.p.open(name);
    if (!io) return null;
    const e = new Engine(label, io, extra);
    try { return await e.start(options); } catch (err) { e.close(); throw err; }
  }

  ready() {
    if (!this.engines) {
      // Leave some of the processor for whatever else is running.
      const cores = Math.max(2, Math.min(12, this.p.cores - 2));
      const second = Math.max(1, Math.floor(cores / 3));
      const memory = this.p.hash || 128;
      // Old copies must be gone first: engines are started and stopped by name.
      const all = this.engines = Promise.resolve(this.closing).then(() => Promise.all([
        this.#launch('stockfish', 'Stockfish 19', { Threads: Math.max(1, cores - second), Hash: memory }).catch(() => null),
        this.#launch('reckless', 'Reckless 0.9', { Threads: second, Hash: memory / 2 }, { searchmoves: false }).catch(() => null),
      ])).then((l) => {
        // One engine is enough if the other does not run on this device.
        const ok = l.filter(Boolean);
        if (!ok.length) throw new Error('The chess engines could not start.');
        return ok;
      });
      all.catch(() => { if (this.engines === all) this.engines = null; });
    }
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.rest(), IDLE);
    return this.engines;
  }

  // Closes the engines. Anyone calling ready() after this gets fresh ones.
  rest() {
    const old = this.engines;
    if (old) {
      this.engines = null;
      this.closing = old.catch(() => []).then((l) => Promise.all(l.map((e) => e.close()))).catch(() => {});
    }
    return this.closing;
  }

  // The same position keeps its answer. `deeper` (another tap) thinks twice as
  // long as before, and only a clearly better move replaces the first one.
  async #decide(fen, { deeper = false, signal = null } = {}) {
    const key = fen.split(' ').slice(0, 4).join(' '), old = this.known.get(key);
    if (old && !signal && (!deeper || old.ms >= 4000)) return { ...old.r, seconds: deeper ? old.total / 1000 : 0, was: null };
    const ms = signal ? DEEP : old ? Math.min(4000, old.ms * 2) : this.ms;
    const go = async () => decide(await this.ready(), fen, { movetime: ms, keep: old?.r.uci || null, signal });
    let r;
    try { r = await go(); } catch (e) { if (signal) throw e; this.rest(); r = await go(); } // an engine that died gets one fresh start
    if (!r) return null;
    const total = (old?.total || 0) + ms;
    this.known.delete(key);
    this.known.set(key, { r, ms, total });
    if (this.known.size > 80) this.known.delete(this.known.keys().next().value);
    return { ...r, seconds: old ? total / 1000 : 0, was: old && old.r.uci !== r.uci ? old.r.san : null };
  }

  // While it is our turn in live mode the engines go on thinking. The answer
  // stays unless something clearly better turns up, and any change on the board
  // ends it at once.
  async #dig(reading) {
    const signal = this.digging = { off: false };
    const old = this.known.get(reading.fen.split(' ').slice(0, 4).join(' '));
    if (!old || old.ms >= DEEP || old.r.over) return;
    try {
      const r = await this.#decide(reading.fen, { signal });
      if (!r?.was || signal.off || !this.live || this.busy || this.last !== reading) return;
      await this.#show(reading, r);
    } catch { /* the answer already given stands */ }
  }

  #stopDigging() {
    if (!this.digging || this.digging.off) return;
    this.digging.off = true;
    this.engines?.then((l) => l.forEach((e) => e.stop())).catch(() => {});
  }

  // The move goes on the pawn. The card with the details stays away (`quiet`)
  // unless it was asked for, whatever happens.
  #card(d) {
    this.shown = d;
    this.#label(short(d));
    return this.p.card({ ...d, line: this.line, quiet: !this.full });
  }

  #label(text) {
    clearTimeout(this.fading);
    this.p.label?.(text);
    if (text && !this.live) this.fading = setTimeout(() => { if (!this.live && !this.full) { this.p.label?.(''); this.p.mood(''); } }, 20000);
  }

  // Hold or right click: the details, and once more to put them away.
  async details() {
    if (this.full) { await this.act({ do: 'close' }); return; }
    this.full = true;
    if (this.live && this.shown) await this.#card(this.shown);
    else await this.tap();
  }

  async #guard(work, patient = false) {
    for (let i = 0; patient && this.busy && i < 100; i++) await sleep(50);
    if (this.busy) return; // a second tap while thinking changes nothing
    this.busy = true;
    this.#stopDigging();
    this.p.mood('busy');
    try { await work(); this.failed = false; } catch (e) {
      this.failed = true; // live mode tries again by itself
      this.p.mood('puzzled');
      await this.#card({ kind: 'error', text: String(e?.message || e), height: 128 });
    } finally { this.busy = false; }
  }

  /* ---------- one tap ---------- */
  tap({ deeper = true, patient = false } = {}) {
    return this.#guard(async () => {
      const t = performance.now();
      this.ready().catch(() => {}); // warm up while the screen is read
      const reading = await soon(this.p.read(null), 10000);
      this.timing.read = Math.round(performance.now() - t);
      if (!reading) {
        this.p.mood('puzzled');
        await this.#card({ kind: 'none', live: this.live, height: this.live ? 176 : 128 });
        return;
      }
      const live = this.live;
      this.#continue(await this.#sure(reading, () => this.live === live));
      await this.#answer(deeper);
      this.timing.total = Math.round(performance.now() - t);
    }, patient);
  }

  // Does this reading follow from the game seen so far? The way up that was
  // used before (or corrected by hand) is kept as long as the game still fits
  // it. The reading before the last one counts too, in case one was wrong.
  #link(reading) {
    for (const prev of [this.last, this.earlier]) {
      if (!prev || prev.problem) continue;
      for (const up of [prev.whiteBottom, !prev.whiteBottom]) {
        const place = placement(reading.grid, up);
        const f = prev.fen.split(' ')[0] === place ? { fen: prev.fen, moves: null } : follow(prev.fen, place);
        if (f) return { ...f, up, prev };
      }
    }
    return null;
  }

  // The first look at a board has no game to be checked against. If it looks
  // odd, because something lies over the board for a moment, look again until it
  // does not, or until the same is seen for a while. Better a second later than
  // a wrong move.
  async #sure(reading, on) {
    const start = performance.now();
    let since = start;
    while (on() && strange(reading) && performance.now() - start < 2500 && !this.#link(reading)) {
      await sleep(250);
      const next = await soon(this.p.read(reading.box), 10000);
      if (!next) break;
      const same = String(next.grid) === String(reading.grid);
      reading = next;
      if (!same) since = performance.now();
      else if (!next.problem && performance.now() - since > 900) break;
    }
    return reading;
  }

  // One more look while the engines think. Returns what is there now if that is
  // something else.
  async #differs(reading) {
    try {
      await sleep(250);
      const next = await soon(this.p.read(reading.box), 10000);
      return next && String(next.grid) !== String(reading.grid) ? next : null;
    } catch { return null; } // the first look stands
  }

  #continue(reading, link = this.#link(reading)) {
    // Certain once a legal move followed from it, or the same was there for a second.
    reading.since = link && !link.moves ? link.prev.since : performance.now();
    reading.proven = !!link && (!!link.moves || performance.now() - reading.since > 1000);
    if (link) Object.assign(reading, { whiteBottom: link.up, fen: link.fen, turn: link.fen.split(' ')[1], problem: null });
    reading.byHand = !!link && !link.moves && !!link.prev.byHand;
    // Same position as before, but now the last move is marked: that is certain, the turn so far may have been a guess.
    if (link && !link.moves && !reading.byHand && reading.moved === reading.turn && reading.whiteBottom === link.prev.whiteBottom) {
      const t = toFen(reading.grid, reading.whiteBottom, reading.turn === 'w' ? 'b' : 'w');
      if (!t.problem && !t.forced) Object.assign(reading, t);
    }
    if (isStart(placement(reading.grid, reading.whiteBottom))) Object.assign(reading, toFen(reading.grid, reading.whiteBottom, 'w'));
    reading.played = link?.moves || null;
    reading.arrow = null;
    // Remember one step back, but never a reading that fitted nothing.
    this.earlier = link ? link.prev : this.last;
    this.last = reading;
  }

  async #answer(deeper = false, looks = 0) {
    const reading = this.last;
    if (reading.problem) {
      this.p.mood('puzzled');
      this.p.hide('overlay');
      await this.#card({ kind: 'odd', text: reading.problem, fen: reading.fen, live: this.live, height: 150 });
      return;
    }
    const me = mine(reading);
    const over = ended(reading.fen);
    if (over) {
      this.p.mood(this.live ? 'live' : 'happy');
      this.p.hide('overlay');
      await this.#card({ kind: 'over', over, turn: reading.turn, live: this.live, height: this.live ? 128 : 96 });
      return;
    }
    if (this.live && !this.both && reading.turn !== me) {
      this.p.hide('overlay');
      this.p.mood('live');
      await this.#card({ kind: 'wait', played: reading.played?.at(-1) || null, live: true, both: false, height: 146 });
      return;
    }
    const t = performance.now(), live = this.live;
    const check = reading.proven || looks > 2 ? null : this.#differs(reading);
    const r = await this.#decide(reading.fen, { deeper });
    const other = await check;
    if (other) {
      this.#continue(await this.#sure(other, () => this.live === live));
      return this.#answer(false, looks + 1);
    }
    this.timing.think = Math.round(performance.now() - t);
    this.p.mood(this.live ? 'live' : 'happy');
    await this.#show(reading, r);
    if (this.live) this.#dig(reading);
  }

  async #show(reading, r) {
    reading.arrow = [r.from, r.to];
    if (this.line) await this.p.overlay({ box: reading.box, whiteBottom: reading.whiteBottom, from: r.from, to: r.to, stay: this.live });
    await this.#card({
      kind: 'move', from: r.from, to: r.to, san: r.san, text: r.text, score: r.score, verdict: r.verdict, why: r.why, agreed: r.agreed,
      engines: r.engines, line: r.line, others: r.others.map(({ san, text, rank, from, to }) => ({ san, text, rank, from, to })),
      seconds: r.seconds, was: r.was, note: note(r), turn: reading.turn, mine: reading.turn === mine(reading), doubtful: reading.doubtful.length, fen: reading.fen, live: this.live, both: this.both, height: 236,
    });
  }

  /* ---------- live mode ---------- */
  async #watch() {
    const run = (this.run = {});
    const on = () => this.live && this.run === run;
    // `seen` is a small picture of the board that is always OLDER than the
    // photograph read last, `photo` the same cut from that photograph. The
    // board counts as unchanged only if it still looks like one of them, so a
    // move made while we were reading or thinking cannot slip through.
    let seen = null, photo = this.last?.thumb, blind = !this.last, held = 0;
    let looked = performance.now(), idle = 0;
    const same = (now) => {
      if (seen && !changed(seen, now)) return true;
      if (blind || !photo || changed(photo, now)) return false;
      seen = now;
      return true;
    };
    // While the pawn has no move to show it looks properly now and then even if
    // nothing seems to happen, less often the longer that lasts.
    const pause = () => (this.shown?.kind === 'move' && !this.last?.problem ? Infinity : Math.min(blind ? 15000 : 5000, (blind ? 4000 : 1200) * 1.2 ** idle));
    while (on()) {
      await sleep(blind ? this.p.pace.poll * 2 : this.p.pace.poll);
      if (!on()) break;
      if (this.busy) { seen = null; continue; }
      try {
        const area = blind ? null : this.last.box;
        let now = await soon(this.p.peek(area), 4000);
        const due = held && performance.now() - held > this.patience;
        const calm = same(now);
        if (calm && this.last && performance.now() - looked > 1000) this.last.proven = true; // it stays like that
        if (calm && !this.failed && !due && performance.now() - looked < pause()) continue;
        idle = calm ? idle + 1 : 0;
        // Wait for the piece to finish sliding. Where looking is slow, just give it a moment.
        if (this.p.pace.direct) await sleep(this.p.pace.settle);
        else for (let i = 0; i < 6; i++) {
          await sleep(this.p.pace.settle);
          const next = await soon(this.p.peek(area), 4000);
          const still = !changed(now, next, 4);
          now = next;
          if (still) break;
        }
        if (!on() || this.busy) continue;
        this.busy = true;
        this.#stopDigging();
        try {
          const t = performance.now();
          seen = now;
          const before = this.last;
          let reading = await soon(this.p.read(area), 10000), link = null;
          this.timing.read = Math.round(performance.now() - t);
          if (!on()) break;
          if (!reading) {
            if (!blind) { this.p.hide('overlay'); this.p.mood('live'); await this.#card({ kind: 'lost', live: true, height: 146 }); }
            blind = true;
          } else {
            const moved = !before || String(before.grid) !== String(reading.grid);
            const b = before?.box, shifted = !b || Math.hypot(b.x - reading.box.x, b.y - reading.box.y) > 3 || Math.abs(b.size - reading.box.size) > 3;
            if (!moved) held = 0;
            if (moved || shifted || blind || this.failed) {
              link = this.#link(reading);
              if (!link && before && !due) {
                // No legal way here: probably a piece caught in mid-air. Look again before believing it.
                await sleep(this.p.pace.settle * 2);
                reading = (await soon(this.p.read(reading.box), 10000)) || reading;
                link = this.#link(reading);
                if (!on()) break;
              }
              if (!link && before?.proven && !before.problem && !shifted && !blind && !this.failed && covered(before, reading) && performance.now() - (held ||= performance.now()) < this.patience) {
                await this.p.restore(); // the last answer still stands
                if (this.last.arrow) this.#dig(this.last);
              } else {
                held = 0;
                if (!link && !due) {
                  reading = await this.#sure(reading, on);
                  if (!on()) break;
                  link = this.#link(reading);
                }
                this.#continue(reading, link);
                await this.#answer();
              }
            }
            else { // nothing new: put the arrow back and think on
              await this.p.restore();
              if (this.last.arrow) this.#dig(this.last);
            }
            blind = false;
            photo = reading.thumb;
            this.timing.total = Math.round(performance.now() - t);
          }
          this.failed = false;
          looked = performance.now();
        } finally { this.busy = false; }
      } catch (e) {
        this.failed = true;
        await sleep(1000);
        seen = null;
      }
    }
  }

  async setLive(on) {
    if (on === this.live) return;
    this.live = on;
    if (!on) { this.#stopDigging(); this.run = null; this.full = false; this.p.hide('overlay'); this.p.hide('card'); this.#label(''); this.p.mood(''); return; }
    this.p.mood('live');
    await this.tap({ deeper: false, patient: true });
    if (this.live) this.#watch();
  }

  /* ---------- buttons on the card ---------- */
  async act(a) {
    const r = this.last;
    if (a.do === 'live') { await this.setLive(!this.live); return; }
    if (a.do === 'stop') { await this.setLive(false); return; }
    if (a.do === 'close') {
      this.full = false;
      this.p.hide('card');
      if (!this.live) { this.p.hide('overlay'); this.#label(''); this.p.mood(''); }
      return;
    }
    if (a.do === 'site') { this.p.site(r?.fen || null); return; }
    if (!r) return;
    if (a.do === 'line') {
      this.line = !this.line;
      saved.set('line', this.line ? 'on' : 'off');
      if (!this.line) this.p.hide('overlay');
      else if (r.arrow) this.p.overlay({ box: r.box, whiteBottom: r.whiteBottom, from: r.arrow[0], to: r.arrow[1], stay: this.live });
      if (this.shown) await this.#card(this.shown);
      return;
    }
    if (a.do === 'other') { this.#label(short({ kind: 'move', ...a.move })); if (this.line) this.p.overlay({ box: r.box, whiteBottom: r.whiteBottom, from: a.move.from, to: a.move.to, stay: this.live }); return; }
    await this.#guard(async () => {
      this.p.hide('overlay');
      if (a.do === 'both') this.both = !this.both;
      if (a.do === 'side') Object.assign(r, toFen(r.grid, r.whiteBottom, r.turn === 'w' ? 'b' : 'w'), { byHand: true });
      if (a.do === 'turn-board') { r.whiteBottom = !r.whiteBottom; Object.assign(r, toFen(r.grid.slice(), r.whiteBottom)); }
      await this.#answer();
    }, true);
  }
}
