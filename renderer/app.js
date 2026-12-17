// The window: the rooms in the sidebar, the keys, Settings and How to.

import { h, $, api, toast, fail, menu, typing } from './kit.js';
import * as record from './record.js';
import * as cutting from './cutting.js';
import * as editor from './editor.js';

const app = {
  settings: {},
  // What modules add (renderer/modules/*.js, docs/MODULES.md).
  hooks: {
    editorPanels: [], // { id, title, mount(el, ed), refresh?(ed) }
    editorMenu: [], // (ed) => [{ label, run }]
    exportKinds: [], // { label, kind } or { label, run(ed) }
    overlays: [], // { mount(playerEl, ed), frame?(t, ed), open?(ed) }
    timelineRows: [], // { draw(g, view, ed, box), hit?(x, y, view, ed) } drawn over the timeline
    editorKeys: [], // (e, ed) => true when used
    onTakeOpen: [], // (ed) => void
    onChange: [], // (ed, name) => void, after every change
    recordKeys: [], // (e, rec) => true when used
    recordToolbar: [], // (el, rec) => void
    recordStart: [], recordStop: [], // (rec, info) => void; recordStop also gets the saved { dir, id }
    recordFrame: [], // (rec, t) => void, every frame while the Record room is open
    settings: [], // { title, mount(el) }
    rooms: [], // { id, title, icon (svg), mount(el), shown?() }
  },
  modules: {},
  room: 'record',
  projectDir: null,
  show,
  openEditor: (dir, id) => { show('editor'); editor.open(dir, id); },
  openLatest: () => { const t = cutting.latest(); if (t) app.openEditor(t.dir, t.id); else toast('No takes yet.'); },
  refreshLibrary: () => cutting.refresh(),
  project: () => app.projectDir,
  projectName: () => cutting.projects().find((p) => p.dir === app.projectDir)?.name ?? 'Unsorted',
  setProject(dir) {
    app.projectDir = dir;
    api.call('settings:set', { project: dir });
    record.setProjectLabel(app.projectName());
    toast(`New takes go in ${app.projectName()}.`, { seconds: 3 });
  },
  pickProject(e) {
    const r = e.currentTarget.getBoundingClientRect();
    menu(r.left, r.bottom + 6, cutting.projects().map((p) => ({ label: `${p.dir === app.projectDir || (!app.projectDir && p.inbox) ? '✓ ' : ''}${p.name}`, run: () => app.setProject(p.inbox ? null : p.dir) })));
  },
};

function show(room) {
  if (room !== 'editor') editor.pause();
  app.room = room;
  for (const sec of document.querySelectorAll('main > .room')) sec.classList.toggle('hidden', sec.id !== room);
  app.hooks.rooms.find((r) => r.id === room)?.shown?.();
  document.querySelectorAll('.room-link').forEach((b) => b.classList.toggle('on', b.dataset.room === room || (room === 'editor' && b.dataset.room === 'cutting')));
  record.shown(room === 'record');
  if (room === 'cutting') cutting.refresh();
}

// Settings

const WALLS = ['sky', 'night', 'forest', 'studio'];

function setWall(w) {
  document.body.className = `wall-${w}`;
}

async function renderSettings() {
  renderSettingsCore();
  for (const sec of app.hooks.settings) {
    const box = h('div', { class: 'glass panel', style: { marginTop: '10px' } }, h('div', { class: 'label', style: { marginBottom: '6px' } }, sec.title));
    $('#settings').append(box);
    try { sec.mount(box); } catch (e) { fail(e); }
  }
}
app.renderSettings = renderSettings;

function renderSettingsCore() {
  const s = app.settings;
  const root = $('#settings');
  root.style.overflow = 'auto';
  const rootPath = h('div', { class: 'quiet' }, s.root);
  const tools = s.tools ?? {};
  const field = (label, help, control) => h('div', { class: 'setting' }, h('div', {}, h('div', {}, label), help ? h('div', { class: 'help' }, help) : null), control);
  const model = h('select', { class: 'kit-field', onchange: () => save({ whisperModel: model.value }) },
    ...[['tiny', 'Tiny: fastest, rough'], ['base', 'Base: fast'], ['small', 'Small: good, the default'], ['medium', 'Medium: better, slower'], ['large-v3-turbo', 'Large turbo: best, needs a fast PC']].map(([v, l]) => h('option', { value: v }, l)));
  model.value = s.whisperModel;
  const lang = h('input', { class: 'kit-field', placeholder: 'Found by itself', value: s.language ?? '', onchange: () => save({ language: lang.value.trim() || null }) });
  const python = h('input', { class: 'kit-field', placeholder: 'python', value: s.python ?? '', onchange: () => save({ python: python.value.trim() || null }) });
  const atLeast = h('input', { class: 'kit-field', type: 'number', step: '0.1', min: '0.2', value: s.pause?.atLeast ?? 0.7, style: { width: '90px' }, onchange: () => save({ pause: { ...(s.pause ?? {}), atLeast: Number(atLeast.value) } }) });
  const leave = h('input', { class: 'kit-field', type: 'number', step: '0.05', min: '0.06', value: s.pause?.leave ?? 0.2, style: { width: '90px' }, onchange: () => save({ pause: { ...(s.pause ?? {}), leave: Number(leave.value) } }) });
  root.replaceChildren(
    h('div', { class: 'room-title' }, 'Settings'),
    h('div', { class: 'glass panel' },
      field('Recordings go in', 'Projects are folders here. A take is the camera\'s movie, the mic\'s WAV and a JSON file, the same as on a Mac.', h('div', { class: 'row' }, h('div', { class: 'grow' }, rootPath),
        h('button', { class: 'pill small', onclick: async () => { const p = await api.call('settings:chooseRoot').catch(fail); if (p) { app.settings.root = p; rootPath.textContent = p; app.projectDir = null; cutting.refresh(); } } }, 'Choose...'),
        h('button', { class: 'pill small', onclick: () => api.call('shell:open', s.root) }, 'Open'))),
      field('Wallpaper', 'Behind the window only. It is never in your video.', h('div', { class: 'walls' }, ...WALLS.map((w) => h('button', { class: `wall-${w}${(s.wall ?? 'sky') === w ? ' on' : ''}`, title: w, onclick: () => { setWall(w); save({ wall: w }); renderSettings(); } })))),
      field('Transcript', 'Speech to text runs on this PC with Whisper. A bigger model is more exact and slower. With an NVIDIA card it uses the card when it can.', model),
      field('Language', 'Two letters, like en or de. Leave it empty to have it found.', lang),
      field('Python', 'Only if Python is not on your PATH: the full path to python.exe.', python),
      field('Pauses', 'Clean up finds silences at least this long, in seconds, and leaves this much of each.', h('div', { class: 'row' }, 'At least', atLeast, 'Leave', leave)),
      field('Tools', null, h('div', { class: 'quiet', style: { fontSize: '12.5px' } },
        h('div', {}, tools.ffmpeg ? `ffmpeg: ${tools.ffmpeg}` : 'ffmpeg was not found. Run scripts\\setup.ps1, or install it with: winget install Gyan.FFmpeg'),
        h('div', {}, `Settings file: in the app's own folder. Keys: How to.`))),
    ),
  );
}

async function save(patch) {
  try { app.settings = { ...app.settings, ...(await api.call('settings:set', patch)) }; } catch (e) { fail(e); }
}

function renderHowTo() {
  const keys = (title, rows) => [h('h3', {}, title), ...rows.flatMap(([k, d]) => [h('div', {}, ...k.split(' / ').flatMap((x, i) => [i ? ' ' : null, h('kbd', {}, x)])), h('div', { class: 'quiet' }, d)])];
  $('#howto').replaceChildren(
    h('div', { class: 'room-title' }, 'How to', h('span', { class: 'sub' }, 'Cut the bad parts while you record, not after.')),
    h('div', { class: 'glass panel', style: { maxWidth: '820px' } },
      h('p', {}, 'Record in the Record room. Flub a sentence, press X, say it again and keep talking. When you stop, the bad ones are already cut. In the Cutting room, click a take to edit it: Clean up finds the pauses, the ums and the lines you said twice, and you see each one before it is cut. Your recording is never changed. Every cut can come back.'),
      h('div', { class: 'keys' },
        ...keys('Recording', [
          ['R', 'Record at your camera\'s own size'], ['Space', 'Pause and resume, all in one video'], ['Ctrl+.', 'Stop and save'],
          ['Ctrl+R', 'Restart: throw this try away and go again'], ['Ctrl+Delete', 'Cancel: stop and don\'t keep it'], ['E', 'Stop and go edit it now'],
          ['M', 'Mute the mic. The muted part is silent'], ['X', 'Scrap: cut the sentence you just flubbed. Again for the one before'],
          ['I / O', 'Mark a longer bad part, start and end'], ['K', 'Star a good moment'], ['Ctrl+Z', 'Undo the last mark'],
          ['Alt+Left / Alt+Right', 'Move the mark you just made. Add Shift for its end'],
          ['Ctrl+N / Ctrl+E / Ctrl+O', 'Write, edit or open a script. Double-click a line to edit it'],
          ['T', 'Teleprompter beside the picture, over it, or off'], ['Up / Down', 'Move the script a line'], ['B', 'Go back a line in the script and mark the bad try'], ['+ / -', 'Teleprompter text size'],
        ]),
        ...keys('Editing a take', [
          ['Space', 'Play and pause, with the cuts skipped'], ['I / O', 'Cut from here to there'], ['Drag', 'Pick a part on the timeline, or words in the transcript. Delete cuts it'],
          ['S', 'Split here'], ['Delete', 'With nothing picked: delete the part between two splits'], ['Double-click a cut', 'Put it back, or cut it again'],
          ['H', 'Hide or show the cuts'], ['K', 'Star here'], ['Ctrl++ / Ctrl+- / Ctrl+0', 'Zoom in, zoom out, show the whole take. Ctrl+wheel zooms too'],
          ['Ctrl+Z / Ctrl+Shift+Z', 'Undo and redo, even after you quit'], ['Left / Right', 'A frame back or on. Shift for 5 seconds'],
        ]))),
  );
}

/** Each module in renderer/modules/ gets `install(app)` before the rooms are made. */
async function loadModules() {
  let names = [];
  try { names = await api.call('app:modules'); } catch {}
  for (const n of names) {
    try {
      const m = await import(`./modules/${n}`);
      app.modules[n.replace(/\.js$/, '')] = m;
      await m.install?.(app);
    } catch (e) { console.error(`module ${n}`, e); toast(`The ${n} part did not load: ${e.message}`, { bad: true }); }
  }
}

function addRoom(r) {
  const sec = h('section', { id: r.id, class: 'room hidden' });
  $('main').append(sec);
  const link = h('button', { class: 'room-link', 'data-room': r.id, html: `${r.icon ?? ''}${r.title}`, onclick: () => show(r.id) });
  $('#sidebar .spacer').before(link);
  try { r.mount(sec); } catch (e) { fail(e); }
}

// Keys go to the room that is open.
addEventListener('keydown', (e) => {
  if (typing(e)) return;
  let used = false;
  if (app.room === 'record') used = record.key(e);
  else if (app.room === 'editor') used = editor.key(e);
  else app.hooks.rooms.find((r) => r.id === app.room)?.key?.(e) && (used = true);
  if (used) e.preventDefault();
});

document.querySelectorAll('.room-link').forEach((b) => b.addEventListener('click', () => show(b.dataset.room)));

api.on('recovered', (found) => {
  for (const f of found) {
    if (f.error) toast(`A take cut short, ${f.id}, could not be finished: ${f.error}`, { bad: true, seconds: 12 });
    else toast(`${f.id} was cut short last time. It is saved up to that moment.`, { seconds: 10 });
  }
  cutting.refresh();
});

(async () => {
  try { app.settings = await api.call('settings:get'); } catch (e) { fail(e); }
  setWall(app.settings.wall ?? 'sky');
  app.projectDir = app.settings.project ?? null;
  await loadModules();
  cutting.init(app);
  editor.init(app);
  record.init(app);
  for (const r of app.hooks.rooms) addRoom(r);
  renderHowTo();
  renderSettings();
  await cutting.refresh();
  if (!cutting.projects().some((p) => p.dir === app.projectDir)) app.projectDir = null;
  show('record');
  if (!app.settings.tools?.ffmpeg) toast('ffmpeg was not found, so takes can\'t be saved. Run scripts\\setup.ps1.', { bad: true, seconds: 20 });
})();
