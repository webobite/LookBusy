import { test } from 'node:test';
import assert from 'node:assert/strict';
import { badgeText, durationFor } from '../dist/src/constants.js';
import { MAX_PENDING_LOGS, dequeue, enqueue, isRetryable } from '../dist/src/queue.js';

const session = (startedAt, type = 'focus') => ({ type, task: 't', description: '', streak: 1, startedAt, endedAt: startedAt + 1 });

test('enqueue keeps the newest sessions up to the limit', () => {
  let q = [];
  for (let i = 0; i < MAX_PENDING_LOGS + 5; i++) q = enqueue(q, session(i));
  assert.equal(q.length, MAX_PENDING_LOGS);
  assert.equal(q[0].startedAt, 5);
  assert.equal(q.at(-1).startedAt, MAX_PENDING_LOGS + 4);
});

test('dequeue removes only the matching session', () => {
  const q = [session(1), session(1, 'shortBreak'), session(2)];
  assert.deepEqual(dequeue(q, session(1)).map((s) => [s.startedAt, s.type]), [[1, 'shortBreak'], [2, 'focus']]);
});

test('only a 400 is treated as permanent', () => {
  for (const status of [0, 401, 403, 404, 409, 429, 500, 502, 503]) assert.ok(isRetryable(status), String(status));
  assert.equal(isRetryable(400), false);
});

test('durationFor uses custom minutes and falls back to the defaults', () => {
  assert.equal(durationFor('focus'), 25 * 60_000);
  assert.equal(durationFor('focus', { focus: 50 }), 50 * 60_000);
  assert.equal(durationFor('longBreak', { focus: 50 }), 15 * 60_000);
});

test('badge shows minutes left while running and a pause sign while paused', () => {
  const now = 1_000_000;
  assert.equal(badgeText({ status: 'idle', endsAt: null, remainingMs: 0 }, now), '');
  assert.equal(badgeText({ status: 'paused', endsAt: null, remainingMs: 1 }, now), '||');
  assert.equal(badgeText({ status: 'running', endsAt: now + 25 * 60_000, remainingMs: 0 }, now), '25m');
  assert.equal(badgeText({ status: 'running', endsAt: now + 61_000, remainingMs: 0 }, now), '2m');
  assert.equal(badgeText({ status: 'running', endsAt: now - 5, remainingMs: 0 }, now), '1m');
});
