// Derived statistics from the attempts log. Pure functions, no DOM.
// grade: 0 = missed, 1 = shaky, 2 = got it

export const GRADE_VALUE = [0, 0.5, 1];
export const EWMA_ALPHA = 0.3;
const HOUR = 3600 * 1000;

export function cardKey(personId, direction) {
  return `${personId}:${direction}`;
}

// Group attempts by card (person + direction), sorted oldest first.
export function groupByCard(attempts) {
  const map = new Map();
  for (const a of attempts) {
    const k = cardKey(a.personId, a.direction);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(a);
  }
  for (const list of map.values()) list.sort((x, y) => x.at - y.at);
  return map;
}

// Summary for one card's attempt history (oldest first).
export function cardStats(history) {
  let ewma = null;
  let correct = 0;
  let streak = 0; // consecutive "got it" at the end
  for (const a of history) {
    const v = GRADE_VALUE[a.grade];
    ewma = ewma === null ? v : EWMA_ALPHA * v + (1 - EWMA_ALPHA) * ewma;
    if (a.grade === 2) {
      correct += 1;
      streak += 1;
    } else {
      if (a.grade === 1) correct += 0.5;
      streak = 0;
    }
  }
  const last = history.length ? history[history.length - 1] : null;
  return {
    attempts: history.length,
    accuracy: history.length ? correct / history.length : null,
    ewma, // null when never seen
    streak,
    lastSeen: last ? last.at : null,
    recent: history.slice(-20).map((a) => a.grade),
    targetIntervalHours: targetInterval(streak),
  };
}

// Spacing: how long we'd like to wait before showing this card again.
// 4h after a miss, doubling for each consecutive "got it", capped at ~2 months.
export function targetInterval(streak) {
  return Math.min(4 * 2 ** streak, 24 * 60);
}

export function hoursSince(ts, now) {
  return ts === null ? Infinity : (now - ts) / HOUR;
}

// Count how often person A was mistaken for person B, symmetric.
// Returns [{a, b, count}] sorted by count desc, with a < b.
export function confusionPairs(attempts) {
  const counts = new Map();
  for (const at of attempts) {
    if (!at.chosenId || at.chosenId === at.personId) continue;
    const [a, b] = [at.personId, at.chosenId].sort();
    const k = `${a}|${b}`;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([k, count]) => {
      const [a, b] = k.split('|');
      return { a, b, count };
    })
    .sort((x, y) => y.count - x.count);
}

// People most often confused with personId, most confused first.
export function confusedWith(personId, pairs) {
  return pairs
    .filter((p) => p.a === personId || p.b === personId)
    .map((p) => ({ id: p.a === personId ? p.b : p.a, count: p.count }));
}

// Attempts per day for the last `days` days, oldest first.
export function dailyActivity(attempts, now, days = 30) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const startMs = start.getTime() - (days - 1) * 24 * HOUR;
  const out = Array(days).fill(0);
  for (const a of attempts) {
    if (a.at < startMs) continue;
    const idx = Math.floor((a.at - startMs) / (24 * HOUR));
    if (idx >= 0 && idx < days) out[idx] += 1;
  }
  return out;
}
