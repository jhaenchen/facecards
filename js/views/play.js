import { h, append, clear, toast, starControl, tagFilter, gradeDots, pct, relTime } from '../ui.js';
import { loadAll, filterByTags, recordAttempt, setImportance } from '../data.js';
import { buildCards, pickNext, pickDistractors, shuffle } from '../scheduler.js';
import { cardStats, cardKey, groupByCard, confusionPairs, confusedWith } from '../stats.js';
import { photoUrl } from '../images.js';
import { suggest } from '../fuzzy.js';

const MODES = {
  face: { title: 'Face → Name', directions: ['face'] },
  name: { title: 'Name → Face', directions: ['name'] },
  choice: { title: 'Multiple choice', directions: ['face'], min: 2 },
  confusables: { title: 'Look-alikes', directions: ['face'], min: 2 },
};
const SLOW_MS = 8000;
const PAIR_ROUNDS = 4;
const PREFS_KEY = 'facecards.playPrefs';

export async function render(el, { mode, query, isCurrent }) {
  const cfg = MODES[mode];
  if (!cfg) {
    append(el, h('p', {}, 'Unknown mode. ', h('a', { href: '#/' }, 'Back')));
    return;
  }
  const data = await loadAll();
  if (!isCurrent()) return;
  if (data.people.length < (cfg.min || 1)) {
    append(el, h('p', {}, `Add at least ${cfg.min || 1} people first. `, h('a', { href: '#/people/new' }, 'Add person')));
    return;
  }

  const prefs = loadPrefs();
  const selected = new Set((prefs.tags || []).filter((t) => data.tagNames.includes(t)));
  let length = prefs.length ?? 20;
  const pairParam = query.get('pair');

  const session = {
    mode,
    cfg,
    data,
    selected,
    done: new Set(),
    recent: [],
    results: [], // {person, grade}
    el,
    active: true,
  };

  const onKey = (e) => session.onKey && session.onKey(e);
  document.addEventListener('keydown', onKey);
  const stop = () => {
    session.active = false;
    document.removeEventListener('keydown', onKey);
  };

  if (pairParam) {
    startConfusables(session, pairParam.split('|'));
    return stop;
  }

  // Setup screen: pick groups and session length.
  const lengths = mode === 'confusables' ? [] : [10, 20, 0];
  const lengthBar = h('div', { class: 'chips' });
  const drawLengths = () =>
    clear(
      lengthBar,
      lengths.map((n) =>
        h(
          'button',
          {
            type: 'button',
            class: 'chip' + (length === n ? ' on' : ''),
            onclick: () => {
              length = n;
              drawLengths();
            },
          },
          n ? `${n} cards` : 'Until I stop',
        ),
      ),
    );
  drawLengths();
  const countLine = h('p', { class: 'muted small' });
  const drawCount = () => {
    const n = filterByTags(data.people, selected).length;
    countLine.textContent = `${n} ${n === 1 ? 'person' : 'people'} in this session`;
  };
  drawCount();

  append(el, 
    h('h1', {}, cfg.title),
    data.tagNames.length ? h('div', { class: 'setup-block' }, h('h2', {}, 'Who'), tagFilter(data.tagNames, selected, drawCount)) : null,
    countLine,
    lengths.length ? h('div', { class: 'setup-block' }, h('h2', {}, 'How many'), lengthBar) : null,
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        {
          type: 'button',
          class: 'btn primary big',
          onclick: () => {
            const pool = filterByTags(data.people, selected);
            if (pool.length < (cfg.min || 1)) return toast(`Need at least ${cfg.min || 1} people in this group`);
            savePrefs({ tags: [...selected], length });
            session.pool = pool;
            session.length = length;
            if (mode === 'confusables') startConfusables(session);
            else next(session);
          },
        },
        'Start',
      ),
    ),
  );
  return stop;
}

// ---------- shared ----------

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY)) || {};
  } catch {
    return {};
  }
}
function savePrefs(p) {
  localStorage.setItem(PREFS_KEY, JSON.stringify(p));
}

function randomPhotoId(person) {
  const ids = person.photoIds || [];
  return ids[Math.floor(Math.random() * ids.length)];
}

async function faceImg(photoId, cls = 'face') {
  const url = await photoUrl(photoId);
  return url ? h('img', { class: cls, src: url, alt: 'Face', draggable: false }) : h('div', { class: cls + ' noimg' }, '?');
}

// Draw a screen. Bumps a token so timers from the previous screen become no-ops.
function show(session, ...children) {
  session.screen = (session.screen || 0) + 1;
  clear(session.el, ...children);
}

function later(session, fn, ms) {
  const token = session.screen;
  setTimeout(() => session.active && session.screen === token && fn(), ms);
}

function progress(session) {
  const n = session.results.length;
  const label = session.length ? `${n} / ${session.length}` : `${n} done`;
  const bar = session.length ? h('div', { class: 'bar' }, h('div', { style: { width: `${(100 * n) / session.length}%` } })) : null;
  return h(
    'div',
    { class: 'progress' },
    bar,
    h('span', {}, label),
    h('button', { type: 'button', class: 'link', onclick: () => finish(session) }, 'End'),
  );
}

async function record(session, card, grade, extra = {}) {
  const a = await recordAttempt({ personId: card.person.id, direction: card.direction, mode: session.mode, grade, ...extra });
  session.data.attempts.push(a);
  session.results.push({ person: card.person, grade });
  session.done.add(card.key);
  session.recent.push(card.key);
}

function historyLine(stats, direction) {
  const label = direction === 'face' ? 'Face → Name' : 'Name → Face';
  if (!stats.attempts) return h('div', { class: 'history' }, h('span', { class: 'muted' }, `${label}: first time`));
  return h(
    'div',
    { class: 'history' },
    h(
      'span',
      {},
      `${label}: ${pct(stats.accuracy)} over ${stats.attempts} ${stats.attempts === 1 ? 'try' : 'tries'}`,
      stats.streak > 1 ? ` · ${stats.streak} in a row` : '',
      ` · last ${relTime(stats.lastSeen)}`,
    ),
    gradeDots(stats.recent),
  );
}

function details(person) {
  return [
    person.context ? h('p', { class: 'ctx' }, person.context) : null,
    person.features ? h('p', { class: 'features' }, h('strong', {}, 'Look for: '), person.features) : null,
  ];
}

function cardStars(card) {
  const p = card.person;
  const label = card.direction === 'face' ? 'face' : 'name';
  return h(
    'div',
    { class: 'card-stars', title: `Priority for remembering this ${label}` },
    h('span', {}, 'Priority'),
    starControl(
      (p.importance && p.importance[card.direction]) || 0,
      async (v) => {
        await setImportance(p, card.direction, v);
        toast(v ? `${p.name}'s ${label} priority: ${'★'.repeat(v)}` : `${p.name}'s ${label} priority cleared`);
      },
      { label: `${label} priority`, compact: true },
    ),
  );
}

// ---------- flashcards + multiple choice ----------

async function next(session) {
  if (!session.active) return;
  if (session.length && session.results.length >= session.length) return finish(session);
  const { pool, cfg, data } = session;
  const cards = buildCards({ people: pool, attempts: data.attempts, tags: data.tags, directions: cfg.directions, now: Date.now() });
  // "Until I stop": start a fresh pass once everyone has been seen.
  if (!session.length && cards.every((c) => session.done.has(c.key))) session.done.clear();
  const card = pickNext(cards, { recent: session.recent, exclude: session.done });
  if (!card) return finish(session);
  if (session.mode === 'choice') return showChoice(session, card);
  return showFlash(session, card);
}

async function showFlash(session, card) {
  const { person, direction, stats } = card;
  const photoId = randomPhotoId(person);
  const img = await faceImg(photoId);
  if (!session.active) return;

  const front =
    direction === 'face'
      ? h('div', { class: 'side front' }, img, h('p', { class: 'hint' }, 'Who is this? Tap to flip'))
      : h(
          'div',
          { class: 'side front' },
          h('p', { class: 'big-name' }, person.name),
          person.context ? h('p', { class: 'ctx' }, person.context) : null,
          h('p', { class: 'hint' }, 'Picture their face. Tap to reveal'),
        );
  const backImg = direction === 'face' ? img.cloneNode() : img;
  const back = h(
    'div',
    { class: 'side back', hidden: true },
    backImg,
    h('p', { class: 'big-name' }, person.name),
    details(person),
    historyLine(stats, direction),
  );
  let flipped = false;
  const cardEl = h('div', { class: 'card', role: 'button', tabindex: 0, 'aria-label': 'Flip card', onclick: () => flip() }, cardStars(card), front, back);
  const gradeBar = h(
    'div',
    { class: 'grades', hidden: true },
    h('button', { type: 'button', class: 'btn g0', onclick: () => grade(0) }, 'Missed'),
    h('button', { type: 'button', class: 'btn g1', onclick: () => grade(1) }, 'Shaky'),
    h('button', { type: 'button', class: 'btn g2', onclick: () => grade(2) }, 'Got it'),
  );
  const flipBar = h('div', { class: 'grades' }, h('button', { type: 'button', class: 'btn primary wide', onclick: () => flip() }, 'Show answer'));

  function flip() {
    if (flipped) return;
    flipped = true;
    front.hidden = true;
    back.hidden = false;
    flipBar.hidden = true;
    gradeBar.hidden = false;
    cardEl.removeAttribute('role');
    cardEl.removeAttribute('aria-label');
  }

  let graded = false;
  async function grade(g) {
    if (graded) return;
    graded = true;
    if (g === 0 && direction === 'face' && session.pool.length > 1) return askWho(session, card, photoId);
    await record(session, card, g, { photoId });
    next(session);
  }

  session.onKey = (e) => {
    if (e.target.matches && e.target.matches('input, textarea')) return;
    if (!flipped && (e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault();
      flip();
    } else if (flipped && ['1', '2', '3'].includes(e.key)) grade(Number(e.key) - 1);
  };

  show(session, progress(session), cardEl, flipBar, gradeBar);
}

// After a miss on Face → Name: who did you think it was? Feeds confusion tracking.
function askWho(session, card, photoId) {
  const others = session.data.people.filter((p) => p.id !== card.person.id);
  const list = h('div', { class: 'who-list' });
  const done = async (chosenId) => {
    await record(session, card, 0, { photoId, chosenId: chosenId || undefined });
    next(session);
  };
  const draw = (q) => {
    const names = q.trim() ? suggest(q, others.map((p) => p.name), 8) : null;
    const shown = names ? names.map((n) => others.find((p) => p.name === n)) : others.slice(0, 12);
    clear(
      list,
      shown.map((p) => h('button', { type: 'button', class: 'btn', onclick: () => done(p.id) }, p.name)),
    );
  };
  const search = h('input', { type: 'search', placeholder: 'Type a name', 'aria-label': 'Who did you think it was', oninput: (e) => draw(e.target.value) });
  session.onKey = null;
  show(
    session,
    progress(session),
    h(
      'div',
      { class: 'panel' },
      h('h2', {}, 'Did you think it was someone else?'),
      h('p', { class: 'muted small' }, 'Optional. This powers the look-alikes drill.'),
      search,
      list,
      h('button', { type: 'button', class: 'btn primary wide', onclick: () => done(null) }, 'No idea, skip'),
    ),
  );
  draw('');
}

async function showChoice(session, card) {
  const { person } = card;
  const photoId = randomPhotoId(person);
  const img = await faceImg(photoId);
  if (!session.active) return;
  const pairs = confusionPairs(session.data.attempts);
  // Prefer distractors from the session's group, topping up from everyone if it is small.
  const candidates = session.pool.length >= 4 ? session.pool : session.data.people;
  const distractors = pickDistractors(person, candidates, confusedWith(person.id, pairs));
  const options = shuffle([person, ...distractors]);
  const started = performance.now();
  let answered = false;

  const feedback = h('div', { class: 'feedback' });
  const nextBtn = h('button', { type: 'button', class: 'btn primary wide', hidden: true, onclick: () => next(session) }, 'Next');
  const buttons = options.map((p) =>
    h('button', { type: 'button', class: 'btn option', onclick: () => answer(p) }, p.name),
  );
  const dunno = h('button', { type: 'button', class: 'link', onclick: () => answer(null) }, "I don't know");

  async function answer(choice) {
    if (answered) return;
    answered = true;
    const ms = Math.round(performance.now() - started);
    const correct = choice && choice.id === person.id;
    const g = correct ? (ms > SLOW_MS ? 1 : 2) : 0;
    buttons.forEach((b, i) => {
      b.disabled = true;
      if (options[i].id === person.id) b.classList.add('right');
      else if (choice && options[i].id === choice.id) b.classList.add('wrong');
    });
    dunno.hidden = true;
    await record(session, card, g, { photoId, ms, chosenId: choice && !correct ? choice.id : undefined });
    if (g === 2) {
      feedback.replaceChildren(h('p', { class: 'ok' }, '✓ ', person.name));
      later(session, () => next(session), 900);
      return;
    }
    feedback.replaceChildren(
      h('p', { class: correct ? 'ok' : 'bad' }, correct ? `✓ Right, but slow (${(ms / 1000).toFixed(1)}s)` : `This is ${person.name}`),
      ...details(person),
    );
    nextBtn.hidden = false;
    nextBtn.focus();
  }

  session.onKey = (e) => {
    if (!answered && ['1', '2', '3', '4'].includes(e.key) && options[Number(e.key) - 1]) answer(options[Number(e.key) - 1]);
    else if (answered && (e.key === 'Enter' || e.key === ' ') && !nextBtn.hidden) {
      e.preventDefault();
      next(session);
    }
  };

  show(
    session,
    progress(session),
    h('div', { class: 'card choice' }, cardStars(card), img),
    h('div', { class: 'options' }, buttons),
    dunno,
    feedback,
    nextBtn,
  );
}

// ---------- look-alikes ----------

function startConfusables(session, onlyPair) {
  const { data } = session;
  const byId = new Map(data.people.map((p) => [p.id, p]));
  const poolIds = new Set((session.pool || data.people).map((p) => p.id));
  let pairs = confusionPairs(data.attempts).filter((p) => byId.has(p.a) && byId.has(p.b));
  if (onlyPair) pairs = pairs.filter((p) => [p.a, p.b].sort().join('|') === [...onlyPair].sort().join('|'));
  else pairs = pairs.filter((p) => poolIds.has(p.a) || poolIds.has(p.b)).slice(0, 5);
  if (!pairs.length && onlyPair && onlyPair.every((id) => byId.has(id))) pairs = [{ a: onlyPair[0], b: onlyPair[1], count: 0 }];
  if (!pairs.length) {
    show(
      session,
      h('h1', {}, 'Look-alikes'),
      h('p', {}, 'No mix-ups recorded for this group yet. Play multiple choice, or tell Face → Name who you thought it was after a miss.'),
      h('a', { class: 'btn primary', href: '#/play/choice' }, 'Play multiple choice'),
    );
    return;
  }
  session.length = pairs.length * PAIR_ROUNDS;
  session.pairs = pairs.map((p) => [byId.get(p.a), byId.get(p.b)]);
  session.pairIndex = 0;
  studyPair(session);
}

async function studyPair(session) {
  const pair = session.pairs[session.pairIndex];
  if (!pair) return finish(session);
  const cols = await Promise.all(
    pair.map(async (p) =>
      h(
        'div',
        { class: 'pair-col' },
        await faceImg(p.photoIds[0]),
        h('strong', {}, p.name),
        p.features ? h('p', { class: 'features' }, p.features) : h('p', { class: 'muted small' }, 'Tip: add distinguishing features to tell them apart.'),
        p.photoIds.length > 1 ? h('div', { class: 'mini-strip' }, await Promise.all(p.photoIds.slice(1, 4).map((id) => faceImg(id, 'mini')))) : null,
      ),
    ),
  );
  if (!session.active) return;
  session.onKey = (e) => e.key === 'Enter' && quizPair(session, 0);
  show(
    session,
    progress(session),
    h('h2', {}, `Pair ${session.pairIndex + 1} of ${session.pairs.length}: study the differences`),
    h('div', { class: 'pair' }, cols),
    h('button', { type: 'button', class: 'btn primary wide', onclick: () => quizPair(session, 0) }, 'Quiz me on these two'),
  );
}

async function quizPair(session, round) {
  if (round >= PAIR_ROUNDS) {
    session.pairIndex += 1;
    return studyPair(session);
  }
  const pair = session.pairs[session.pairIndex];
  const target = pair[Math.floor(Math.random() * 2)];
  const photoId = randomPhotoId(target);
  const img = await faceImg(photoId);
  if (!session.active) return;
  const card = { key: `${cardKey(target.id, 'face')}#${session.results.length}`, person: target, direction: 'face' };
  const started = performance.now();
  let answered = false;
  const feedback = h('div', { class: 'feedback' });
  const options = shuffle(pair);
  const buttons = options.map((p) => h('button', { type: 'button', class: 'btn option', onclick: () => answer(p) }, p.name));

  async function answer(choice) {
    if (answered) return;
    answered = true;
    const ms = Math.round(performance.now() - started);
    const correct = choice.id === target.id;
    buttons.forEach((b, i) => {
      b.disabled = true;
      if (options[i].id === target.id) b.classList.add('right');
      else if (options[i].id === choice.id) b.classList.add('wrong');
    });
    await record(session, card, correct ? (ms > SLOW_MS ? 1 : 2) : 0, { photoId, ms, chosenId: correct ? undefined : choice.id });
    feedback.replaceChildren(h('p', { class: correct ? 'ok' : 'bad' }, correct ? '✓' : `No, this is ${target.name}`), correct ? null : details(target));
    later(session, () => quizPair(session, round + 1), correct ? 700 : 2200);
  }
  session.onKey = (e) => ['1', '2'].includes(e.key) && answer(options[Number(e.key) - 1]);

  show(
    session,
    progress(session),
    h('div', { class: 'card choice' }, img),
    h('div', { class: 'options two' }, buttons),
    feedback,
  );
}

// ---------- end of session ----------

async function finish(session) {
  session.onKey = null;
  const r = session.results;
  const count = (g) => r.filter((x) => x.grade === g).length;
  // Most-missed first, unique people.
  const missed = [...new Map(r.filter((x) => x.grade < 2).map((x) => [x.person.id, x.person])).values()];
  const byCard = groupByCard(session.data.attempts);
  const rows = await Promise.all(
    missed.slice(0, 12).map(async (p) => {
      const s = cardStats(byCard.get(cardKey(p.id, session.cfg.directions[0])) || []);
      return h(
        'a',
        { class: 'row', href: `#/people/${encodeURIComponent(p.id)}` },
        await faceImg(p.photoIds[0], 'thumb-sm'),
        h('span', {}, p.name),
        h('span', { class: 'muted' }, pct(s.accuracy)),
      );
    }),
  );
  if (!session.active) return;
  show(
    session,
    h('h1', {}, r.length ? 'Session done' : 'Nothing practiced'),
    r.length
      ? h(
          'section',
          { class: 'summary' },
          h('div', { class: 'stat g2' }, h('strong', {}, String(count(2))), h('span', {}, 'got it')),
          h('div', { class: 'stat g1' }, h('strong', {}, String(count(1))), h('span', {}, 'shaky')),
          h('div', { class: 'stat g0' }, h('strong', {}, String(count(0))), h('span', {}, 'missed')),
        )
      : null,
    rows.length ? h('h2', {}, 'Worth another look') : null,
    rows.length ? h('div', { class: 'rows' }, rows) : null,
    h(
      'div',
      { class: 'actions' },
      h('a', { class: 'btn', href: '#/' }, 'Done'),
      h(
        'button',
        {
          type: 'button',
          class: 'btn primary',
          onclick: () => {
            session.results = [];
            session.done = new Set();
            if (session.mode === 'confusables') startConfusables(session);
            else next(session);
          },
        },
        'Go again',
      ),
    ),
  );
}
