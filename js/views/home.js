import { h, append } from '../ui.js';
import { loadAll } from '../data.js';
import { store } from '../db.js';
import { buildCards } from '../scheduler.js';
import { confusionPairs } from '../stats.js';

const DAY = 24 * 3600 * 1000;

export async function render(el) {
  const { people, attempts, tags } = await loadAll();
  const now = Date.now();

  if (!people.length) {
    append(el, 
      h(
        'section',
        { class: 'empty' },
        h('h1', {}, 'Learn the faces that matter'),
        h('p', {}, 'Add people with a photo or two. Everything stays on this device.'),
        h('a', { class: 'btn primary big', href: '#/people/new' }, '+ Add your first person'),
        h('a', { class: 'btn big', href: '#/people/photo', style: { marginTop: '10px' } }, 'Add from a group photo'),
      ),
    );
    return;
  }

  const cards = buildCards({ people, attempts, tags, directions: ['face', 'name'], now });
  const due = cards.filter((c) => c.stats.attempts === 0 || c.parts.overdue >= 1).length;
  const weak = cards.filter((c) => c.stats.ewma !== null && c.stats.ewma < 0.6).length;
  const today = attempts.filter((a) => now - a.at < DAY).length;
  const pairs = confusionPairs(attempts).length;
  const boosts = tags.filter((t) => t.boostUntil && new Date(t.boostUntil + 'T23:59:59') >= new Date());

  append(el, 
    h(
      'section',
      { class: 'summary' },
      stat(people.length, 'people'),
      stat(due, 'cards due'),
      stat(weak, 'shaky'),
      stat(today, 'today'),
    ),
    boosts.length
      ? h('p', { class: 'note boost' }, '⚡ Boosting ', boosts.map((t) => `${t.name} (until ${t.boostUntil})`).join(', '))
      : null,
    h(
      'section',
      { class: 'add-row' },
      h('a', { class: 'btn primary', href: '#/people/photo' }, 'Add from photo'),
      h('a', { class: 'btn', href: '#/people/new' }, '+ Add person'),
    ),
    h(
      'section',
      { class: 'modes' },
      mode('face', 'Face → Name', 'See a face, recall the name. Flip and grade yourself.'),
      mode('name', 'Name → Face', 'See a name, picture the face. Tracks your history per person.'),
      people.length >= 2
        ? mode('choice', 'Multiple choice', 'Pick the right name out of four. Learns who you mix up.')
        : null,
      people.length >= 2
        ? mode(
            'confusables',
            'Look-alikes',
            pairs ? `Side-by-side drill of the ${pairs} pair${pairs === 1 ? '' : 's'} you mix up most.` : 'Unlocks after you mix two people up in multiple choice or Face → Name.',
            !pairs,
          )
        : null,
    ),
    await backupNudge(people.length),
  );
}

function stat(n, label) {
  return h('div', { class: 'stat' }, h('strong', {}, String(n)), h('span', {}, label));
}

function mode(id, title, desc, disabled = false) {
  return h(
    disabled ? 'div' : 'a',
    { class: 'mode' + (disabled ? ' disabled' : ''), href: disabled ? null : `#/play/${id}` },
    h('strong', {}, title),
    h('span', {}, desc),
  );
}

async function backupNudge(count) {
  const last = await store.getMeta('lastBackup');
  const days = last ? Math.floor((Date.now() - last) / DAY) : null;
  if (count < 3 || (days !== null && days < 14)) return null;
  return h(
    'a',
    { class: 'note warn', href: '#/settings' },
    days === null ? 'You have never backed up. Your photos live only on this device. ' : `Last backup was ${days} days ago. `,
    h('u', {}, 'Back up now'),
  );
}
