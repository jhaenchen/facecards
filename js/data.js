// Loads the whole library. Libraries are small (people you know), so loading
// everything up front keeps the views simple.

import { store, uid } from './db.js';
import { normalizeTag } from './fuzzy.js';

export async function loadAll() {
  const [people, attempts, tags] = await Promise.all([store.list('people'), store.list('attempts'), store.list('tags')]);
  people.sort((a, b) => a.name.localeCompare(b.name));
  return { people, attempts, tags, tagNames: allTagNames(people, tags) };
}

// Tags in use by anyone, plus tags that only exist for their event boost.
export function allTagNames(people, tags = []) {
  const set = new Set(tags.map((t) => t.name));
  for (const p of people) for (const t of p.tags || []) set.add(t);
  return [...set].sort();
}

export function filterByTags(people, selected) {
  if (!selected || !selected.size) return people;
  return people.filter((p) => (p.tags || []).some((t) => selected.has(t)));
}

export async function recordAttempt(a) {
  const row = { id: uid(), at: Date.now(), ...a };
  await store.put('attempts', row);
  return row;
}

export async function setImportance(person, direction, value) {
  person.importance = { face: 0, name: 0, ...person.importance, [direction]: value };
  await store.put('people', person);
}

export async function setTagBoost(name, boostUntil) {
  name = normalizeTag(name);
  if (boostUntil) await store.put('tags', { name, boostUntil });
  else await store.delete('tags', name);
}
