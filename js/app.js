// Hash router and app shell.

import { requestPersistence } from './db.js';
import * as home from './views/home.js';
import * as people from './views/people.js';
import * as edit from './views/edit.js';
import * as photo from './views/photo.js';
import * as play from './views/play.js';
import * as stats from './views/stats.js';
import * as settings from './views/settings.js';

const routes = [
  [/^$/, home, 'home'],
  [/^people$/, people, 'people'],
  [/^people\/new$/, edit, 'people', () => ({ id: null })],
  [/^people\/photo$/, photo, 'people'],
  [/^people\/([^/]+)$/, edit, 'people', (m) => ({ id: decodeURIComponent(m[1]) })],
  [/^play\/([a-z]+)$/, play, 'home', (m) => ({ mode: m[1] })],
  [/^stats$/, stats, 'stats'],
  [/^settings$/, settings, 'settings'],
];

const view = document.getElementById('view');
let cleanup = null;
let renderSeq = 0;

async function route() {
  const path = location.hash.replace(/^#\/?/, '').split('?')[0];
  const query = new URLSearchParams(location.hash.split('?')[1] || '');
  const match = routes.find(([re]) => re.test(path)) || routes[0];
  const [re, mod, tab, params] = match;
  const m = path.match(re);
  if (cleanup) cleanup();
  cleanup = null;
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  document.getElementById('topbar-extra').replaceChildren();
  document.body.dataset.route = path.split('/')[0] || 'home';
  const seq = ++renderSeq;
  view.replaceChildren();
  view.scrollTop = 0;
  window.scrollTo(0, 0);
  try {
    const result = await mod.render(view, { ...(params ? params(m || []) : {}), query, isCurrent: () => seq === renderSeq });
    if (seq === renderSeq && typeof result === 'function') cleanup = result;
  } catch (err) {
    console.error(err);
    view.textContent = `Something went wrong: ${err.message}`;
  }
}

window.addEventListener('hashchange', route);
route();

// Ask once; browsers decide silently (Chrome) or keep data longer once installed (Safari).
requestPersistence().catch(() => {});

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW registration failed', e));
}
