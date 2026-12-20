import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggest, normalizeTag, nearDuplicate, score } from '../js/fuzzy.js';

const tags = ['work', 'gym', 'church', 'college friends', 'wedding guests', 'book club'];

test('normalizes case and whitespace', () => {
  assert.equal(normalizeTag('  Gym  '), 'gym');
  assert.equal(normalizeTag('Book   Club'), 'book club');
});

test('prefix beats substring', () => {
  assert.deepEqual(suggest('c', tags).slice(0, 2), ['church', 'college friends']);
  assert.equal(suggest('club', tags)[0], 'book club');
});

test('typos still match', () => {
  assert.ok(suggest('wrk', tags).includes('work'));
  assert.ok(suggest('colege', tags).includes('college friends'));
  assert.ok(suggest('weding', tags).includes('wedding guests'));
});

test('unrelated query matches nothing', () => {
  assert.deepEqual(suggest('zzzz', tags), []);
  assert.equal(score('', 'work'), null);
});

test('near-duplicate detection', () => {
  assert.equal(nearDuplicate('wrok', tags), 'work');
  assert.equal(nearDuplicate('work', tags), null);
  assert.equal(nearDuplicate('neighbors', tags), null);
});

test('the start of a later word scores as a word-start match', () => {
  assert.equal(score('indiana', "emma's indiana family"), 2);
  assert.equal(score('ana', "emma's indiana family"), 3);
});
