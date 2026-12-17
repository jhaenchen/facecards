import { h, append, clear, tagFilter } from '../ui.js';
import { loadAll, filterByTags } from '../data.js';
import { photoUrl } from '../images.js';
import { score } from '../fuzzy.js';

export async function render(el, { isCurrent }) {
  const { people, tagNames } = await loadAll();
  if (!isCurrent()) return;
  const selected = new Set();
  let q = '';

  const grid = h('div', { class: 'grid' });
  const search = h('input', {
    type: 'search',
    placeholder: 'Search names, notes, features',
    'aria-label': 'Search people',
    oninput: (e) => {
      q = e.target.value;
      draw();
    },
  });

  const matches = (p) => {
    if (!q.trim()) return true;
    const hay = [p.name, p.context, p.features].filter(Boolean);
    return hay.some((s) => s.toLowerCase().includes(q.trim().toLowerCase())) || score(q, p.name) !== null;
  };

  async function draw() {
    const list = filterByTags(people, selected).filter(matches);
    const tiles = await Promise.all(
      list.map(async (p) => {
        const url = await photoUrl(p.photoIds && p.photoIds[0]);
        return h(
          'a',
          { class: 'tile', href: `#/people/${encodeURIComponent(p.id)}` },
          url ? h('img', { src: url, alt: '', loading: 'lazy' }) : h('div', { class: 'noimg' }, initials(p.name)),
          h(
            'span',
            { class: 'tile-name' },
            p.name,
            starsBadge(p),
          ),
        );
      }),
    );
    clear(grid, tiles.length ? tiles : h('p', { class: 'muted' }, people.length ? 'No matches.' : 'No one yet.'));
  }

  append(el, 
    h('div', { class: 'toolbar' }, search, h('a', { class: 'btn', href: '#/people/photo' }, 'Add from photo')),
    tagNames.length ? tagFilter(tagNames, selected, draw) : null,
    grid,
    h('a', { class: 'fab', href: '#/people/new', 'aria-label': 'Add person' }, '+'),
  );
  await draw();
}

function starsBadge(p) {
  const imp = Math.max((p.importance && p.importance.face) || 0, (p.importance && p.importance.name) || 0);
  return imp ? h('span', { class: 'badge-stars', 'aria-label': `importance ${imp}` }, '★'.repeat(imp)) : null;
}

export function initials(name) {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}
