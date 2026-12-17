import { h, append, clear, toast, navigate, rerender, starControl, tagInput } from '../ui.js';
import { store, uid } from '../db.js';
import { loadAll } from '../data.js';
import { resizeImage, photoUrl, forgetPhoto, takePendingPhoto } from '../images.js';

export async function render(el, { id, query, isCurrent }) {
  const { people, tagNames } = await loadAll();
  if (!isCurrent()) return;
  const existing = id ? people.find((p) => p.id === id) : null;
  if (id && !existing) {
    append(el, h('p', {}, 'That person no longer exists. ', h('a', { href: '#/people' }, 'Back to people')));
    return;
  }

  const person = existing
    ? structuredClone(existing)
    : { id: uid(), name: '', photoIds: [], tags: [], context: '', features: '', importance: { face: 0, name: 0 }, createdAt: Date.now() };
  person.importance = { face: 0, name: 0, ...person.importance };

  // Photo changes are staged until Save so Cancel really cancels.
  // Each entry: {id, url, blob?} where blob is set for not-yet-saved photos.
  const photos = await Promise.all(person.photoIds.map(async (pid) => ({ id: pid, url: await photoUrl(pid) })));
  const removed = [];
  let dirty = false;

  // Arriving from "Add from photo" with a photo that had no detectable faces.
  const handedOver = !existing && query && query.get('from') === 'photo' ? takePendingPhoto() : null;
  if (handedOver) {
    try {
      const blob = await resizeImage(handedOver);
      photos.push({ id: uid(), blob, url: URL.createObjectURL(blob) });
      dirty = true;
    } catch {
      toast("Couldn't read that photo");
    }
  }

  const photoStrip = h('div', { class: 'photo-strip' });
  const fileInput = h('input', {
    type: 'file',
    accept: 'image/*',
    multiple: true,
    hidden: true,
    onchange: async (e) => {
      const files = [...e.target.files];
      e.target.value = '';
      for (const f of files) {
        try {
          const blob = await resizeImage(f);
          photos.push({ id: uid(), blob, url: URL.createObjectURL(blob) });
          dirty = true;
        } catch (err) {
          toast(`Couldn't read ${f.name}`);
        }
      }
      drawPhotos();
    },
  });

  function drawPhotos() {
    clear(
      photoStrip,
      photos.map((p, i) =>
        h(
          'figure',
          { class: 'thumb' + (i === 0 ? ' primary' : '') },
          h('img', { src: p.url, alt: `Photo ${i + 1}` }),
          i === 0
            ? h('figcaption', {}, 'Main')
            : h(
                'button',
                {
                  type: 'button',
                  class: 'thumb-btn left',
                  'aria-label': 'Make main photo',
                  onclick: () => {
                    photos.unshift(...photos.splice(i, 1));
                    dirty = true;
                    drawPhotos();
                  },
                },
                '★',
              ),
          h(
            'button',
            {
              type: 'button',
              class: 'thumb-btn',
              'aria-label': 'Remove photo',
              onclick: () => {
                const [p] = photos.splice(i, 1);
                if (!p.blob) removed.push(p.id);
                dirty = true;
                drawPhotos();
              },
            },
            '×',
          ),
        ),
      ),
      h(
        'button',
        { type: 'button', class: 'thumb add', onclick: () => fileInput.click() },
        h('span', { 'aria-hidden': 'true' }, '+'),
        photos.length ? 'More photos' : 'Add photo',
      ),
    );
  }

  const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('small', {}, hint) : null);
  const text = (key, attrs) =>
    h(attrs.rows ? 'textarea' : 'input', {
      ...attrs,
      value: person[key] || '',
      oninput: (e) => {
        person[key] = e.target.value;
        dirty = true;
      },
    });

  const nameInput = text('name', { type: 'text', required: true, autocomplete: 'off', autocapitalize: 'words', placeholder: 'Their name' });

  async function save(addAnother = false) {
    person.name = person.name.trim();
    if (!person.name) {
      toast('Add a name first');
      nameInput.focus();
      return;
    }
    if (!photos.length) {
      toast('Add at least one photo');
      return;
    }
    for (const p of photos) if (p.blob) await store.put('photos', { id: p.id, personId: person.id, blob: p.blob });
    for (const pid of removed) {
      await store.delete('photos', pid);
      forgetPhoto(pid);
    }
    person.photoIds = photos.map((p) => p.id);
    person.context = (person.context || '').trim();
    person.features = (person.features || '').trim();
    await store.put('people', person);
    dirty = false;
    toast(existing ? 'Saved' : `Added ${person.name}`);
    if (addAnother && location.hash === '#/people/new') rerender();
    else navigate(addAnother ? '#/people/new' : '#/people');
  }

  async function remove() {
    if (!confirm(`Delete ${existing.name} and all their history?`)) return;
    for (const pid of existing.photoIds) forgetPhoto(pid);
    await store.deletePerson(existing.id);
    dirty = false;
    toast('Deleted');
    navigate('#/people');
  }

  append(el, 
    h('h1', {}, existing ? `Edit ${existing.name}` : 'Add person'),
    fileInput,
    photoStrip,
    h('p', { class: 'muted small' }, 'Several photos from different days and angles help more than one perfect shot.'),
    field('Name', nameInput),
    h(
      'details',
      { class: 'optional', open: !!(existing && (existing.tags.length || existing.context || existing.features)) },
      h('summary', {}, 'Optional details'),
      field('Groups', tagInput(person.tags, () => tagNames, (t) => ((person.tags = t), (dirty = true)))),
      field('Where you know them from', text('context', { rows: 2, placeholder: 'Coworker on the data team, met at the offsite' })),
      field(
        'Distinguishing features',
        text('features', { rows: 2, placeholder: 'Red curly hair, round glasses, deep voice, very tall' }),
        'Shown on the back of the card. Hair, glasses, voice, height, and gait are all fair game.',
      ),
    ),
    h(
      'fieldset',
      { class: 'importance' },
      h('legend', {}, 'Priority'),
      h(
        'div',
        { class: 'imp-row' },
        h('span', {}, 'Recognize their face'),
        starControl(person.importance.face, (v) => ((person.importance.face = v), (dirty = true)), { label: 'Face priority' }),
      ),
      h(
        'div',
        { class: 'imp-row' },
        h('span', {}, 'Remember their name'),
        starControl(person.importance.name, (v) => ((person.importance.name = v), (dirty = true)), { label: 'Name priority' }),
      ),
      h('small', {}, 'Each star doubles how often this card comes up.'),
    ),
    h(
      'div',
      { class: 'actions sticky' },
      existing ? h('button', { type: 'button', class: 'btn danger', onclick: remove }, 'Delete') : null,
      h('a', { class: 'btn', href: '#/people' }, 'Cancel'),
      existing ? null : h('button', { type: 'button', class: 'btn', onclick: () => save(true) }, 'Save + new'),
      h('button', { type: 'button', class: 'btn primary', onclick: () => save() }, 'Save'),
    ),
  );
  drawPhotos();
  if (!existing) nameInput.focus();

  const warn = (e) => {
    if (dirty) e.preventDefault();
  };
  window.addEventListener('beforeunload', warn);
  return () => {
    window.removeEventListener('beforeunload', warn);
    for (const p of photos) if (p.blob) URL.revokeObjectURL(p.url);
  };
}
