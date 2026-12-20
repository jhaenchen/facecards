// Add from photo: pick a group photo or screenshot, find the faces on this
// device, and name each one to add it as a new person or a new photo of
// someone you already have. Faces that look like someone you already have
// come prefilled as a suggestion; nothing is saved until you tap Save.

import { h, append, clear, toast, navigate } from '../ui.js';
import { store, uid } from '../db.js';
import { loadAll } from '../data.js';
import { decodeImage, resizeImage, setPendingPhoto } from '../images.js';
import { score, normalizeTag } from '../fuzzy.js';
import { cropBox } from '../facebox.js';
import { rankPeople, suggestMatch, resolveClashes } from '../match.js';

// Long edge of the working copy. Big enough for sharp crops of small faces,
// small enough to stay under iPhone Safari's canvas memory limits.
const WORK_EDGE = 3072;
const THUMB_PX = 160;
const MAX_MATCHES = 3;
// Only mention the catch-up embedding of stored photos if it takes longer than this.
const PROGRESS_DELAY_MS = 700;

export async function render(el, { isCurrent }) {
  const { people } = await loadAll();
  if (!isCurrent()) return;
  const byId = new Map(people.map((p) => [p.id, p]));
  // Loaded on demand so normal startup never pays for the detector or the face model.
  const loadDetect = () => import('../detect.js');
  const loadEmbed = () => import('../embed.js');
  loadDetect()
    .then((m) => m.preloadDetector())
    .catch(() => {});

  let canvas = null;
  let faces = [];
  let busy = false;
  let scanSeq = 0;

  const status = h('p', { class: 'muted', role: 'status' });
  const matchStatus = h('p', { class: 'muted small', role: 'status' });

  // Embeddings of everyone's stored photos, built while the user picks a photo.
  // Resolves to [] if the face model can't load; adding from a photo still works without matching.
  const startedAt = Date.now();
  const gallery = people.length
    ? loadEmbed()
        .then((m) =>
          m.loadGallery(people, {
            keepGoing: isCurrent,
            onProgress: (done, total) => {
              if (done === total) matchStatus.textContent = '';
              else if (Date.now() - startedAt > PROGRESS_DELAY_MS) matchStatus.textContent = `Learning faces from your photos: ${done} of ${total}`;
            },
          }),
        )
        .catch((err) => {
          console.error(err);
          matchStatus.textContent = "Face matching isn't available right now. You can still name faces by hand.";
          return [];
        })
    : Promise.resolve([]);
  // Keeps the model warm for the photo's faces even when there's no one to compare against yet.
  if (!people.length) loadEmbed().then((m) => m.preloadEmbedder()).catch(() => {});
  const list = h('div', { class: 'face-list' });
  const actions = h('div', { class: 'actions sticky', hidden: true });
  const fileInput = h('input', {
    type: 'file',
    accept: 'image/*',
    hidden: true,
    onchange: (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) scan(file);
    },
  });
  const pick = h('button', { type: 'button', class: 'btn primary big', onclick: () => fileInput.click() }, 'Choose photo');

  async function scan(file) {
    const seq = ++scanSeq;
    clear(list);
    actions.hidden = true;
    faces = [];
    status.textContent = 'Finding faces…';
    pick.disabled = true;
    try {
      canvas = await toCanvas(file);
      const { detectFaces } = await loadDetect();
      const boxes = await detectFaces(canvas);
      if (!isCurrent()) return;
      if (!boxes.length) return noFaces(file);
      faces = boxes.map((box) => ({ box, name: '', target: null, skipped: false, embedding: null }));
      status.textContent = `Found ${faces.length} ${faces.length === 1 ? 'face' : 'faces'}. Name the ones you want to add and skip the rest.`;
      append(list, faces.map(faceCard));
      drawActions();
      list.querySelector('input').focus();
      matchFaces(seq).catch((err) => console.error(err));
    } catch (err) {
      console.error(err);
      status.textContent = "Couldn't look for faces in that photo. You can still add it the usual way.";
      append(list, h('button', { type: 'button', class: 'btn wide', onclick: () => handOver(file) }, 'Add as a single photo'));
    } finally {
      pick.disabled = false;
      pick.textContent = 'Choose another photo';
    }
  }

  // Embed each face and suggest who it might be. Runs after the cards are up,
  // so naming can start right away; a card the user already typed in keeps its name.
  async function matchFaces(seq) {
    const stale = () => !isCurrent() || seq !== scanSeq;
    if (people.length) matchStatus.textContent = 'Looking for people you already have…';
    const embed = await loadEmbed();
    const known = await gallery;
    if (stale()) return;
    const ranked = [];
    for (let i = 0; i < faces.length; i++) {
      if (faces.length > 1) matchStatus.textContent = known.length ? `Comparing faces with your people: ${i + 1} of ${faces.length}` : '';
      const vector = await embed.embedFace(canvas, faces[i].box);
      if (stale()) return;
      faces[i].embedding = { model: embed.MODEL_ID, vector };
      ranked.push(rankPeople(vector, known));
    }
    matchStatus.textContent = '';
    const suggestions = resolveClashes(ranked.map((r) => suggestMatch(r)));
    suggestions.forEach((s, i) => s && faces[i].suggest(s));
  }

  function noFaces(file) {
    status.textContent = 'No faces found in that photo.';
    append(
      list,
      h('button', { type: 'button', class: 'btn primary wide', onclick: () => handOver(file) }, 'Add as a single photo'),
      h('p', { class: 'muted small' }, 'Opens the regular add form with this photo, uncropped.'),
    );
  }

  function handOver(file) {
    setPendingPhoto(file);
    navigate('#/people/new?from=photo');
  }

  function faceCard(face, i) {
    const thumb = h('canvas', { class: 'face-crop', width: THUMB_PX, height: THUMB_PX, 'aria-label': `Face ${i + 1}` });
    const c = cropBox(face.box, canvas.width, canvas.height);
    thumb.getContext('2d').drawImage(canvas, c.x, c.y, c.w, c.h, 0, 0, THUMB_PX, THUMB_PX);

    const choices = h('div', { class: 'chips' });
    const input = h('input', {
      type: 'text',
      placeholder: 'Name',
      autocomplete: 'off',
      autocapitalize: 'words',
      enterkeyhint: 'next',
      'aria-label': `Name for face ${i + 1}`,
      oninput: (e) => {
        face.name = e.target.value;
        // An exact name match is almost certainly the same person; anything fuzzier waits for a tap.
        const best = matchesFor(face.name)[0];
        face.target = best && normalizeTag(best.name) === normalizeTag(face.name) ? best.id : 'new';
        drawChoices();
        drawActions();
      },
      onkeydown: (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const inputs = [...list.querySelectorAll('input:not(:disabled)')];
        const next = inputs[inputs.indexOf(input) + 1];
        if (next) next.focus();
        else input.blur();
      },
    });
    const skip = h('button', { type: 'button', class: 'link', onclick: () => setSkipped(!face.skipped) }, 'Skip');
    const hint = h('div', { class: 'match-hint', hidden: true });
    const card = h('div', { class: 'face-card' }, thumb, h('div', { class: 'face-fields' }, input, hint, choices, skip));

    function choose(person) {
      input.value = face.name = person.name;
      face.target = person.id;
      drawChoices();
      drawActions();
    }

    // Show a match suggestion from matchFaces. Prefills the name unless the user
    // has already typed one or the same person fits another face better.
    face.suggest = (s) => {
      const person = byId.get(s.personId);
      if (!person) return;
      const prefill = s.prefill && !face.name.trim() && !face.skipped;
      if (prefill) choose(person);
      const others = s.candidates.map((id) => byId.get(id)).filter((p) => p && (!prefill || p.id !== person.id));
      const word = s.confidence === 'likely' ? 'Likely' : 'Maybe';
      const clash = s.clashWith.map((j) => j + 1).join(' and ');
      let text;
      if (!s.prefill) text = `Could be ${person.name}, but face ${clash} looks more like them.`;
      else if (clash) text = `${word} ${person.name}. Face ${clash} also looks like them, so check both.`;
      else text = `${word} ${person.name}, from your photos.${prefill ? '' : ' Tap to use it.'}`;
      const candidateChips = (prefill ? others : [person, ...others.filter((p) => p.id !== person.id)]).map((p) =>
        h('button', { type: 'button', class: 'chip', onclick: () => !face.skipped && choose(p) }, p.name),
      );
      clear(hint, h('span', { class: 'match-' + s.confidence }, text), candidateChips.length ? h('div', { class: 'chips' }, candidateChips) : null);
      hint.hidden = false;
      card.classList.toggle('suggested', prefill);
    };

    function setSkipped(on) {
      face.skipped = on;
      card.classList.toggle('skipped', on);
      input.disabled = on;
      skip.textContent = on ? 'Undo skip' : 'Skip';
      drawChoices();
      drawActions();
    }

    function drawChoices() {
      const name = face.name.trim();
      if (!name || face.skipped) return clear(choices);
      const chip = (target, label) =>
        h(
          'button',
          {
            type: 'button',
            class: 'chip' + (face.target === target ? ' on' : ''),
            'aria-pressed': String(face.target === target),
            onclick: () => {
              face.target = target;
              drawChoices();
            },
          },
          label,
        );
      clear(choices, matchesFor(name).map((p) => chip(p.id, `Add to ${p.name}`)), chip('new', `New: ${name}`));
    }

    return card;
  }

  // Existing people whose name fuzzy-matches, best first.
  function matchesFor(name) {
    if (!name.trim()) return [];
    return people
      .map((p) => ({ p, s: score(name, p.name) }))
      .filter(({ s }) => s !== null)
      .sort((a, b) => a.s - b.s)
      .slice(0, MAX_MATCHES)
      .map(({ p }) => p);
  }

  const named = () => faces.filter((f) => !f.skipped && f.name.trim());

  function drawActions() {
    const n = named().length;
    actions.hidden = false;
    clear(
      actions,
      h('a', { class: 'btn', href: '#/people' }, 'Cancel'),
      h('button', { type: 'button', class: 'btn primary', disabled: !n || busy, onclick: save }, n ? `Save ${n}` : 'Save'),
    );
  }

  async function save() {
    if (busy) return;
    busy = true;
    drawActions();
    try {
      const touched = new Map();
      const created = new Map(); // normalized name -> new person, so one name typed twice is one person
      for (const face of named()) {
        const name = face.name.trim().replace(/\s+/g, ' ');
        let person = face.target !== 'new' ? people.find((p) => p.id === face.target) : null;
        if (!person) person = created.get(normalizeTag(name));
        if (!person) {
          person = newPerson(name);
          created.set(normalizeTag(name), person);
        }
        const blob = await resizeImage(await cropToBlob(canvas, cropBox(face.box, canvas.width, canvas.height)));
        const photoId = uid();
        // The embedding from the full-size photo is better than one redone from the saved crop later.
        const photo = { id: photoId, personId: person.id, blob };
        if (face.embedding) photo.face = face.embedding;
        await store.put('photos', photo);
        person.photoIds = [...(person.photoIds || []), photoId];
        touched.set(person.id, person);
      }
      for (const person of touched.values()) await store.put('people', person);
      const added = created.size;
      const updated = touched.size - added;
      const parts = [added && `${added} new ${added === 1 ? 'person' : 'people'}`, updated && `new photos for ${updated}`];
      toast(`Saved ${parts.filter(Boolean).join(' and ')}`);
      navigate('#/people');
    } catch (err) {
      console.error(err);
      toast(`Couldn't save: ${err.message}`);
      busy = false;
      drawActions();
    }
  }

  append(
    el,
    h('h1', {}, 'Add from photo'),
    h('p', { class: 'muted small' }, 'Pick a group photo or a screenshot. Faces are found and matched to your people on this device, and the photo is never uploaded.'),
    fileInput,
    pick,
    status,
    matchStatus,
    list,
    actions,
  );
}

function newPerson(name) {
  return { id: uid(), name, photoIds: [], tags: [], context: '', features: '', importance: { face: 0, name: 0 }, createdAt: Date.now() };
}

// Draw the picked file upright onto a canvas no larger than WORK_EDGE.
async function toCanvas(file) {
  const source = await decodeImage(file);
  const scale = Math.min(1, WORK_EDGE / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(source.width * scale);
  canvas.height = Math.round(source.height * scale);
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  if (source.close) source.close();
  return canvas;
}

// Cut one crop out of the working canvas. Encoded at high quality because
// resizeImage re-encodes it at the app's usual size and quality.
function cropToBlob(canvas, c) {
  const out = document.createElement('canvas');
  out.width = c.w;
  out.height = c.h;
  out.getContext('2d').drawImage(canvas, c.x, c.y, c.w, c.h, 0, 0, c.w, c.h);
  return new Promise((resolve, reject) =>
    out.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode image'))), 'image/jpeg', 0.95),
  );
}
