// Self-check for game rules: node test.mjs
import assert from 'node:assert/strict';
import { Game, TYPES, W, H, MAX_RESETS } from './game.js';

// 7-bag: each run of 7 pieces holds every type once
{
  const g = new Game('marathon');
  const seq = [g.cur.type, ...g.next(13)];
  for (const bag of [seq.slice(0, 7), seq.slice(7, 14)]) assert.deepEqual([...bag].sort(), [...TYPES].sort());
}

const empty = () => Array.from({ length: H }, () => Array(W).fill(null));

// SRS: T against left wall kicks right on R -> 2
{
  const g = new Game('marathon');
  g.board = empty();
  g.cur = { type: 'T', rot: 1, x: -1, y: 10 };
  assert.ok(g.fits(g.cur));
  assert.ok(g.rotate(1));
  assert.deepEqual([g.cur.rot, g.cur.x], [2, 0]);
}

// SRS: vertical I against left wall kicks +2 on R -> 2
{
  const g = new Game('marathon');
  g.board = empty();
  g.cur = { type: 'I', rot: 1, x: -2, y: 10 };
  assert.ok(g.fits(g.cur));
  assert.ok(g.rotate(1));
  assert.deepEqual([g.cur.rot, g.cur.x], [2, 0]);
}

// T-spin double, then back-to-back T-spin double with combo
function tsdBoard() {
  const b = empty();
  b[19][3] = 'G'; // overhang
  for (let x = 0; x < W; x++) {
    if (x < 3 || x > 5) b[20][x] = 'G';
    if (x !== 4) b[21][x] = 'G';
  }
  return b;
}
{
  const g = new Game('marathon');
  g.board = tsdBoard();
  g.cur = { type: 'T', rot: 2, x: 3, y: 19 };
  g.lastRotate = true;
  g.lastKick = 0;
  assert.equal(g.tspin(), 'full');
  g.lock();
  assert.equal(g.lines, 2);
  assert.equal(g.score, 1200);
  assert.ok(g.b2b);

  g.board = tsdBoard();
  g.cur = { type: 'T', rot: 2, x: 3, y: 19 };
  g.lastRotate = true;
  g.lastKick = 0;
  g.lock();
  assert.equal(g.score, 1200 + 1800 + 50); // B2B ×1.5 + combo 1
}

// No T-spin when last action was not a rotation
{
  const g = new Game('marathon');
  g.board = tsdBoard();
  g.cur = { type: 'T', rot: 2, x: 3, y: 19 };
  g.lastRotate = false;
  assert.equal(g.tspin(), null);
}

// Lock delay: moves reset it at most MAX_RESETS times, then the piece locks
{
  const g = new Game('marathon');
  g.board = empty();
  g.cur = { type: 'T', rot: 0, x: 3, y: H - 2 };
  g.lowestY = g.cur.y;
  const before = g.pieces;
  for (let i = 0; i <= MAX_RESETS; i++) {
    g.tick(400);
    assert.equal(g.pieces, before, `locked too early at move ${i}`);
    g.move(i % 2 ? 1 : -1);
  }
  g.tick(1);
  assert.equal(g.pieces, before + 1);
}

// Sprint ends at 40 lines, Ultra ends at 2:00
{
  const g = new Game('sprint');
  g.lines = 39;
  g.board = empty();
  for (let x = 0; x < W; x++) if (x < 3 || x > 6) g.board[H - 1][x] = 'G';
  g.cur = { type: 'I', rot: 0, x: 3, y: H - 2 };
  g.lock();
  assert.ok(g.over && g.won);

  const u = new Game('ultra');
  u.tick(120000);
  assert.ok(u.over && u.won);
}

// Dig mode starts with garbage and adds rows over time
{
  const g = new Game('dig');
  const count = () => g.board.filter((r) => r.includes('G')).length;
  assert.equal(count(), 4);
  g.tick(6000);
  assert.ok(count() >= 5 || g.pieces > 0);
}

console.log('all tests passed');
