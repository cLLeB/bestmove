// Talks to one chess engine over UCI, whatever carries the text: a web worker,
// a program on Windows or a program on Android.
// A transport is { send(line), listen(callback), close() }. It may say "gone"
// when the program ended without being asked to.

export class Engine {
  constructor(name, transport, { searchmoves = true } = {}) {
    this.name = name;
    this.io = transport;
    this.canRestrict = searchmoves;
    this.waiters = [];
    this.job = null;
    this.chain = Promise.resolve();
    this.multipv = 1;
    transport.listen((line) => this.#line(String(line).trim()));
  }

  #line(line) {
    if (line === 'gone') { this.#end('stopped'); return; } // the program ended by itself
    if (this.job) {
      if (line.startsWith('info ') && line.includes(' pv ')) this.#info(line);
      else if (line.startsWith('bestmove')) {
        const job = this.job;
        this.job = null;
        const lines = job.lines.filter(Boolean);
        const best = line.split(/\s+/)[1];
        if (best && best !== '(none)' && lines[0] && lines[0].move !== best) {
          const at = lines.findIndex((l) => l.move === best);
          if (at > 0) lines.unshift(...lines.splice(at, 1));
        }
        job.done({ engine: this.name, best: best === '(none)' ? null : best, lines, depth: lines[0]?.depth || 0 });
      }
    }
    this.waiters = this.waiters.filter((w) => {
      if (!line.startsWith(w.token)) return true;
      w.resolve(line);
      return false;
    });
  }

  #info(line) {
    const t = line.split(/\s+/), v = {};
    for (let i = 1; i < t.length; i++) {
      if (t[i] === 'depth' || t[i] === 'multipv' || t[i] === 'nodes' || t[i] === 'nps') v[t[i]] = +t[++i];
      else if (t[i] === 'score') { v[t[i + 1]] = +t[i + 2]; i += 2; }
      else if (t[i] === 'lowerbound' || t[i] === 'upperbound') return;
      else if (t[i] === 'pv') { v.pv = t.slice(i + 1); break; }
    }
    if (!v.pv?.length) return;
    v.move = v.pv[0];
    this.job.lines[(v.multipv || 1) - 1] = v;
    if ((v.multipv || 1) === 1) this.job.onInfo?.(v);
  }

  #wait(token, ms = 60000) {
    return new Promise((resolve, reject) => {
      if (this.closed) { reject(new Error(`${this.name} stopped`)); return; }
      const timer = setTimeout(() => reject(new Error(`${this.name} did not answer`)), ms);
      this.waiters.push({ token, resolve: (l) => { clearTimeout(timer); resolve(l); }, fail: (e) => { clearTimeout(timer); reject(e); } });
    });
  }

  async start(options = {}) {
    const ok = this.#wait('uciok');
    this.io.send('uci');
    await ok;
    for (const [k, v] of Object.entries(options)) this.io.send(`setoption name ${k} value ${v}`);
    const ready = this.#wait('readyok');
    this.io.send('isready');
    await ready;
    return this;
  }

  // One search at a time; a later call waits for the earlier one to end.
  search(opts) {
    const run = () => this.#search(opts);
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  #search({ fen, movetime = 1000, multipv = 1, moves = null, onInfo = null }) {
    return new Promise((resolve, reject) => {
      if (this.closed) { reject(new Error(`${this.name} was closed`)); return; }
      if (multipv !== this.multipv) {
        this.io.send(`setoption name MultiPV value ${multipv}`);
        this.multipv = multipv;
      }
      const timer = setTimeout(() => {
        this.job = null;
        reject(new Error(`${this.name} did not finish`));
      }, movetime + 5000);
      this.job = { lines: [], onInfo, done: (r) => { clearTimeout(timer); resolve(r); }, fail: (e) => { clearTimeout(timer); reject(e); } };
      this.io.send(`position fen ${fen}`);
      this.io.send(`go movetime ${Math.round(movetime)}${moves ? ` searchmoves ${moves.join(' ')}` : ''}`);
    });
  }

  stop() { if (this.job) this.io.send('stop'); }

  // Whoever still waits for this engine is told at once.
  #end(how) {
    this.closed = true;
    const e = new Error(`${this.name} ${how}`), job = this.job, l = this.waiters;
    this.job = null; this.waiters = [];
    job?.fail(e);
    l.forEach((w) => w.fail(e));
  }

  close() {
    if (!this.closed) {
      this.#end('was closed');
      try { this.io.send('quit'); } catch { /* already gone */ }
    }
    return this.io.close();
  }
}
