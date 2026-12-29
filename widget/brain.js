// What happens after a tap, and in live mode, the same on Windows and Android.
// The platform supplies:
//   cores, hash, pace { poll, settle } in milliseconds, pace.direct where peek is slow
//   read(box)   photographs the screen without the widget and reads the board
//               (box: where the board was, or null) -> reading or null
//   peek(box)   64 x 64 RGB thumbnail of that area as it looks now
//   open(name)  starts an engine -> transport, or null
//   overlay(data), card(data), hide(what), mood(name), site(fen)
import { Engine } from './core/uci.js';
import { decide } from './core/verdict.js';
import { toFen, placement } from './core/reader.js';
import { follow, isStart, changed, underArrow } from './core/track.js';

const IDLE = 5 * 60 * 1000; // engines are closed after this long, to free memory
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    this.timing = {};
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

  async #decide(fen) {
    const go = async () => decide(await this.ready(), fen, { movetime: this.ms });
    try { return await go(); } catch { this.rest(); return go(); } // an engine that died gets one fresh start
  }

  async #guard(work, patient = false) {
    for (let i = 0; patient && this.busy && i < 100; i++) await sleep(50);
    if (this.busy) return; // a second tap while thinking changes nothing
    this.busy = true;
    this.p.mood('busy');
    try { await work(); } catch (e) {
      this.p.mood('puzzled');
      await this.p.card({ kind: 'error', text: String(e?.message || e), height: 128 });
    } finally { this.busy = false; }
  }

  /* ---------- one tap ---------- */
  tap() {
    return this.#guard(async () => {
      const t = performance.now();
      this.ready().catch(() => {}); // warm up while the screen is read
      const reading = await this.p.read(null);
      this.timing.read = Math.round(performance.now() - t);
      if (!reading) {
        this.p.mood('puzzled');
        await this.p.card({ kind: 'none', live: this.live, height: this.live ? 176 : 128 });
        return;
      }
      this.#continue(reading);
      await this.#answer();
      this.timing.total = Math.round(performance.now() - t);
    });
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

  #continue(reading, link = this.#link(reading)) {
    if (link) Object.assign(reading, { whiteBottom: link.up, fen: link.fen, turn: link.fen.split(' ')[1], problem: null });
    if (isStart(placement(reading.grid, reading.whiteBottom))) Object.assign(reading, toFen(reading.grid, reading.whiteBottom, 'w'));
    reading.played = link?.moves || null;
    reading.arrow = null;
    // Remember one step back, but never a reading that fitted nothing.
    this.earlier = link ? link.prev : this.last;
    this.last = reading;
  }

  async #answer() {
    const reading = this.last;
    if (reading.problem) {
      this.p.mood('puzzled');
      this.p.hide('overlay');
      await this.p.card({ kind: 'odd', text: reading.problem, fen: reading.fen, live: this.live, height: 150 });
      return;
    }
    const me = reading.whiteBottom ? 'w' : 'b';
    if (this.live && !this.both && reading.turn !== me) {
      this.p.hide('overlay');
      this.p.mood('live');
      await this.p.card({ kind: 'wait', played: reading.played?.at(-1) || null, live: true, both: false, height: 146 });
      return;
    }
    const t = performance.now();
    const r = await this.#decide(reading.fen);
    this.timing.think = Math.round(performance.now() - t);
    this.p.mood(this.live ? 'live' : 'happy');
    if (r.over) {
      this.p.hide('overlay');
      await this.p.card({ kind: 'over', over: r.over, turn: reading.turn, live: this.live, height: this.live ? 128 : 96 });
      return;
    }
    reading.arrow = [r.from, r.to];
    await this.p.overlay({ box: reading.box, whiteBottom: reading.whiteBottom, from: r.from, to: r.to, stay: this.live });
    await this.p.card({
      kind: 'move', san: r.san, text: r.text, score: r.score, verdict: r.verdict, why: r.why, agreed: r.agreed,
      engines: r.engines, line: r.line, others: r.others.map(({ san, text, score, from, to }) => ({ san, text, score, from, to })),
      turn: reading.turn, doubtful: reading.doubtful.length, fen: reading.fen, live: this.live, both: this.both, height: 236,
    });
  }

  /* ---------- live mode ---------- */
  async #watch() {
    const run = (this.run = {});
    const on = () => this.live && this.run === run;
    let base = null, blind = false, stale = false, doubleChecked = false;
    // Remembers how the board looks with our arrow on it. If the screen changed
    // since the photograph that was read, that shows on the squares without
    // arrow, and the board is read once more.
    const remember = async (reading, again) => {
      const r = blind ? null : this.last;
      base = await this.p.peek(r?.box || null);
      stale = !!reading && !again && changed(reading.thumb, base, 16, r?.arrow && underArrow(...r.arrow, r.whiteBottom));
      // No board: look once more, in case it came back at that very moment.
      if (blind && !doubleChecked) stale = doubleChecked = true;
      if (!blind) doubleChecked = false;
    };
    while (on()) {
      await sleep(stale ? 20 : blind ? this.p.pace.poll * 3 : this.p.pace.poll);
      if (!on()) break;
      if (this.busy) { base = null; continue; }
      try {
        if (!base) { blind = !this.last; await remember(this.last); continue; }
        const area = blind ? null : this.last.box;
        let now = await this.p.peek(area);
        if (!stale && !changed(base, now)) continue;
        // Wait for the piece to finish sliding. Where looking is slow, just give it a moment.
        if (this.p.pace.direct) await sleep(this.p.pace.settle);
        else for (let i = 0; i < 6; i++) {
          await sleep(this.p.pace.settle);
          const next = await this.p.peek(area);
          const still = !changed(now, next, 4);
          now = next;
          if (still) break;
        }
        if (!on() || this.busy) continue;
        this.busy = true;
        try {
          const t = performance.now();
          const before = this.last;
          let reading = await this.p.read(area), link = null, news = false;
          this.timing.read = Math.round(performance.now() - t);
          if (!on()) break;
          if (!reading) {
            if (!blind) { this.p.hide('overlay'); this.p.mood('live'); await this.p.card({ kind: 'lost', live: true, height: 146 }); }
            blind = true;
          } else {
            const moved = !before || String(before.grid) !== String(reading.grid);
            const b = before?.box, shifted = !b || Math.hypot(b.x - reading.box.x, b.y - reading.box.y) > 3 || Math.abs(b.size - reading.box.size) > 3;
            if (moved || shifted || blind) {
              news = true;
              link = this.#link(reading);
              if (!link && before) {
                // No legal way here: probably a piece caught in mid-air. Look again before believing it.
                await sleep(this.p.pace.settle * 2);
                reading = (await this.p.read(reading.box)) || reading;
                link = this.#link(reading);
                if (!on()) break;
              }
              this.#continue(reading, link);
              await this.#answer();
            }
            else await this.p.restore(); // nothing new: put the arrow back
            blind = false;
            this.timing.total = Math.round(performance.now() - t);
          }
          await sleep(50); // let our own windows settle
          await remember(reading, stale && !news); // a second look that found nothing new is enough
        } finally { this.busy = false; }
      } catch (e) {
        this.p.mood('puzzled');
        await sleep(1500);
        base = null; stale = false;
      }
    }
  }

  async setLive(on) {
    if (on === this.live) return;
    this.live = on;
    if (!on) { this.run = null; this.p.hide('overlay'); this.p.hide('card'); this.p.mood(''); return; }
    this.p.mood('live');
    await this.tap();
    if (this.live) this.#watch();
  }

  /* ---------- buttons on the card ---------- */
  async act(a) {
    const r = this.last;
    if (a.do === 'live') { await this.setLive(!this.live); return; }
    if (a.do === 'stop') { await this.setLive(false); return; }
    if (a.do === 'close') {
      this.p.hide('card');
      if (!this.live) { this.p.hide('overlay'); this.p.mood(''); }
      return;
    }
    if (a.do === 'site') { this.p.site(r?.fen || null); return; }
    if (!r) return;
    if (a.do === 'other') { this.p.overlay({ box: r.box, whiteBottom: r.whiteBottom, from: a.move.from, to: a.move.to, stay: this.live }); return; }
    await this.#guard(async () => {
      this.p.hide('overlay');
      if (a.do === 'both') this.both = !this.both;
      if (a.do === 'side') Object.assign(r, toFen(r.grid, r.whiteBottom, r.turn === 'w' ? 'b' : 'w'));
      if (a.do === 'turn-board') { r.whiteBottom = !r.whiteBottom; Object.assign(r, toFen(r.grid.slice(), r.whiteBottom)); }
      await this.#answer();
    }, true);
  }
}
