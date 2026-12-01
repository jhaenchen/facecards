// Fuzzy matching for tags and names. Pure functions, no DOM.

export function normalizeTag(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

// Edit distance where swapping two adjacent letters counts as one edit ("wrok" -> "work").
export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

// Score a query against a candidate. Lower is better; null means no match.
// Tiers: 0 exact, 1 prefix, 2 word-prefix, 3 substring, 4 subsequence, 5 + distance for typos.
export function score(query, candidate) {
  const q = normalizeTag(query);
  const c = normalizeTag(candidate);
  if (!q) return null;
  if (q === c) return 0;
  if (c.startsWith(q)) return 1 + (c.length - q.length) / 100;
  if (c.split(' ').some((w) => w.startsWith(q))) return 2;
  if (c.includes(q)) return 3;
  if (isSubsequence(q, c) && q.length >= 2) return 4 + (c.length - q.length) / 100;
  // Compare against the candidate prefix of similar length so "wrk" ~ "work" and "colege" ~ "college".
  const head = c.slice(0, Math.max(q.length, 1) + 1);
  const d = Math.min(levenshtein(q, c), levenshtein(q, head));
  const ratio = d / Math.max(q.length, 1);
  if (ratio <= 0.4) return 5 + ratio;
  return null;
}

function isSubsequence(q, c) {
  let i = 0;
  for (const ch of c) if (ch === q[i]) i++;
  return i === q.length;
}

export function suggest(query, candidates, limit = 6) {
  const seen = new Set();
  return candidates
    .map((c) => ({ c, s: score(query, c) }))
    .filter(({ c, s }) => s !== null && !seen.has(c) && seen.add(c))
    .sort((a, b) => a.s - b.s || a.c.localeCompare(b.c))
    .slice(0, limit)
    .map(({ c }) => c);
}

// The closest existing tag that is "basically the same" as what was typed, if any.
// Used to warn before creating a near-duplicate tag.
export function nearDuplicate(query, candidates) {
  const q = normalizeTag(query);
  if (!q) return null;
  let best = null;
  for (const c of candidates) {
    if (c === q) return null; // exact match: not a new tag at all
    const d = levenshtein(q, c);
    if (d <= Math.max(1, Math.floor(q.length * 0.25)) && (!best || d < best.d)) best = { c, d };
  }
  return best ? best.c : null;
}
