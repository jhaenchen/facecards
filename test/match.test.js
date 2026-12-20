import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, cosine, rankPeople, suggestMatch, resolveClashes } from '../js/match.js';

const opts = { likely: 0.95, maybe: 0.93, margin: 0.02 };

test('normalize scales a vector to unit length', () => {
  const v = normalize([3, 4]);
  assert.ok(Math.abs(v[0] - 0.6) < 1e-6);
  assert.ok(Math.abs(v[1] - 0.8) < 1e-6);
});

test('normalize leaves an all-zero vector at zero instead of dividing by zero', () => {
  assert.deepEqual(Array.from(normalize([0, 0])), [0, 0]);
});

test('cosine is 1 for the same direction, 0 for perpendicular, -1 for opposite', () => {
  assert.equal(cosine([1, 2], [2, 4]), 1);
  assert.equal(cosine([1, 0], [0, 3]), 0);
  assert.equal(cosine([1, 1], [-1, -1]), -1);
});

test('cosine of a zero vector is 0', () => {
  assert.equal(cosine([0, 0], [1, 1]), 0);
});

test('rank people scores each person by their closest photo, best first', () => {
  const ranked = rankPeople([1, 0], [
    { personId: 'ann', vector: [0, 1] },
    { personId: 'ann', vector: [1, 0] },
    { personId: 'bob', vector: [1, 1] },
  ]);
  assert.deepEqual(ranked.map((r) => r.personId), ['ann', 'bob']);
  assert.equal(ranked[0].similarity, 1);
});

test('rank people with an empty gallery is empty', () => {
  assert.deepEqual(rankPeople([1, 0], []), []);
});

test('suggest is likely for a clear best match well above the cutoff', () => {
  const s = suggestMatch([{ personId: 'ann', similarity: 0.97 }, { personId: 'bob', similarity: 0.85 }], opts);
  assert.deepEqual(s, { personId: 'ann', similarity: 0.97, confidence: 'likely', candidates: [] });
});

test('suggest is maybe between the two cutoffs', () => {
  const s = suggestMatch([{ personId: 'ann', similarity: 0.94 }], opts);
  assert.equal(s.confidence, 'maybe');
  assert.equal(s.personId, 'ann');
});

test('suggest nothing below the maybe cutoff', () => {
  assert.equal(suggestMatch([{ personId: 'ann', similarity: 0.92 }], opts), null);
});

test('suggest nothing with nobody to compare against', () => {
  assert.equal(suggestMatch([], opts), null);
});

test('a close runner-up makes it maybe and lists both as candidates', () => {
  const s = suggestMatch([{ personId: 'ann', similarity: 0.97 }, { personId: 'bob', similarity: 0.96 }], opts);
  assert.equal(s.confidence, 'maybe');
  assert.deepEqual(s.candidates, ['ann', 'bob']);
});

test('a runner-up close in score but under the maybe cutoff is not a candidate', () => {
  const s = suggestMatch([{ personId: 'ann', similarity: 0.94 }, { personId: 'bob', similarity: 0.925 }], opts);
  assert.deepEqual(s.candidates, []);
});

test('candidates stop at three', () => {
  const s = suggestMatch(
    [
      { personId: 'ann', similarity: 0.97 },
      { personId: 'bob', similarity: 0.965 },
      { personId: 'cat', similarity: 0.96 },
      { personId: 'dan', similarity: 0.955 },
    ],
    opts,
  );
  assert.deepEqual(s.candidates, ['ann', 'bob', 'cat']);
});

test('two faces suggesting one person: the closer one keeps it and both are flagged', () => {
  const out = resolveClashes([
    { personId: 'ann', similarity: 0.96, confidence: 'likely', candidates: [] },
    null,
    { personId: 'ann', similarity: 0.98, confidence: 'likely', candidates: [] },
  ]);
  assert.equal(out[1], null);
  assert.equal(out[2].prefill, true);
  assert.equal(out[2].confidence, 'likely');
  assert.deepEqual(out[2].clashWith, [0]);
  assert.equal(out[0].prefill, false);
  assert.equal(out[0].confidence, 'maybe');
  assert.deepEqual(out[0].clashWith, [2]);
  assert.deepEqual(out[0].candidates, ['ann']);
});

test('different people on different faces are left alone', () => {
  const out = resolveClashes([
    { personId: 'ann', similarity: 0.96, confidence: 'likely', candidates: [] },
    { personId: 'bob', similarity: 0.94, confidence: 'maybe', candidates: [] },
  ]);
  assert.deepEqual(out.map((s) => [s.personId, s.prefill, s.clashWith.length]), [
    ['ann', true, 0],
    ['bob', true, 0],
  ]);
});

test('a demoted face keeps its other candidates after the clashing person', () => {
  const out = resolveClashes([
    { personId: 'ann', similarity: 0.99, confidence: 'likely', candidates: [] },
    { personId: 'ann', similarity: 0.95, confidence: 'maybe', candidates: ['ann', 'bob'] },
  ]);
  assert.deepEqual(out[1].candidates, ['ann', 'bob']);
  assert.equal(out[1].prefill, false);
});

test('resolving clashes does not change the input suggestions', () => {
  const input = [
    { personId: 'ann', similarity: 0.96, confidence: 'likely', candidates: [] },
    { personId: 'ann', similarity: 0.98, confidence: 'likely', candidates: [] },
  ];
  resolveClashes(input);
  assert.equal(input[0].confidence, 'likely');
  assert.equal(input[0].prefill, undefined);
});
