// Decides which card to show next. Pure functions, no DOM.
//
// A card is (person, direction). direction 'face' = see face, recall name.
// direction 'name' = see name, recall face.
//
// weight = importance × weakness × overdue × novelty × eventBoost

import { cardKey, cardStats, groupByCard, hoursSince } from './stats.js';

export const IMPORTANCE_MULT = [1, 2, 4, 8];
export const NOVELTY_MULT = 3;
export const NOVELTY_ATTEMPTS = 3;
export const EVENT_BOOST_MULT = 3;
export const AVOID_RECENT = 3;

export function isBoostActive(tag, now) {
  if (!tag || !tag.boostUntil) return false;
  // boostUntil is a YYYY-MM-DD date; active through the end of that local day.
  const [y, m, d] = tag.boostUntil.split('-').map(Number);
  const end = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
  return now <= end;
}

export function cardWeight(person, direction, stats, tagsByName, now) {
  const importance = IMPORTANCE_MULT[(person.importance && person.importance[direction]) || 0];
  const weakness = stats.ewma === null ? 1 : 1 + 3 * (1 - stats.ewma);
  const h = hoursSince(stats.lastSeen, now);
  const overdue = h === Infinity ? 1 : clamp(h / stats.targetIntervalHours, 0.5, 4);
  const novelty = stats.attempts < NOVELTY_ATTEMPTS ? NOVELTY_MULT : 1;
  const boosted = (person.tags || []).some((t) => isBoostActive(tagsByName.get(t), now));
  const eventBoost = boosted ? EVENT_BOOST_MULT : 1;
  return {
    weight: importance * weakness * overdue * novelty * eventBoost,
    parts: { importance, weakness, overdue, novelty, eventBoost },
  };
}

// Build the weighted card list for a set of people and directions.
export function buildCards({ people, attempts, tags = [], directions, now }) {
  const byCard = groupByCard(attempts);
  const tagsByName = new Map(tags.map((t) => [t.name, t]));
  const cards = [];
  for (const p of people) {
    for (const direction of directions) {
      const stats = cardStats(byCard.get(cardKey(p.id, direction)) || []);
      const { weight, parts } = cardWeight(p, direction, stats, tagsByName, now);
      cards.push({ key: cardKey(p.id, direction), person: p, direction, stats, weight, parts });
    }
  }
  return cards;
}

// Weighted random pick. `recent` is a list of card keys shown most recently (newest last);
// the last AVOID_RECENT of them are excluded when there is anything else to show.
// `exclude` is a Set of keys already done this session (sampling without replacement).
export function pickNext(cards, { recent = [], exclude = new Set(), rng = Math.random } = {}) {
  let pool = cards.filter((c) => !exclude.has(c.key));
  if (!pool.length) return null;
  const avoid = new Set(recent.slice(-AVOID_RECENT));
  // Avoid showing the same person twice in a row, even in a different direction.
  const lastPerson = recent.length ? recent[recent.length - 1].split(':')[0] : null;
  const filtered = pool.filter((c) => !avoid.has(c.key) && c.person.id !== lastPerson);
  if (filtered.length) pool = filtered;
  const total = pool.reduce((s, c) => s + c.weight, 0);
  let r = rng() * total;
  for (const c of pool) {
    r -= c.weight;
    if (r <= 0) return c;
  }
  return pool[pool.length - 1];
}

// Choose multiple-choice distractors: confused-with first, then shared tags, then random.
export function pickDistractors(target, people, confusions, { n = 3, rng = Math.random } = {}) {
  const others = people.filter((p) => p.id !== target.id);
  const chosen = [];
  const take = (p) => {
    if (p && chosen.length < n && !chosen.includes(p)) chosen.push(p);
  };
  const byId = new Map(others.map((p) => [p.id, p]));
  // At most 2 from confusions so the right answer isn't trivially "the one not confused".
  for (const c of confusions.slice(0, 2)) take(byId.get(c.id));
  const targetTags = new Set(target.tags || []);
  const sameTag = shuffle(others.filter((p) => (p.tags || []).some((t) => targetTags.has(t))), rng);
  for (const p of sameTag) {
    if (chosen.length >= Math.min(n, 2 + (confusions.length ? 0 : 1))) break;
    take(p);
  }
  for (const p of shuffle(others, rng)) take(p);
  return chosen;
}

export function shuffle(arr, rng = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function clamp(x, lo, hi) {
  return Math.max(lo, Math.min(hi, x));
}
