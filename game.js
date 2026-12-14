// Minodrop core rules: pure logic, no DOM. Guideline-style: SRS, 7-bag, hold, lock delay, T-spins.

export const W = 10;
export const H = 22; // rows 0-1 are hidden above the visible 20
export const HIDDEN = 2;
export const TYPES = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'];
export const LOCK_DELAY = 500;
export const MAX_RESETS = 15;
export const ULTRA_MS = 120000;
export const SPRINT_LINES = 40;

const BASE = {
  I: [[0, 1], [1, 1], [2, 1], [3, 1]],
  J: [[0, 0], [0, 1], [1, 1], [2, 1]],
  L: [[2, 0], [0, 1], [1, 1], [2, 1]],
  O: [[1, 0], [2, 0], [1, 1], [2, 1]],
  S: [[1, 0], [2, 0], [0, 1], [1, 1]],
  T: [[1, 0], [0, 1], [1, 1], [2, 1]],
  Z: [[0, 0], [1, 0], [1, 1], [2, 1]],
};

// SHAPES[type][rot] = cells; clockwise rotation inside an n×n box
export const SHAPES = {};
for (const t of TYPES) {
  const n = t === 'I' ? 4 : 3;
  const rots = [BASE[t]];
  for (let r = 1; r < 4; r++) rots.push(rots[r - 1].map(([x, y]) => [n - 1 - y, x]));
  SHAPES[t] = t === 'O' ? [BASE.O, BASE.O, BASE.O, BASE.O] : rots;
}

// SRS kick tables in the usual y-up notation; converted to y-down when applied
const KICKS = {
  '0>1': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '1>0': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '1>2': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '2>1': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '2>3': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '3>2': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '3>0': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '0>3': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
};
const KICKS_I = {
  '0>1': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '1>0': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '1>2': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  '2>1': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '2>3': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '3>2': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '3>0': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '0>3': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
};

// Guideline gravity: seconds per row = (0.8 - (L-1)*0.007)^(L-1)
export const gravityMs = (level) => Math.pow(0.8 - (level - 1) * 0.007, level - 1) * 1000;

const CLEAR_NAMES = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'QUAD'];

export class Game {
  constructor(mode = 'marathon', rng = Math.random) {
    this.mode = mode;
    this.rng = rng;
    this.board = Array.from({ length: H }, () => Array(W).fill(null));
    this.queue = [];
    this.hold = null;
    this.holdUsed = false;
    this.score = 0;
    this.lines = 0;
    this.level = 1;
    this.combo = -1;
    this.b2b = false;
    this.time = 0;
    this.pieces = 0;
    this.over = false;
    this.won = false;
    this.events = [];
    this.fall = 0;
    this.digTimer = 0;
    if (mode === 'dig') for (let i = 0; i < 4; i++) this.addGarbage();
    this.spawn();
  }

  emit(type, text) { this.events.push({ type, text }); }

  refill() {
    while (this.queue.length < 7) {
      const bag = [...TYPES];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
      this.queue.push(...bag);
    }
  }

  next(n = 5) { this.refill(); return this.queue.slice(0, n); }

  cells(p = this.cur) { return SHAPES[p.type][p.rot].map(([x, y]) => [p.x + x, p.y + y]); }

  fits(p) {
    return this.cells(p).every(([x, y]) => x >= 0 && x < W && y < H && (y < 0 || !this.board[y][x]));
  }

  spawn(type) {
    this.refill();
    if (!type) type = this.queue.shift();
    this.cur = { type, rot: 0, x: 3, y: 0 };
    this.lockTimer = 0;
    this.resets = 0;
    this.lowestY = 0;
    this.lastRotate = false;
    this.lastKick = 0;
    this.fall = 0;
    if (!this.fits(this.cur)) return this.end(); // block out
    this.tryMove(0, 1, true); // Guideline: drop one row right after spawn
    this.lowestY = this.cur.y;
  }

  grounded() { return !this.fits({ ...this.cur, y: this.cur.y + 1 }); }

  // move or rotate succeeded: give the lock delay back, at most MAX_RESETS times per row reached
  afterShift() {
    if (this.cur.y > this.lowestY) { this.lowestY = this.cur.y; this.resets = 0; }
    if (this.lockTimer > 0 || this.grounded()) { this.lockTimer = 0; this.resets++; }
  }

  tryMove(dx, dy, silent = false) {
    if (this.over) return false;
    const p = { ...this.cur, x: this.cur.x + dx, y: this.cur.y + dy };
    if (!this.fits(p)) return false;
    this.cur = p;
    if (dx) { this.lastRotate = false; if (!silent) this.emit('move'); this.afterShift(); }
    if (dy) { this.lastRotate = false; if (this.cur.y > this.lowestY) { this.lowestY = this.cur.y; this.resets = 0; } }
    return true;
  }

  move(dir) { return this.tryMove(dir, 0); }

  rotate(dir) { // dir: 1 = clockwise, -1 = counter-clockwise
    if (this.over || this.cur.type === 'O') return false;
    const from = this.cur.rot;
    const to = (from + dir + 4) % 4;
    const table = this.cur.type === 'I' ? KICKS_I : KICKS;
    const kicks = table[`${from}>${to}`];
    for (let i = 0; i < kicks.length; i++) {
      const [kx, ky] = kicks[i];
      const p = { ...this.cur, rot: to, x: this.cur.x + kx, y: this.cur.y - ky };
      if (this.fits(p)) {
        this.cur = p;
        this.lastRotate = true;
        this.lastKick = i;
        this.emit('rotate');
        this.afterShift();
        return true;
      }
    }
    return false;
  }

  ghostY() {
    let y = this.cur.y;
    while (this.fits({ ...this.cur, y: y + 1 })) y++;
    return y;
  }

  softStep() {
    if (this.tryMove(0, 1)) { this.score += 1; return true; }
    return false;
  }

  hardDrop() {
    if (this.over) return;
    const y = this.ghostY();
    const dist = y - this.cur.y;
    if (dist > 0) { this.cur.y = y; this.lastRotate = false; }
    this.score += 2 * dist;
    this.emit('harddrop');
    this.lock();
  }

  doHold() {
    if (this.over || this.holdUsed) return;
    const t = this.cur.type;
    const swap = this.hold;
    this.hold = t;
    this.holdUsed = true;
    this.emit('hold');
    this.spawn(swap || undefined);
  }

  tspin() { // 3-corner rule; 'full', 'mini' or null
    const p = this.cur;
    if (p.type !== 'T' || !this.lastRotate) return null;
    const filled = (x, y) => x < 0 || x >= W || y >= H || (y >= 0 && !!this.board[y][x]);
    const c = [[p.x, p.y], [p.x + 2, p.y], [p.x + 2, p.y + 2], [p.x, p.y + 2]].map(([x, y]) => filled(x, y));
    // corners clockwise from top-left; the two "front" corners sit on the pointing side
    if (c.filter(Boolean).length < 3) return null;
    const front = [[0, 1], [1, 2], [2, 3], [3, 0]][p.rot];
    return (c[front[0]] && c[front[1]]) || this.lastKick === 4 ? 'full' : 'mini';
  }

  lock() {
    const spin = this.tspin();
    const cells = this.cells();
    for (const [x, y] of cells) if (y >= 0) this.board[y][x] = this.cur.type;
    this.pieces++;
    if (cells.every(([, y]) => y < HIDDEN)) return this.end(); // lock out

    const full = [];
    for (let y = 0; y < H; y++) if (this.board[y].every(Boolean)) full.push(y);
    for (const y of full) { this.board.splice(y, 1); this.board.unshift(Array(W).fill(null)); }
    const n = full.length;
    this.scoreClear(n, spin);
    this.emit('lock');
    this.holdUsed = false;
    if (this.mode === 'sprint' && this.lines >= SPRINT_LINES) { this.won = true; return this.end(); }
    this.spawn();
  }

  scoreClear(n, spin) {
    let base = spin === 'full' ? [400, 800, 1200, 1600][n]
      : spin === 'mini' ? [100, 200, 400][n] ?? 400
      : [0, 100, 300, 500, 800][n];
    const label = spin ? `T-SPIN${spin === 'mini' ? ' MINI' : ''}${n ? ' ' + CLEAR_NAMES[n] : ''}` : n === 4 ? 'QUAD' : '';
    if (n > 0) {
      const difficult = n === 4 || !!spin;
      if (difficult && this.b2b) { base *= 1.5; this.emit('b2b', 'BACK-TO-BACK'); }
      this.b2b = difficult;
      this.combo++;
      if (this.combo > 0) { this.score += 50 * this.combo * this.level; this.emit('combo', `COMBO ×${this.combo}`); }
      this.lines += n;
      this.emit(spin ? 'tspin' : n === 4 ? 'quad' : 'clear', label);
      if (this.mode === 'marathon') {
        const lv = Math.min(15, 1 + Math.floor(this.lines / 10));
        if (lv > this.level) { this.level = lv; this.emit('levelup', `LEVEL ${lv}`); }
      }
    } else {
      this.combo = -1;
      if (spin) this.emit('tspin', label);
    }
    this.score += base * this.level;
  }

  addGarbage() {
    if (this.board[0].some(Boolean)) return this.end();
    const gap = Math.floor(this.rng() * W);
    this.board.shift();
    this.board.push(Array.from({ length: W }, (_, x) => (x === gap ? null : 'G')));
    if (this.cur && !this.fits(this.cur)) this.cur.y--;
    this.emit('garbage');
  }

  // dt in ms; soft = soft-drop key held (factor 20)
  tick(dt, soft = false) {
    if (this.over) return;
    this.time += dt;
    if (this.mode === 'ultra' && this.time >= ULTRA_MS) { this.time = ULTRA_MS; this.won = true; return this.end(); }
    if (this.mode === 'dig') {
      this.digTimer += dt;
      const every = Math.max(1500, 6000 - Math.floor(this.time / 30000) * 1000);
      if (this.digTimer >= every) { this.digTimer = 0; this.addGarbage(); if (this.over) return; }
    }
    const g = gravityMs(this.level);
    const interval = soft ? Math.min(g, g / 20) : g;
    this.fall += dt;
    while (this.fall >= interval) {
      this.fall -= interval;
      if (!(soft ? this.softStep() : this.tryMove(0, 1))) { this.fall = 0; break; }
    }
    if (this.grounded()) {
      this.lockTimer += dt;
      if (this.lockTimer >= LOCK_DELAY || this.resets > MAX_RESETS) this.lock();
    } else this.lockTimer = 0;
  }

  end() { this.over = true; this.emit('over'); }
}
