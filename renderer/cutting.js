// The Cutting room: every take as a card, in project folders across the top.

import { h, $, api, toast, fail, ask, prompt, menu, clock, when } from './kit.js';

let app;
const C = { projects: [], current: null, loading: false };
const el = {};

export function init(a) {
  app = a;
  el.projects = h('div', { class: 'projects glass' });
  el.takes = h('div', { id: 'takes' });
  $('#cutting').append(el.projects, el.takes);
}

export async function refresh() {
  if (C.loading) { C.again = true; return; }
  C.loading = true;
  try {
    C.projects = await api.call('library:list');
    if (C.current && !C.projects.some((p) => p.dir === C.current) && C.current !== 'all') C.current = null;
    render();
  } catch (e) { fail(e); }
  C.loading = false;
  if (C.again) { C.again = false; refresh(); }
}

export const projects = () => C.projects;

function render() {
  const all = C.projects.flatMap((p) => p.takes.map((t) => ({ ...t, project: p })));
  const pill = (label, dir, count) => {
    const b = h('button', { class: `pill${(C.current ?? 'all') === dir ? ' on' : ''}`, onclick: () => { C.current = dir; render(); } }, label, h('span', { class: 'faint' }, String(count)));
    if (dir !== 'all') {
      // Drag a take onto a project to file it there.
      b.addEventListener('dragover', (e) => { e.preventDefault(); b.classList.add('drop'); });
      b.addEventListener('dragleave', () => b.classList.remove('drop'));
      b.addEventListener('drop', (e) => { e.preventDefault(); b.classList.remove('drop'); const t = JSON.parse(e.dataTransfer.getData('text/opencam') || 'null'); if (t) move(t, dir); });
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); const p = C.projects.find((x) => x.dir === dir); menu(e.clientX, e.clientY, [{ label: 'Record new takes here', run: () => app.setProject(dir) }, { label: 'Show in folder', run: () => api.call('shell:open', dir) }]); });
    }
    return b;
  };
  el.projects.replaceChildren(
    h('div', { class: 'room-title', style: { marginRight: '8px' } }, 'Cutting room'),
    pill('All takes', 'all', all.length),
    ...C.projects.map((p) => pill(p.name, p.dir, p.takes.length)),
    h('button', { class: 'pill', title: 'A folder for a series, a client or a theme', onclick: () => newProject() }, '+ New project'),
  );
  const list = C.current && C.current !== 'all' ? all.filter((t) => t.project.dir === C.current) : all;
  list.sort((a, b) => (b.startedAt ?? b.id).localeCompare(a.startedAt ?? a.id));
  if (!list.length) {
    el.takes.replaceChildren(h('div', { class: 'empty-room' }, h('p', {}, 'No takes here yet.'), h('button', { class: 'pill primary', onclick: () => app.show('record') }, 'Record one')));
    return;
  }
  el.takes.replaceChildren(...list.map(card));
}

function card(t) {
  if (t.error) return h('div', { class: 'take-card glass' }, h('div', { class: 'info' }, h('div', { class: 'name' }, t.id), h('div', { class: 'meta' }, t.error)));
  const pic = h('div', { class: 'pic' }, h('span', { class: 'len' }, clock(t.duration)));
  const c = h('div', {
    class: 'take-card glass', draggable: 'true', title: 'Click to edit. Right-click for more.',
    onclick: () => app.openEditor(t.dir, t.id),
    oncontextmenu: (e) => { e.preventDefault(); takeMenu(e, t); },
    ondragstart: (e) => e.dataTransfer.setData('text/opencam', JSON.stringify({ dir: t.dir, id: t.id })),
  },
  pic,
  h('div', { class: 'info' },
    h('div', { class: 'name' }, t.title || t.id),
    h('div', { class: 'meta' }, [when(t.startedAt), t.width ? `${t.width}x${t.height}` : null, t.cuts ? `${t.cuts} cut${t.cuts === 1 ? '' : 's'}` : null, t.exports.length ? `${t.exports.length} export${t.exports.length === 1 ? '' : 's'}` : null, C.current === 'all' || !C.current ? t.project?.name : null].filter(Boolean).join('  ·  '))));
  if (t.hasMovie) api.call('take:thumb', t.dir, t.id).then((f) => { if (f) pic.style.backgroundImage = `url("${api.mediaURL(f)}")`; }).catch(() => {});
  return c;
}

function takeMenu(e, t) {
  const others = C.projects.filter((p) => p.dir !== t.dir);
  menu(e.clientX, e.clientY, [
    { label: 'Edit', run: () => app.openEditor(t.dir, t.id) },
    { label: 'Show in folder', run: () => api.call('shell:reveal', t.movie) },
    ...(t.exports.length ? [{ label: 'Show the exports', run: () => api.call('shell:reveal', t.exports.at(-1)) }] : []),
    'line',
    ...others.map((p) => ({ label: `Move to ${p.name}`, run: () => move(t, p.dir) })),
    'line',
    { label: 'Delete take...', danger: true, run: () => trash(t) },
  ]);
}

async function move(t, dir) {
  if (t.dir === dir) return;
  try {
    await api.call('take:move', t.dir, t.id, dir);
    toast(`Moved to ${C.projects.find((p) => p.dir === dir)?.name ?? 'the project'}.`, { seconds: 3 });
    refresh();
  } catch (e) { fail(e); }
}

async function trash(t) {
  const pick = await ask(`Delete ${t.title || t.id}?`, 'Its recordings, its edits and its exports go to the Recycle Bin. You can put them back from there.', ['Cancel', 'Delete'], { danger: true });
  if (pick !== 'Delete') return;
  try {
    await api.call('take:trash', t.dir, t.id);
    toast('In the Recycle Bin.', { seconds: 3 });
    refresh();
  } catch (e) { fail(e); }
}

async function newProject() {
  const name = await prompt('New project', '', { placeholder: 'A series, a client, a theme', ok: 'Make it' });
  if (!name?.trim()) return;
  try {
    const dir = await api.call('project:create', name.trim());
    C.current = dir;
    await refresh();
    app.setProject(dir);
  } catch (e) { fail(e); }
}

/** The newest take, for E in the Record room. */
export function latest() {
  return C.projects.flatMap((p) => p.takes).filter((t) => !t.error).sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))[0];
}
