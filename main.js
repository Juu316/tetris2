import { Game, W, H, HIDDEN, SHAPES, SPRINT_LINES, ULTRA_MS } from './game.js';

const CELL = 30;
const COLORS = { I: '#2fd8f0', J: '#3d6bff', L: '#ff8a1f', O: '#ffd21f', S: '#3fd15e', T: '#b14dff', Z: '#ff3d55', G: '#5b6480' };
const MODE_NAMES = { ultra: 'Ultra', sprint: 'Sprint', marathon: 'Marathon', dig: 'Dig' };
const ACTIONS = { left: 'Move left', right: 'Move right', soft: 'Soft drop', hard: 'Hard drop', cw: 'Rotate right', ccw: 'Rotate left', hold: 'Hold', pause: 'Pause', restart: 'Restart' };
const DEFAULT_KEYS = {
  left: ['ArrowLeft'], right: ['ArrowRight'], soft: ['ArrowDown'], hard: ['Space'],
  cw: ['ArrowUp', 'KeyX'], ccw: ['KeyZ', 'ControlLeft', 'ControlRight'],
  hold: ['KeyC', 'ShiftLeft', 'ShiftRight'], pause: ['Escape', 'KeyP'], restart: ['KeyR'],
};

const $ = (id) => document.getElementById(id);
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

const settings = { das: 133, arr: 33, sound: true, ...load('minodrop.settings', {}) };
settings.keys = { ...DEFAULT_KEYS, ...settings.keys };
const best = load('minodrop.best', {});

const board = $('board').getContext('2d');
const holdCtx = $('hold').getContext('2d');
const nextCtx = $('next').getContext('2d');

let game = null;
let mode = 'ultra';
let state = 'menu'; // menu | play | pause | over | settings
let settingsFrom = 'menu';

// ---------- audio: short synthesized blips ----------
let audio;
function tone(freq, dur = 0.06, type = 'square', vol = 0.06, slide = 0) {
  if (!settings.sound) return;
  audio ??= new AudioContext();
  const t = audio.currentTime;
  const o = audio.createOscillator();
  const g = audio.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(audio.destination);
  o.start(t);
  o.stop(t + dur);
}
const SFX = {
  move: () => tone(420, 0.03, 'square', 0.025),
  rotate: () => tone(620, 0.04, 'triangle', 0.05),
  hold: () => tone(300, 0.08, 'triangle', 0.06, 1.5),
  harddrop: () => tone(160, 0.08, 'sawtooth', 0.05, 0.5),
  lock: () => tone(220, 0.05, 'triangle', 0.04),
  clear: () => tone(520, 0.15, 'square', 0.05, 1.6),
  quad: () => { tone(520, 0.12, 'square', 0.06, 1.5); setTimeout(() => tone(780, 0.2, 'square', 0.06, 1.5), 90); },
  tspin: () => { tone(660, 0.1, 'triangle', 0.08, 1.3); setTimeout(() => tone(990, 0.18, 'triangle', 0.08, 1.3), 80); },
  combo: () => {},
  b2b: () => {},
  levelup: () => tone(880, 0.25, 'triangle', 0.07, 1.5),
  garbage: () => tone(110, 0.1, 'sawtooth', 0.04),
  over: () => tone(330, 0.6, 'sawtooth', 0.06, 0.3),
};

// ---------- drawing ----------
function cell(ctx, x, y, color, size = CELL) {
  const px = x * size, py = y * size;
  ctx.fillStyle = color;
  ctx.fillRect(px, py, size, size);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fillRect(px, py, size, size * 0.15);
  ctx.fillRect(px, py, size * 0.15, size);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(px, py + size * 0.85, size, size * 0.15);
  ctx.fillRect(px + size * 0.85, py, size * 0.15, size);
}

// canvas shows one buffer row above the visible field so spawning pieces show
const TOP = HIDDEN - 1;

function drawBoard() {
  const ctx = board;
  ctx.clearRect(0, 0, W * CELL, (H - TOP) * CELL);
  ctx.fillStyle = '#0c1226';
  ctx.fillRect(0, CELL, W * CELL, (H - HIDDEN) * CELL);
  ctx.strokeStyle = 'rgba(120,140,220,0.08)';
  for (let x = 1; x < W; x++) { ctx.beginPath(); ctx.moveTo(x * CELL, CELL); ctx.lineTo(x * CELL, (H - TOP) * CELL); ctx.stroke(); }
  for (let y = 2; y < H - TOP; y++) { ctx.beginPath(); ctx.moveTo(0, y * CELL); ctx.lineTo(W * CELL, y * CELL); ctx.stroke(); }
  if (!game) return;
  for (let y = TOP; y < H; y++) for (let x = 0; x < W; x++) if (game.board[y][x]) cell(ctx, x, y - TOP, COLORS[game.board[y][x]]);
  if (game.over) return;
  const gy = game.ghostY();
  ctx.strokeStyle = COLORS[game.cur.type];
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.5;
  for (const [x, y] of game.cells({ ...game.cur, y: gy })) if (y >= TOP) ctx.strokeRect(x * CELL + 2, (y - TOP) * CELL + 2, CELL - 4, CELL - 4);
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;
  // fade the piece a little as lock delay runs out
  ctx.globalAlpha = 1 - Math.min(game.lockTimer / 500, 1) * 0.35;
  for (const [x, y] of game.cells()) if (y >= TOP) cell(ctx, x, y - TOP, COLORS[game.cur.type]);
  ctx.globalAlpha = 1;
}

function drawMini(ctx, type, ox, oy, size, dim) {
  const cells = SHAPES[type][0];
  const xs = cells.map((c) => c[0]), ys = cells.map((c) => c[1]);
  const w = Math.max(...xs) - Math.min(...xs) + 1, h = Math.max(...ys) - Math.min(...ys) + 1;
  const sx = ox + (4 - w) * size / 2 - Math.min(...xs) * size, sy = oy + (2 - h) * size / 2 - Math.min(...ys) * size;
  ctx.globalAlpha = dim ? 0.35 : 1;
  ctx.save();
  ctx.translate(sx, sy);
  for (const [x, y] of cells) cell(ctx, x, y, COLORS[type], size);
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawSide() {
  holdCtx.clearRect(0, 0, 120, 80);
  nextCtx.clearRect(0, 0, 120, 360);
  if (!game) return;
  if (game.hold) drawMini(holdCtx, game.hold, 4, 16, 22, game.holdUsed);
  game.next(5).forEach((t, i) => drawMini(nextCtx, t, 4, 8 + i * 70, i ? 20 : 24, false));
}

const fmtTime = (ms) => {
  const m = Math.floor(ms / 60000), s = (ms % 60000) / 1000;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
};

function bestText(m) {
  const b = best[m];
  if (b == null) return '-';
  return m === 'sprint' ? fmtTime(b) : m === 'dig' ? `${b} lines` : b.toLocaleString();
}

function drawStats() {
  $('s-mode').textContent = MODE_NAMES[mode];
  $('s-score').textContent = game ? game.score.toLocaleString() : 0;
  $('s-lines').textContent = game ? (mode === 'sprint' ? `${game.lines}/${SPRINT_LINES}` : game.lines) : 0;
  $('s-level').textContent = game ? game.level : 1;
  $('s-time').textContent = game ? fmtTime(mode === 'ultra' ? ULTRA_MS - game.time : game.time) : '0:00.00';
  $('s-best').textContent = bestText(mode);
}

function callout(type, text) {
  const el = document.createElement('div');
  el.className = `callout ${type}`;
  el.textContent = text;
  $('callouts').append(el);
  el.addEventListener('animationend', () => el.remove());
}

// ---------- screens ----------
function show(name) {
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('show', s.id === `screen-${name}`);
  $('overlay').classList.toggle('show', !!name);
  document.querySelector(`#screen-${name} button`)?.focus();
}

function menu() {
  state = 'menu';
  for (const el of document.querySelectorAll('[data-best]')) {
    const m = el.dataset.best;
    el.textContent = best[m] == null ? '' : `Best: ${bestText(m)}`;
  }
  show('menu');
}

function start(m = mode) {
  mode = m;
  game = new Game(mode);
  held.clear();
  dir = 0;
  $('callouts').replaceChildren();
  state = 'play';
  show(null);
}

function finish() {
  state = 'over';
  const g = game;
  let result, better = false;
  if (mode === 'sprint') {
    result = g.won ? `Time ${fmtTime(g.time)}` : `Topped out at ${g.lines} lines`;
    if (g.won && (best.sprint == null || g.time < best.sprint)) { best.sprint = Math.round(g.time); better = true; }
  } else if (mode === 'dig') {
    result = `${g.lines} lines in ${fmtTime(g.time)}`;
    if (best.dig == null || g.lines > best.dig) { best.dig = g.lines; better = true; }
  } else {
    result = `Score ${g.score.toLocaleString()}`;
    if (best[mode] == null || g.score > best[mode]) { best[mode] = g.score; better = true; }
  }
  save('minodrop.best', best);
  $('over-title').textContent = g.won ? (mode === 'ultra' ? "Time's up" : 'Finished!') : 'Game over';
  $('over-result').textContent = result;
  $('over-best').textContent = better ? 'New personal best!' : `Best: ${bestText(mode)}`;
  show('over');
}

function pause() {
  if (state === 'play') { state = 'pause'; show('pause'); }
  else if (state === 'pause') { state = 'play'; show(null); }
}

// ---------- input ----------
const held = new Set();
let dir = 0, dasT = 0, arrT = 0;
let waitingKey = null;

function actionFor(code) {
  for (const [a, codes] of Object.entries(settings.keys)) if (codes.includes(code)) return a;
  return null;
}

addEventListener('keydown', (e) => {
  if (waitingKey) {
    e.preventDefault();
    if (e.code !== 'Escape') settings.keys[waitingKey] = [e.code];
    waitingKey = null;
    save('minodrop.settings', settings);
    renderKeys();
    return;
  }
  const a = actionFor(e.code);
  if (!a) return;
  if (state === 'play' || a === 'pause') e.preventDefault();
  if (e.repeat) return;
  if (a === 'pause') {
    if (state === 'settings') closeSettings();
    else pause();
    return;
  }
  if (a === 'restart' && (state === 'play' || state === 'over' || state === 'pause')) return start();
  if (state !== 'play') return;
  held.add(a);
  if (a === 'left' || a === 'right') { dir = a === 'left' ? -1 : 1; dasT = 0; arrT = 0; game.move(dir); }
  else if (a === 'cw') game.rotate(1);
  else if (a === 'ccw') game.rotate(-1);
  else if (a === 'hard') game.hardDrop();
  else if (a === 'hold') game.doHold();
});

addEventListener('keyup', (e) => {
  const a = actionFor(e.code);
  if (!a) return;
  held.delete(a);
  if ((a === 'left' && dir === -1) || (a === 'right' && dir === 1)) {
    // fall back to the other direction if it is still held
    dir = held.has('left') ? -1 : held.has('right') ? 1 : 0;
    dasT = 0; arrT = 0;
  }
});

addEventListener('blur', () => { held.clear(); dir = 0; if (state === 'play') pause(); });

function handleDas(dt) {
  if (!dir) return;
  dasT += dt;
  if (dasT < settings.das) return;
  if (settings.arr === 0) { while (game.move(dir)); return; }
  arrT += dt;
  while (arrT >= settings.arr) { arrT -= settings.arr; if (!game.move(dir)) { arrT = 0; break; } }
}

// ---------- loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(now - last, 100);
  last = now;
  if (state === 'play') {
    handleDas(dt);
    game.tick(dt, held.has('soft'));
  }
  if (game) {
    for (const ev of game.events.splice(0)) {
      SFX[ev.type]?.();
      if (ev.text) callout(ev.type, ev.text);
    }
    if (game.over && state === 'play') finish();
  }
  drawBoard();
  drawSide();
  drawStats();
  requestAnimationFrame(frame);
}

// ---------- settings ----------
function renderKeys() {
  const box = $('keys');
  box.replaceChildren();
  for (const [a, label] of Object.entries(ACTIONS)) {
    const name = document.createElement('span');
    name.textContent = label;
    const btn = document.createElement('button');
    btn.textContent = waitingKey === a ? 'Press key…' : settings.keys[a].map((c) => c.replace(/^(Key|Arrow|Digit)/, '')).join(' / ');
    btn.className = waitingKey === a ? 'wait' : '';
    btn.addEventListener('click', () => { waitingKey = a; renderKeys(); });
    box.append(name, btn);
  }
}

function openSettings() {
  settingsFrom = state;
  state = 'settings';
  $('das').value = settings.das;
  $('arr').value = settings.arr;
  $('das-out').value = settings.das;
  $('arr-out').value = settings.arr;
  $('sound').checked = settings.sound;
  renderKeys();
  show('settings');
}

function closeSettings() {
  waitingKey = null;
  save('minodrop.settings', settings);
  if (settingsFrom === 'pause') { state = 'pause'; show('pause'); } else menu();
}

for (const id of ['das', 'arr']) {
  $(id).addEventListener('input', (e) => { settings[id] = +e.target.value; $(`${id}-out`).value = settings[id]; });
}
$('sound').addEventListener('change', (e) => { settings.sound = e.target.checked; });
$('reset-keys').addEventListener('click', () => { settings.keys = structuredClone(DEFAULT_KEYS); save('minodrop.settings', settings); renderKeys(); });
$('open-settings').addEventListener('click', openSettings);
$('close-settings').addEventListener('click', closeSettings);
for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => start(b.dataset.mode));
$('resume').addEventListener('click', pause);
$('pause-menu').addEventListener('click', menu);
$('again').addEventListener('click', () => start());
$('over-menu').addEventListener('click', menu);

menu();
requestAnimationFrame(frame);
