// Face matching for "Add from photo": compare a face's embedding with the
// embeddings of everyone's stored photos and decide what to suggest.
// Pure functions, no DOM. Embeddings are unit-length arrays of numbers.

// Cosine similarity cutoffs, picked on public-domain portraits of the same
// people taken years apart versus different people. No pair of different people
// reached MAYBE in modern photos (a few did in grainy 1920s scans) and none
// reached LIKELY in either. MARGIN is how close a runner-up must be to count as
// ambiguous, which shows both and drops the confidence to "maybe".
export const LIKELY = 0.95;
export const MAYBE = 0.93;
export const MARGIN = 0.02;
const MAX_CANDIDATES = 3;

export function normalize(v) {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
  const len = Math.sqrt(sum) || 1;
  return Float32Array.from(v, (x) => x / len);
}

export function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

// Everyone with at least one embedded photo, scored by their closest photo, best first.
// gallery: [{personId, vector}], one entry per photo.
export function rankPeople(vector, gallery) {
  const best = new Map();
  for (const { personId, vector: v } of gallery) {
    const s = cosine(vector, v);
    if (!best.has(personId) || s > best.get(personId)) best.set(personId, s);
  }
  return [...best].map(([personId, similarity]) => ({ personId, similarity })).sort((a, b) => b.similarity - a.similarity);
}

// What to suggest for one face, or null. Returns {personId, similarity,
// confidence: 'likely' | 'maybe', candidates}. candidates lists the close
// contenders (best first, including the top one) when the call is ambiguous,
// and is empty otherwise.
export function suggestMatch(ranked, { likely = LIKELY, maybe = MAYBE, margin = MARGIN } = {}) {
  const [top, ...rest] = ranked;
  if (!top || top.similarity < maybe) return null;
  const close = rest.filter((r) => r.similarity >= maybe && top.similarity - r.similarity < margin);
  const ambiguous = close.length > 0;
  return {
    personId: top.personId,
    similarity: top.similarity,
    confidence: top.similarity >= likely && !ambiguous ? 'likely' : 'maybe',
    candidates: ambiguous ? [top, ...close].slice(0, MAX_CANDIDATES).map((r) => r.personId) : [],
  };
}

// One person should only be suggested for one face per photo. When several
// faces point at the same person, the closest keeps the suggestion and the rest
// are demoted to an unselected candidate; all of them get clashWith, the indexes
// of the other faces, so the UI can flag it. Returns a new array, nulls kept.
export function resolveClashes(suggestions) {
  const out = suggestions.map((s) => (s ? { ...s, prefill: true, clashWith: [] } : null));
  const byPerson = new Map();
  out.forEach((s, i) => {
    if (!s) return;
    if (!byPerson.has(s.personId)) byPerson.set(s.personId, []);
    byPerson.get(s.personId).push(i);
  });
  for (const faces of byPerson.values()) {
    if (faces.length < 2) continue;
    const winner = faces.reduce((a, b) => (out[b].similarity > out[a].similarity ? b : a));
    for (const i of faces) {
      out[i].clashWith = faces.filter((j) => j !== i);
      if (i === winner) continue;
      out[i].prefill = false;
      out[i].confidence = 'maybe';
      if (!out[i].candidates.includes(out[i].personId)) out[i].candidates = [out[i].personId, ...out[i].candidates];
    }
  }
  return out;
}
