import { h, append, clear, gradeDots, pct, relTime, tagFilter } from '../ui.js';
import { loadAll, filterByTags } from '../data.js';
import { cardStats, cardKey, groupByCard, confusionPairs, dailyActivity } from '../stats.js';
import { photoUrl } from '../images.js';

export async function render(el, { isCurrent }) {
  const { people, attempts, tagNames } = await loadAll();
  if (!isCurrent()) return;
  if (!attempts.length) {
    append(el, h('h1', {}, 'Progress'), h('p', { class: 'muted' }, 'Practice a few cards and your progress shows up here.'));
    return;
  }
  const byCard = groupByCard(attempts);
  const byId = new Map(people.map((p) => [p.id, p]));
  const selected = new Set();
  let sortBy = 'weakest';
  const list = h('div', { class: 'rows' });

  const rowData = people.map((p) => {
    const face = cardStats(byCard.get(cardKey(p.id, 'face')) || []);
    const name = cardStats(byCard.get(cardKey(p.id, 'name')) || []);
    const seen = [face, name].filter((s) => s.attempts);
    const ewma = seen.length ? Math.min(...seen.map((s) => s.ewma)) : null;
    return { p, face, name, ewma, last: Math.max(face.lastSeen || 0, name.lastSeen || 0) };
  });

  const sorts = {
    weakest: (a, b) => (a.ewma ?? 2) - (b.ewma ?? 2),
    strongest: (a, b) => (b.ewma ?? -1) - (a.ewma ?? -1),
    recent: (a, b) => b.last - a.last,
    name: (a, b) => a.p.name.localeCompare(b.p.name),
  };

  async function draw() {
    const ids = new Set(filterByTags(people, selected).map((p) => p.id));
    const rows = rowData.filter((r) => ids.has(r.p.id)).sort(sorts[sortBy]);
    const els = await Promise.all(
      rows.map(async ({ p, face, name, last }) => {
        const url = await photoUrl(p.photoIds[0]);
        return h(
          'a',
          { class: 'row stat-row', href: `#/people/${encodeURIComponent(p.id)}` },
          url ? h('img', { class: 'thumb-sm', src: url, alt: '' }) : h('div', { class: 'thumb-sm noimg' }),
          h(
            'div',
            { class: 'row-main' },
            h('strong', {}, p.name),
            h('span', { class: 'muted small' }, last ? `seen ${relTime(last)}` : 'not practiced yet'),
            h('div', { class: 'dir' }, h('span', {}, `Face→Name ${pct(face.accuracy)}`), gradeDots(face.recent)),
            h('div', { class: 'dir' }, h('span', {}, `Name→Face ${pct(name.accuracy)}`), gradeDots(name.recent)),
          ),
        );
      }),
    );
    clear(list, els);
  }

  const sortSel = h(
    'select',
    { 'aria-label': 'Sort', onchange: (e) => ((sortBy = e.target.value), draw()) },
    Object.keys(sorts).map((k) => h('option', { value: k }, k === 'weakest' ? 'Weakest first' : k === 'strongest' ? 'Strongest first' : k === 'recent' ? 'Recently seen' : 'Name')),
  );

  const pairs = confusionPairs(attempts).filter((x) => byId.has(x.a) && byId.has(x.b)).slice(0, 8);
  const activity = dailyActivity(attempts, Date.now(), 30);
  const max = Math.max(1, ...activity);

  append(el, 
    h('h1', {}, 'Progress'),
    h('h2', {}, 'Last 30 days'),
    h(
      'div',
      { class: 'activity', 'aria-label': `${activity.reduce((a, b) => a + b, 0)} reviews in 30 days` },
      activity.map((n) => h('span', { style: { height: `${Math.max(4, (100 * n) / max)}%` }, title: `${n} reviews`, class: n ? '' : 'zero' })),
    ),
    pairs.length ? h('h2', {}, 'People you mix up') : null,
    pairs.length
      ? h(
          'div',
          { class: 'rows' },
          pairs.map((x) =>
            h(
              'a',
              { class: 'row', href: `#/play/confusables?pair=${encodeURIComponent(x.a + '|' + x.b)}` },
              h('span', {}, `${byId.get(x.a).name} ↔ ${byId.get(x.b).name}`),
              h('span', { class: 'muted' }, `${x.count}× · drill`),
            ),
          ),
        )
      : null,
    h('div', { class: 'section-head' }, h('h2', {}, 'Everyone'), sortSel),
    tagNames.length ? tagFilter(tagNames, selected, draw) : null,
    list,
  );
  await draw();
}
