import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardStats, confusionPairs, confusedWith, dailyActivity, targetInterval } from '../js/stats.js';

const h = (grades) => grades.map((grade, i) => ({ personId: 'p', direction: 'face', grade, at: i * 1000 }));

test('empty history', () => {
  const s = cardStats([]);
  assert.equal(s.attempts, 0);
  assert.equal(s.ewma, null);
  assert.equal(s.accuracy, null);
  assert.equal(s.lastSeen, null);
});

test('ewma, accuracy, streak', () => {
  const s = cardStats(h([0, 2, 2]));
  // 0 -> 0.3 -> 0.51
  assert.ok(Math.abs(s.ewma - 0.51) < 1e-9);
  assert.equal(s.accuracy, 2 / 3);
  assert.equal(s.streak, 2);
  assert.deepEqual(s.recent, [0, 2, 2]);
});

test('shaky breaks the streak and counts half', () => {
  const s = cardStats(h([2, 2, 1]));
  assert.equal(s.streak, 0);
  assert.equal(s.accuracy, 2.5 / 3);
});

test('interval doubles and caps', () => {
  assert.equal(targetInterval(0), 4);
  assert.equal(targetInterval(3), 32);
  assert.equal(targetInterval(20), 24 * 60);
});

test('confusion pairs are symmetric', () => {
  const attempts = [
    { personId: 'a', chosenId: 'b' },
    { personId: 'b', chosenId: 'a' },
    { personId: 'a', chosenId: 'c' },
    { personId: 'a', chosenId: 'a' },
    { personId: 'a' },
  ];
  const pairs = confusionPairs(attempts);
  assert.deepEqual(pairs[0], { a: 'a', b: 'b', count: 2 });
  assert.equal(pairs.length, 2);
  assert.deepEqual(confusedWith('b', pairs), [{ id: 'a', count: 2 }]);
});

test('daily activity buckets', () => {
  const now = new Date(2026, 11, 1, 12).getTime();
  const day = 24 * 3600 * 1000;
  const out = dailyActivity([{ at: now }, { at: now - day }, { at: now - day }, { at: now - 40 * day }], now, 7);
  assert.equal(out.length, 7);
  assert.equal(out[6], 1);
  assert.equal(out[5], 2);
});
