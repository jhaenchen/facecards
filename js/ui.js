// Tiny DOM helpers and shared widgets.

import { suggest, score, normalizeTag, nearDuplicate } from './fuzzy.js';

// h('div', {class: 'x', onclick: fn}, child, 'text', [moreChildren])
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

export function append(el, ...children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

let toastTimer = null;
export function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div', { id: 'toast', role: 'status' });
    document.body.append(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

export function navigate(hash) {
  location.hash = hash;
}

// Re-run the current route (e.g. to get a fresh form on the same URL).
export function rerender() {
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

// Importance control: 0-3 stars, tap a star to set, tap the current level again to clear.
const IMPORTANCE_LABELS = ['Normal', 'Important', 'Very important', 'Critical'];
export function starControl(value, onChange, { label = '', compact = false } = {}) {
  const wrap = h('div', { class: 'stars' + (compact ? ' compact' : ''), role: 'group', 'aria-label': label });
  const caption = h('span', { class: 'stars-caption' });
  const render = () => {
    [...wrap.querySelectorAll('button')].forEach((b, i) => {
      b.classList.toggle('on', i < value);
      b.setAttribute('aria-pressed', String(i < value));
    });
    caption.textContent = IMPORTANCE_LABELS[value];
  };
  for (let i = 1; i <= 3; i++) {
    wrap.append(
      h(
        'button',
        {
          type: 'button',
          class: 'star',
          'aria-label': `${label} ${IMPORTANCE_LABELS[i]}`,
          onclick: (e) => {
            e.stopPropagation();
            value = value === i ? 0 : i;
            render();
            onChange(value);
          },
        },
        '★',
      ),
    );
  }
  if (!compact) wrap.append(caption);
  render();
  return wrap;
}

// Chip-style tag input with fuzzy suggestions from existing tags.
// `getAllTags()` returns the current list of known tag names.
export function tagInput(initial, getAllTags, onChange) {
  let tags = [...initial];
  const chips = h('div', { class: 'chips' });
  const input = h('input', {
    type: 'text',
    placeholder: 'Add a group, e.g. work',
    autocomplete: 'off',
    autocapitalize: 'none',
    enterkeyhint: 'done',
    'aria-label': 'Add tag',
  });
  const menu = h('div', { class: 'suggest', role: 'listbox' });
  const wrap = h('div', { class: 'tag-input' }, chips, input, menu);

  const emit = () => onChange([...tags]);
  // iOS blurs the input and hides the menu before a tap's click arrives, so act on pointerdown.
  const pick = (e, t) => {
    e.preventDefault();
    add(t);
  };
  const add = (t) => {
    t = normalizeTag(t);
    if (t && !tags.includes(t)) tags.push(t);
    input.value = '';
    renderChips();
    renderMenu();
    emit();
  };
  const renderChips = () =>
    clear(
      chips,
      tags.map((t) =>
        h(
          'button',
          {
            type: 'button',
            class: 'chip removable',
            'aria-label': `Remove ${t}`,
            onclick: () => {
              tags = tags.filter((x) => x !== t);
              renderChips();
              emit();
            },
          },
          t,
          h('span', { 'aria-hidden': 'true' }, ' ×'),
        ),
      ),
    );
  const renderMenu = () => {
    const q = input.value;
    const known = getAllTags().filter((t) => !tags.includes(t));
    const matches = q.trim() ? suggest(q, known) : [];
    const typed = normalizeTag(q);
    const items = matches.map((t) =>
      h('button', { type: 'button', class: 'suggest-item', onpointerdown: (e) => pick(e, t), onclick: () => add(t) }, t),
    );
    if (typed && !getAllTags().includes(typed) && !tags.includes(typed)) {
      items.push(
        h(
          'button',
          { type: 'button', class: 'suggest-item new', onpointerdown: (e) => pick(e, typed), onclick: () => add(typed) },
          `+ New group "${typed}"`,
        ),
      );
    }
    clear(menu, items);
    menu.hidden = !items.length;
  };
  input.addEventListener('input', renderMenu);
  input.addEventListener('focus', renderMenu);
  input.addEventListener('blur', () => setTimeout(() => (menu.hidden = true), 150));
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const typed = normalizeTag(input.value);
    if (!typed) return;
    const all = getAllTags();
    if (all.includes(typed)) return add(typed);
    // Enter on a typo of an existing tag picks the existing one; tap "+ New group" to force a new tag.
    const dup = nearDuplicate(typed, all);
    if (dup) {
      toast(`Used existing group "${dup}"`);
      return add(dup);
    }
    // The start of an existing tag or of one of its words completes to it ("wed" -> "wedding guests",
    // "indiana" -> "emma's indiana family").
    const top = suggest(typed, all.filter((t) => !tags.includes(t)))[0];
    add(top && score(typed, top) <= 2 ? top : typed);
  });
  renderChips();
  menu.hidden = true;
  return wrap;
}

// Filter bar of tag chips. selected is a Set; onChange(Set).
export function tagFilter(allTags, selected, onChange) {
  const bar = h('div', { class: 'chips scroll', role: 'group', 'aria-label': 'Filter by group' });
  const render = () =>
    clear(
      bar,
      h(
        'button',
        {
          type: 'button',
          class: 'chip' + (selected.size ? '' : ' on'),
          onclick: () => {
            selected.clear();
            render();
            onChange(selected);
          },
        },
        'Everyone',
      ),
      allTags.map((t) =>
        h(
          'button',
          {
            type: 'button',
            class: 'chip' + (selected.has(t) ? ' on' : ''),
            'aria-pressed': String(selected.has(t)),
            onclick: () => {
              selected.has(t) ? selected.delete(t) : selected.add(t);
              render();
              onChange(selected);
            },
          },
          t,
        ),
      ),
    );
  render();
  return bar;
}

// Strip of dots for recent grades, oldest first.
export function gradeDots(grades) {
  return h(
    'div',
    { class: 'dots', 'aria-label': `Last ${grades.length} attempts` },
    grades.map((g) => h('span', { class: `dot g${g}`, title: ['Missed', 'Shaky', 'Got it'][g] })),
  );
}

export function pct(x) {
  return x === null || x === undefined ? '–' : `${Math.round(x * 100)}%`;
}

export function relTime(ts, now = Date.now()) {
  if (!ts) return 'never';
  const m = (now - ts) / 60000;
  if (m < 1) return 'just now';
  if (m < 60) return `${Math.round(m)}m ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)}h ago`;
  const d = Math.round(m / 60 / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
