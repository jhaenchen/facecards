import { h, append, clear, toast } from '../ui.js';
import { store, storageInfo, requestPersistence } from '../db.js';
import { loadAll, setTagBoost } from '../data.js';
import { forgetAllPhotos } from '../images.js';
import { isBoostActive } from '../scheduler.js';

export async function render(el, { isCurrent }) {
  const { people, tags, tagNames } = await loadAll();
  const info = await storageInfo();
  const lastBackup = await store.getMeta('lastBackup');
  if (!isCurrent()) return;

  const tagsByName = new Map(tags.map((t) => [t.name, t]));
  const counts = Object.fromEntries(tagNames.map((t) => [t, people.filter((p) => (p.tags || []).includes(t)).length]));

  const boostRows = tagNames.map((name) => {
    const t = tagsByName.get(name);
    const active = isBoostActive(t, Date.now());
    const input = h('input', {
      type: 'date',
      value: (t && t.boostUntil) || '',
      min: new Date().toISOString().slice(0, 10),
      'aria-label': `Boost ${name} until`,
      onchange: async (e) => {
        await setTagBoost(name, e.target.value || null);
        toast(e.target.value ? `Boosting ${name} until ${e.target.value}` : `Boost removed from ${name}`);
      },
    });
    return h(
      'div',
      { class: 'row boost-row' + (active ? ' active' : '') },
      h('span', {}, name, h('small', { class: 'muted' }, ` ${counts[name]} ${counts[name] === 1 ? 'person' : 'people'}`)),
      input,
    );
  });

  const importInput = h('input', {
    type: 'file',
    accept: 'application/json,.json',
    hidden: true,
    onchange: async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try {
        const data = JSON.parse(await f.text());
        if (!confirm(`Replace everything on this device with this backup (${data.people.length} people)?`)) return;
        await store.import(data);
        forgetAllPhotos();
        toast('Backup restored');
        location.hash = '#/people';
      } catch (err) {
        toast(`Import failed: ${err.message}`);
      }
    },
  });

  async function doExport() {
    const data = await store.export();
    const file = new File([JSON.stringify(data)], `facecards-backup-${new Date().toISOString().slice(0, 10)}.json`, { type: 'application/json' });
    // The share sheet lets you save to Files / iCloud / Drive on phones.
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Facecards backup' });
      } catch (err) {
        if (err.name === 'AbortError') return;
        download(file);
      }
    } else download(file);
    await store.setMeta('lastBackup', Date.now());
    toast('Backup created');
  }

  async function doReset() {
    if (!confirm('Delete ALL people, photos, and history from this device?')) return;
    if (prompt('Type DELETE to confirm') !== 'DELETE') return;
    await store.reset();
    forgetAllPhotos();
    toast('Everything deleted');
    location.hash = '#/';
  }

  const persistLine = h('p', { class: 'small' });
  const drawPersist = (ok) =>
    clear(
      persistLine,
      ok
        ? '✓ Storage is marked persistent, so the browser will not clear it to save space.'
        : h('span', {}, 'Storage is not marked persistent yet. Installing to your home screen helps (Share → Add to Home Screen). ', h('button', { type: 'button', class: 'link', onclick: async () => drawPersist(await requestPersistence()) }, 'Ask again')),
    );
  drawPersist(info.persisted);

  append(el, 
    h('h1', {}, 'Settings'),
    h(
      'section',
      { class: 'panel' },
      h('h2', {}, 'Event boost'),
      h('p', { class: 'muted small' }, 'Got a wedding or a new job coming up? Pick a date and everyone in that group comes up 3× as often until then.'),
      boostRows.length ? h('div', { class: 'rows' }, boostRows) : h('p', { class: 'muted small' }, 'Add groups to people to use this.'),
    ),
    h(
      'section',
      { class: 'panel' },
      h('h2', {}, 'Backup'),
      h('p', { class: 'small' }, 'Photos and history live only in this browser. Back up to move to a new phone or protect against the browser clearing data.'),
      h('p', { class: 'muted small' }, lastBackup ? `Last backup: ${new Date(lastBackup).toLocaleDateString()}` : 'Never backed up.'),
      h(
        'div',
        { class: 'actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: doExport }, 'Back up'),
        h('button', { type: 'button', class: 'btn', onclick: () => importInput.click() }, 'Restore'),
      ),
      importInput,
    ),
    h(
      'section',
      { class: 'panel' },
      h('h2', {}, 'Storage'),
      h('p', { class: 'small' }, `${people.length} people · ${formatBytes(info.usage)} used`),
      persistLine,
    ),
    h('section', { class: 'panel' }, h('h2', {}, 'Danger zone'), h('button', { type: 'button', class: 'btn danger', onclick: doReset }, 'Delete everything')),
  );
}

function download(file) {
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function formatBytes(n) {
  if (!n) return '0 KB';
  if (n < 1e6) return `${Math.round(n / 1e3)} KB`;
  return `${(n / 1e6).toFixed(1)} MB`;
}
