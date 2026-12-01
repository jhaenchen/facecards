import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCards, pickNext, pickDistractors, isBoostActive, cardWeight } from '../js/scheduler.js';
import { cardStats } from '../js/stats.js';

const NOW = new Date(2026, 11, 1, 12).getTime();
const HOUR = 3600 * 1000;
const person = (id, extra = {}) => ({ id, name: id, tags: [], importance: { face: 0, name: 0 }, ...extra });
const seeded = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

test('importance multiplies weight per direction', () => {
  const p = person('a', { importance: { face: 3, name: 0 } });
  const s = cardStats([]);
  const face = cardWeight(p, 'face', s, new Map(), NOW).weight;
  const name = cardWeight(p, 'name', s, new Map(), NOW).weight;
  assert.equal(face / name, 8);
});

test('weak cards outweigh strong cards', () => {
  const people = [person('weak'), person('strong')];
  const attempts = [];
  for (let i = 0; i < 5; i++) {
    attempts.push({ personId: 'weak', direction: 'face', grade: 0, at: NOW - 10 * HOUR });
    attempts.push({ personId: 'strong', direction: 'face', grade: 2, at: NOW - 10 * HOUR });
  }
  const cards = buildCards({ people, attempts, directions: ['face'], now: NOW });
  const w = Object.fromEntries(cards.map((c) => [c.person.id, c.weight]));
  assert.ok(w.weak > w.strong * 4, JSON.stringify(w));
});

test('new cards get a novelty boost', () => {
  const people = [person('new'), person('old')];
  const attempts = [0, 1, 2].map((i) => ({ personId: 'old', direction: 'face', grade: 1, at: NOW - 4 * HOUR }));
  const cards = buildCards({ people, attempts, directions: ['face'], now: NOW });
  const w = Object.fromEntries(cards.map((c) => [c.person.id, c.weight]));
  assert.ok(w.new > w.old);
});

test('event boost is active through the end of the day, then expires', () => {
  const tag = { name: 'wedding', boostUntil: '2026-12-01' };
  assert.ok(isBoostActive(tag, NOW));
  assert.ok(!isBoostActive(tag, new Date(2026, 11, 2, 0, 0, 1).getTime()));
  assert.ok(!isBoostActive({ name: 'x' }, NOW));
  const p = person('a', { tags: ['wedding'] });
  const tags = new Map([['wedding', tag]]);
  const s = cardStats([]);
  assert.equal(cardWeight(p, 'face', s, tags, NOW).parts.eventBoost, 3);
});

test('pickNext never repeats the last person and respects exclude', () => {
  const people = ['a', 'b', 'c', 'd', 'e'].map((id) => person(id));
  const cards = buildCards({ people, attempts: [], directions: ['face'], now: NOW });
  const rng = seeded(42);
  const recent = [];
  const done = new Set();
  for (let i = 0; i < 5; i++) {
    const c = pickNext(cards, { recent, exclude: done, rng });
    assert.ok(!recent.slice(-3).includes(c.key));
    assert.ok(!done.has(c.key));
    recent.push(c.key);
    done.add(c.key);
  }
  assert.equal(pickNext(cards, { recent, exclude: done, rng }), null);
});

test('pickNext falls back when everything is recent', () => {
  const cards = buildCards({ people: [person('a')], attempts: [], directions: ['face'], now: NOW });
  assert.equal(pickNext(cards, { recent: ['a:face'] }).key, 'a:face');
});

test('higher weight is picked more often', () => {
  const people = [person('vip', { importance: { face: 3, name: 0 } }), person('meh')];
  const cards = buildCards({ people, attempts: [], directions: ['face'], now: NOW });
  const rng = seeded(7);
  let vip = 0;
  for (let i = 0; i < 2000; i++) if (pickNext(cards, { rng }).person.id === 'vip') vip++;
  assert.ok(vip > 1600 && vip < 1950, String(vip));
});

test('distractors prefer confusions, then shared tags', () => {
  const target = person('t', { tags: ['work'] });
  const people = [target, person('conf'), person('cow', { tags: ['work'] }), person('r1'), person('r2'), person('r3')];
  const d = pickDistractors(target, people, [{ id: 'conf', count: 3 }], { rng: seeded(1) });
  assert.equal(d.length, 3);
  assert.equal(d[0].id, 'conf');
  assert.ok(d.some((p) => p.id === 'cow'));
  assert.ok(!d.includes(target));
});

test('distractors cope with tiny libraries', () => {
  const target = person('t');
  assert.equal(pickDistractors(target, [target, person('x')], []).length, 1);
});
