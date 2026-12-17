// The editor: one take, with its cuts. The recording is never changed: every edit is data saved in the take's document.

import { h, $, api, toast, fail, ask, menu, clock, icon } from './kit.js';
import * as T from '../lib/core/timeline.js';
import { Player } from './player.js';

let app;
const E = {
  take: null, // { dir, id, doc, edit, words, movie, wav, proxy, length }
  peaks: null, rate: 50,
  hide: false, zoom: 1, scroll: 0,
  sel: null, // a range picked on the timeline or in the words, recording seconds
  picked: null, // a cut's id
  inAt: null,
  drag: null,
  tab: 'words',
  finds: [],
};
const el = {};

/** What modules may use: docs/MODULES.md. */
export const ed = {
  get take() { return E.take; },
  get timeline() { return E.take?.edit.timeline; },
  get length() { return E.take?.length ?? 0; },
  get words() { return E.take?.words ?? null; },
  get video() { return el.video; },
  get player() { return el.player; },
  get selection() { return E.sel; },
  set selection(r) { E.sel = r; draw(); },
  get picked() { return E.picked; },
  set picked(id) { E.picked = id; draw(); },
  time: () => now(),
  seek: (t) => seek(t),
  play: () => play(), pause: () => pause(), playing: () => !el.video.paused,
  /** A named step that can be undone; `body` changes the timeline it is given. */
  change: (name, body) => change(name, body),
  /** Saves keys of the edit outside the timeline (title, more, finds...), not undoable. */
  saveEdit: (patch) => { Object.assign(E.take.edit, patch); return save(); },
  save: () => save(),
  refresh: () => { renderWords(); renderFinds(); draw(); for (const p of panels()) p.refresh?.(ed); },
  draw: () => draw(),
  view: () => view(),
  reopen: () => E.take && open(E.take.dir, E.take.id),
  setSource: (file) => { const t = el.video.currentTime; el.video.src = api.mediaURL(file); el.video.currentTime = t; },
  get player() { return E.player; },
  showTab: (id) => setTab(id),
};
const panels = () => app?.hooks.editorPanels ?? [];

export function init(a) {
  app = a;
  app.ed = ed;
  const root = $('#editor');
  el.title = h('input', { class: 'title', placeholder: 'Give this take a title', onchange: () => saveTitle(), onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); } });
  el.video = h('video', { preload: 'auto', onerror: () => cannotPlay() });
  el.player = h('div', { id: 'player' }, el.video);
  el.words = h('div', { id: 'words' });
  el.findList = h('div');
  el.panelWords = h('div', { class: 'panel' }, el.words);
  el.panelFinds = h('div', { class: 'panel hidden' }, el.findList);
  el.tabs = h('div', { class: 'tabs' },
    h('button', { 'data-tab': 'words', onclick: () => setTab('words') }, 'Transcript'),
    h('button', { 'data-tab': 'finds', onclick: () => setTab('finds') }, 'Clean up'));
  el.side = h('div', { id: 'side', class: 'glass' }, el.tabs, el.panelWords, el.panelFinds);
  el.panels = {};
  for (const p of panels()) {
    el.tabs.append(h('button', { 'data-tab': p.id, onclick: () => setTab(p.id) }, p.title));
    const box = h('div', { class: 'panel hidden', 'data-panel': p.id });
    el.panels[p.id] = box;
    el.side.append(box);
  }
  el.tabs.style.flexWrap = 'wrap';
  el.play = h('button', { class: 'round', title: 'Play and pause (Space), with the cuts skipped', html: icon.play, onclick: () => togglePlay() });
  el.time = h('div', { id: 'tl-time' });
  el.hideBtn = h('button', { class: 'pill small', title: 'Hide or show the cuts (H)', onclick: () => { E.hide = !E.hide; draw(); el.hideBtn.classList.toggle('on', E.hide); } }, 'Hide cuts');
  el.undo = h('button', { class: 'pill small', title: 'Undo (Ctrl+Z)', onclick: () => undoRedo(false) }, 'Undo');
  el.redo = h('button', { class: 'pill small', title: 'Redo (Ctrl+Shift+Z)', onclick: () => undoRedo(true) }, 'Redo');
  el.canvas = h('canvas', { id: 'timeline' });
  el.exportBtn = h('button', { class: 'pill primary', onclick: (e) => exportMenu(e) }, 'Export');
  el.cleanBtn = h('button', { class: 'pill', title: 'Find the pauses, ums and lines said twice', onclick: () => { setTab('finds'); findAll(); } }, 'Clean up');
  el.more = h('button', { class: 'pill', onclick: (e) => moreMenu(e) }, 'More');

  root.append(
    h('div', { class: 'top glass' },
      h('button', { class: 'round', title: 'Back to the Cutting room', html: icon.back, onclick: () => app.show('cutting') }),
      el.title, h('div', { class: 'grow' }), el.cleanBtn, el.more, el.exportBtn),
    h('div', { class: 'middle' }, el.player, el.side),
    h('div', { id: 'tl-bar', class: 'glass' },
      h('div', { id: 'tl-tools' }, el.play, el.time, h('div', { class: 'grow' }),
        h('span', { class: 'faint', style: { fontSize: '12px' } }, 'Drag to pick, Delete cuts it. I and O mark a cut. S splits.'),
        el.hideBtn, el.undo, el.redo),
      el.canvas),
  );

  for (const p of panels()) { try { p.mount(el.panels[p.id], ed); } catch (e) { console.error(e); } }
  for (const o of app.hooks.overlays) { try { o.mount(el.player, ed); } catch (e) { console.error(e); } }
  el.canvas.addEventListener('mousedown', down);
  el.canvas.addEventListener('dblclick', dbl);
  el.canvas.addEventListener('contextmenu', context);
  el.canvas.addEventListener('wheel', wheel, { passive: false });
  el.words.addEventListener('mouseup', wordsPicked);
  new ResizeObserver(() => draw()).observe(el.canvas);
  api.on('progress', progress);
  requestAnimationFrame(frame);
}

// Opening

export async function open(dir, id) {
  pause();
  try {
    const t = await api.call('take:open', dir, id);
    E.take = t;
    E.sel = null; E.picked = null; E.inAt = null; E.finds = t.edit.finds?.cuts ?? [];
    E.zoom = 1; E.scroll = 0; E.peaks = null;
    el.title.value = t.edit.title ?? '';
    el.title.placeholder = id;
    el.video.classList.toggle('flipped', t.edit.timeline.flipped === true);
    E.player = new Player(el.video, (file) => fileURL(file));
    E.player.load({ id, length: t.own, more: t.edit.more, timeline: t.edit.timeline, files: t.files });
    renderWords();
    renderFinds();
    setTab(E.tab);
    draw();
    for (const f of app.hooks.onTakeOpen) { try { f(ed); } catch (e) { console.error(e); } }
    for (const p of panels()) { try { p.refresh?.(ed); } catch (e) { console.error(e); } }
    api.call('take:peaks', dir, id).then((p) => { if (E.take?.id === id) { E.peaks = p.peaks; E.rate = p.rate; draw(); } }).catch(() => {});
  } catch (e) { fail(e); app.show('cutting'); }
}

async function cannotPlay() {
  if (!E.take || E.take.proxy || E.makingProxy) return;
  E.makingProxy = true;
  const bar = h('div', { class: 'progress', style: { width: '260px' } }, h('div'));
  const box = h('div', { class: 'empty', style: { position: 'absolute', inset: 0, display: 'grid', placeContent: 'center', gap: '10px', textAlign: 'center' } }, 'This recording\'s picture can\'t play here as it is. Making a copy that plays, in the cache. The recording is not changed.', bar);
  el.player.append(box);
  E.proxyBar = bar.firstChild;
  try {
    const file = await api.call('take:proxy', E.take.dir, E.take.id);
    E.take.proxy = file;
    E.player.file = null;
    E.player.seek(now());
  } catch (e) { fail(e); }
  box.remove();
  E.makingProxy = false;
}

/** A playable address for a file named in the edit. */
function fileURL(file) {
  const t = E.take;
  if (!t) return null;
  if (file === `${t.id}.mov` && t.proxy) return api.mediaURL(t.proxy);
  if (t.paths?.[file]) return api.mediaURL(t.paths[file]);
  if (/^(library|made)\//.test(file)) return null;
  if (t.files && !t.files.includes(file)) return null;
  return api.mediaURL(`${t.dir}\\media\\${file}`);
}

/** The playhead, in recording seconds. */
const now = () => E.player?.time ?? 0;

function progress({ what, id, p }) {
  if (id !== E.take?.id) return;
  if (what === 'proxy' && E.proxyBar) E.proxyBar.style.width = `${p * 100}%`;
  if (what === 'transcribe' && E.transBar) E.transBar.style.width = `${p * 100}%`;
  if (what === 'export' && E.exportBar) E.exportBar.style.width = `${p * 100}%`;
}

// Saving. Every change is a named step that can be undone, saved with the take.

const tl = () => E.take.edit.timeline;
const length = () => E.player?.length ?? E.take.length;

async function save() {
  const e = E.take.edit;
  const finds = { ...(e.finds ?? {}), cuts: E.finds };
  e.finds = finds;
  try {
    await api.call('take:saveEdit', E.take.dir, E.take.id, { title: e.title ?? null, timeline: e.timeline, history: e.history, finds });
  } catch (err) { fail(err); }
}

function change(name, body) {
  T.step(E.take.edit, name);
  body(tl());
  E.player?.setTimeline(tl());
  save();
  renderWords();
  renderFinds();
  draw();
  afterChange(name);
}

function afterChange(name) {
  for (const f of app.hooks.onChange) { try { f(ed, name); } catch (e) { console.error(e); } }
  for (const p of panels()) { try { p.refresh?.(ed); } catch (e) { console.error(e); } }
}

function undoRedo(redo) {
  if (!E.take) return;
  const name = redo ? T.redo(E.take.edit) : T.undo(E.take.edit);
  if (!name) return toast(redo ? 'Nothing to redo.' : 'Nothing to undo.');
  E.take.edit.timeline = T.normalize(E.take.edit.timeline ?? T.fromRecording(E.take.doc.recording));
  E.player.setTimeline(tl());
  toast(`${redo ? 'Redid' : 'Undid'} ${name}`, { seconds: 2 });
  save();
  renderWords(); renderFinds(); draw();
  afterChange(name);
}

function saveTitle() {
  E.take.edit.title = el.title.value.trim() || null;
  save();
  app.refreshLibrary();
}

// Playing, with the cuts skipped

function togglePlay() { if (el.video.paused) play(); else pause(); }
function play() {
  if (!E.take) return;
  if (now() >= length() - 0.05) E.player.seek(T.kept(tl(), length())[0]?.start ?? 0);
  if (E.player.play(() => { el.play.innerHTML = icon.play; })) el.play.innerHTML = icon.pause;
}
export function pause() { E.player?.pause(); if (!E.player) el.video.pause(); if (el.play) el.play.innerHTML = icon.play; }

function seek(t) { E.player.seek(Math.max(0, Math.min(length(), t))); draw(); }

function frame() {
  requestAnimationFrame(frame);
  if (!E.take || $('#editor').classList.contains('hidden')) return;
  E.player.tick();
  const t = now();
  const timeline = tl();
  // Muted parts are silent, as they will be in the export.
  const quiet = timeline.voiceOn === false || (!E.player.inPart && timeline.quiet.some((q) => t >= q.start && t < q.end));
  el.video.muted = quiet;
  el.video.volume = Math.min(1, timeline.volume ?? 1);
  const ax = T.axis(timeline, length(), true);
  el.time.textContent = `${clock(ax.toView(t), true)} / ${clock(ax.total, true)}`;
  highlightWord(t);
  draw();
  for (const o of app.hooks.overlays) { try { o.frame?.(t, ed); } catch (e) { console.error(e); } }
}

// The timeline

const PAD = 8;
function view() {
  const ax = T.axis(tl(), length(), E.hide);
  const w = el.canvas.clientWidth - PAD * 2;
  const visible = ax.total / E.zoom;
  const start = Math.max(0, Math.min(E.scroll, ax.total - visible));
  E.scroll = start;
  const xOf = (t) => PAD + ((ax.toView(t) - start) / visible) * w;
  const tOf = (x) => ax.toRecording(start + ((x - PAD) / w) * visible);
  return { ax, w, visible, start, xOf, tOf };
}

function draw() {
  const c = el.canvas;
  if (!c || !E.take) return;
  const dpr = devicePixelRatio, W = c.clientWidth, H = c.clientHeight;
  if (!W) return;
  if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const v = view(), timeline = tl();
  const top = 18, bottom = H - 6, mid = (top + bottom) / 2;

  // The sound, a column for each pixel
  if (E.peaks) {
    g.fillStyle = 'rgba(190,210,255,0.5)';
    for (let x = PAD; x < PAD + v.w; x += 2) {
      const a = v.tOf(x), b = v.tOf(x + 2);
      let m = 0;
      for (let i = Math.floor(a * E.rate); i <= Math.ceil(b * E.rate) && i < E.peaks.length; i++) m = Math.max(m, E.peaks[i] ?? 0);
      const bh = Math.max(1, Math.sqrt(m) * (bottom - top));
      g.fillRect(x, mid - bh / 2, 1.5, bh);
    }
  }

  // Ticks
  g.fillStyle = 'rgba(255,255,255,0.4)'; g.font = '10.5px Segoe UI';
  const stepS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => (s / v.visible) * v.w > 70) ?? 600;
  for (let s = Math.ceil(v.start / stepS) * stepS; s < v.start + v.visible; s += stepS) {
    const x = PAD + ((s - v.start) / v.visible) * v.w;
    g.fillRect(x, 0, 1, 5);
    g.fillText(clock(s), x + 3, 12);
  }

  // Cuts: red when on, dashed yellow when only found, faint when put back
  for (const cut of timeline.cuts) {
    if (cut.gone && cut.on !== false) continue;
    const x1 = v.xOf(cut.start), x2 = v.xOf(cut.end);
    if (x2 < 0 || x1 > W) continue;
    const picked = cut.id === E.picked;
    if (cut.on !== false) {
      if (E.hide) { g.fillStyle = 'rgba(255,90,95,0.9)'; g.fillRect(x1 - 1, top, 3, bottom - top); continue; }
      g.fillStyle = picked ? 'rgba(255,90,95,0.62)' : 'rgba(255,90,95,0.4)';
      g.fillRect(x1, top, Math.max(2, x2 - x1), bottom - top);
      g.fillStyle = 'rgba(255,255,255,0.85)';
      if (x2 - x1 > 40) g.fillText(cut.why, x1 + 4, bottom - 6);
    } else {
      g.setLineDash([4, 3]); g.strokeStyle = cut.hint ? 'rgba(255,200,87,0.9)' : 'rgba(255,255,255,0.35)'; g.lineWidth = picked ? 2 : 1;
      g.strokeRect(x1 + 0.5, top + 0.5, Math.max(2, x2 - x1 - 1), bottom - top - 1);
      g.setLineDash([]);
    }
  }
  for (const f of E.finds) {
    if (timeline.cuts.some((c) => Math.abs(c.start - f.start) < 0.01 && Math.abs(c.end - f.end) < 0.01)) continue;
    const x1 = v.xOf(f.start), x2 = v.xOf(f.end);
    g.setLineDash([4, 3]); g.strokeStyle = f.id === E.picked ? '#ffc857' : 'rgba(255,200,87,0.75)'; g.lineWidth = f.id === E.picked ? 2 : 1;
    g.strokeRect(x1 + 0.5, top + 0.5, Math.max(2, x2 - x1 - 1), bottom - top - 1);
    g.setLineDash([]);
  }
  // Muted parts
  g.fillStyle = 'rgba(120,140,255,0.25)';
  for (const q of timeline.quiet) g.fillRect(v.xOf(q.start), bottom - 4, v.xOf(q.end) - v.xOf(q.start), 4);
  // Splits and stars
  g.fillStyle = 'rgba(255,255,255,0.85)';
  for (const s of timeline.splits) g.fillRect(v.xOf(s) - 1, top - 4, 2, bottom - top + 4);
  g.fillStyle = '#ffd34d';
  for (const s of timeline.stars) { g.beginPath(); g.arc(v.xOf(s), top + 4, 4, 0, Math.PI * 2); g.fill(); }
  // What is picked
  if (E.sel) {
    g.fillStyle = 'rgba(106,168,255,0.28)';
    g.fillRect(v.xOf(E.sel.start), top, v.xOf(E.sel.end) - v.xOf(E.sel.start), bottom - top);
  }
  if (E.inAt !== null) { g.fillStyle = '#6aa8ff'; g.fillRect(v.xOf(E.inAt) - 1, top, 2, bottom - top); g.fillText('I', v.xOf(E.inAt) + 3, top + 10); }
  for (const r of app.hooks.timelineRows) { try { g.save(); r.draw(g, v, ed, { top, bottom, W, H }); g.restore(); } catch (e) { console.error(e); } }
  // The playhead
  const px = v.xOf(now() || 0);
  g.fillStyle = '#fff';
  g.fillRect(px - 1, 0, 2, H);
}

function hitCut(x) {
  const v = view();
  const all = [...tl().cuts.filter((c) => !(c.gone && c.on !== false)), ...E.finds];
  let best = null;
  for (const c of all) {
    const x1 = v.xOf(c.start), x2 = v.xOf(c.end);
    if (Math.abs(x - x1) < 5) return { cut: c, edge: 'start' };
    if (Math.abs(x - x2) < 5) return { cut: c, edge: 'end' };
    if (x > x1 && x < x2 && !best) best = { cut: c, edge: null };
  }
  return E.hide ? null : best;
}

function down(e) {
  if (!E.take || e.button !== 0) return;
  const r = el.canvas.getBoundingClientRect(), x = e.clientX - r.left;
  const v = view();
  const hit = hitCut(x);
  if (hit?.edge && tl().cuts.includes(hit.cut)) {
    // Drag a cut's edge to make it longer or shorter.
    T.step(E.take.edit, 'Move a cut');
    E.drag = { kind: 'edge', id: hit.cut.id, edge: hit.edge };
  } else {
    E.picked = hit?.cut.id ?? null;
    E.drag = { kind: 'pick', from: v.tOf(x), moved: false };
    seek(v.tOf(x));
    E.sel = null;
  }
  const move = (m) => {
    const t = view().tOf(m.clientX - r.left);
    if (E.drag.kind === 'edge') {
      const c = tl().cuts.find((k) => k.id === E.drag.id);
      if (E.drag.edge === 'start') c.start = Math.max(0, Math.min(t, c.end - T.SHORTEST));
      else c.end = Math.min(length(), Math.max(t, c.start + T.SHORTEST));
    } else if (Math.abs(t - E.drag.from) > 0.05) {
      E.drag.moved = true;
      E.picked = null;
      E.sel = { start: Math.min(t, E.drag.from), end: Math.max(t, E.drag.from) };
    }
    draw();
  };
  const up = () => {
    removeEventListener('mousemove', move); removeEventListener('mouseup', up);
    if (E.drag?.kind === 'edge') { tl().cuts.sort((a, b) => a.start - b.start); save(); renderWords(); }
    E.drag = null;
    draw();
  };
  addEventListener('mousemove', move); addEventListener('mouseup', up);
}

/** Double-click a cut: put it back, or cut it again. */
function dbl(e) {
  const r = el.canvas.getBoundingClientRect();
  const hit = hitCut(e.clientX - r.left);
  if (hit) toggleCut(hit.cut);
}

function context(e) {
  e.preventDefault();
  if (!E.take) return;
  const r = el.canvas.getBoundingClientRect();
  const hit = hitCut(e.clientX - r.left);
  const at = view().tOf(e.clientX - r.left);
  const items = [];
  if (hit) {
    const on = tl().cuts.includes(hit.cut) && hit.cut.on !== false;
    items.push({ label: on ? 'Put it back' : 'Cut it', run: () => toggleCut(hit.cut) });
    if (tl().cuts.includes(hit.cut)) items.push({ label: 'Forget this cut', run: () => change('Forget a cut', (t) => { t.cuts = t.cuts.filter((c) => c.id !== hit.cut.id); }) });
  }
  if (E.sel) {
    items.push({ label: 'Cut what is picked', run: () => cutSel() });
    items.push({ label: 'Mute what is picked', run: () => change('Mute', (t) => T.toggleQuiet(t, E.sel, length())) });
  }
  items.push({ label: 'Split here', run: () => { seek(at); splitHere(); } });
  items.push({ label: 'Star here', run: () => change('Star', (t) => T.toggleStar(t, at)) });
  menu(e.clientX, e.clientY, items);
}

function wheel(e) {
  if (!E.take) return;
  e.preventDefault();
  const v = view();
  if (e.ctrlKey) {
    const r = el.canvas.getBoundingClientRect();
    const at = v.start + ((e.clientX - r.left - PAD) / v.w) * v.visible;
    zoomBy(e.deltaY < 0 ? 1.25 : 0.8, at);
  } else {
    E.scroll = Math.max(0, E.scroll + ((e.deltaY + e.deltaX) / v.w) * v.visible);
    draw();
  }
}

function zoomBy(f, around) {
  const v = view();
  const at = around ?? v.ax.toView(now());
  E.zoom = Math.max(1, Math.min(400, E.zoom * f));
  const visible = v.ax.total / E.zoom;
  E.scroll = Math.max(0, at - visible / 2);
  draw();
}

// Changes

function toggleCut(cut) {
  const inTimeline = tl().cuts.find((c) => c.id === cut.id);
  if (inTimeline) {
    change(inTimeline.on !== false ? 'Put back' : 'Cut', () => { inTimeline.on = inTimeline.on === false; });
  } else {
    // A find becomes a cut.
    change(`Cut a ${cut.why.toLowerCase()}`, (t) => { t.cuts.push({ ...cut, on: true }); t.cuts.sort((a, b) => a.start - b.start); });
  }
  renderFinds();
}

function cutSel() {
  if (!E.sel) return;
  const r = E.sel;
  change('Cut', (t) => T.addCut(t, r.start, r.end, 'Cut', length()));
  E.sel = null;
}

function splitHere() {
  const at = now();
  change('Split', (t) => { if (!T.split(t, at)) toast('There is a split there already.'); });
}

/** Delete: what is picked is cut; with nothing picked, the part the playhead is in, between two splits, is deleted. */
function del() {
  if (E.sel) return cutSel();
  if (E.picked) {
    const c = tl().cuts.find((k) => k.id === E.picked);
    if (c) return toggleCut(c);
    const f = E.finds.find((k) => k.id === E.picked);
    if (f) return decline(f);
  }
  const t = tl();
  if (!t.splits.length) return toast('Drag on the timeline to pick a part, or press S to split first.');
  const part = T.partAround(t, now(), length());
  change('Delete a part', (tt) => T.deleteRange(tt, part, length()));
}

// The transcript

function renderWords() {
  const t = E.take;
  if (!t) return;
  if (!t.words) {
    el.words.replaceChildren(h('div', { class: 'quiet' },
      h('p', {}, 'Make a transcript to see what you said, cut words by deleting them, and find the ums and the lines you said twice.'),
      h('p', { class: 'faint' }, 'It is made on this PC. Nothing is sent anywhere.'),
      h('button', { class: 'pill primary', onclick: () => transcribe() }, 'Make transcript')));
    return;
  }
  const out = T.removed(tl(), length());
  const found = E.finds.filter((f) => !tl().cuts.some((c) => c.on !== false && Math.abs(c.start - f.start) < 0.01));
  const kids = [];
  t.words.forEach((w, i) => {
    const mid = (w.start + w.end) / 2;
    if (i > 0 && w.start - t.words[i - 1].end > 1.2) kids.push(h('span', { class: 'gap' }));
    const cut = out.some((r) => mid >= r.start && mid < r.end);
    const isFound = !cut && found.some((f) => mid >= f.start && mid < f.end);
    kids.push(h('span', { 'data-i': i, class: cut ? 'cut' : isFound ? 'found' : '', onclick: () => { if (!window.getSelection().toString()) seek(w.start); } }, w.text), ' ');
  });
  el.words.replaceChildren(...kids);
  E.wordEls = el.words.querySelectorAll('span[data-i]');
}

let lastWord = -1;
function highlightWord(t) {
  if (!E.take?.words || !E.wordEls) return;
  const i = E.take.words.findIndex((w) => t >= w.start && t < w.end + 0.05);
  if (i === lastWord) return;
  E.wordEls[lastWord]?.classList.remove('now');
  lastWord = i;
  const now = E.wordEls[i];
  if (now) {
    now.classList.add('now');
    if (!el.video.paused) now.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

/** Words picked with the mouse: the timeline picks the same stretch, and Delete cuts them. */
function wordsPicked() {
  const s = window.getSelection();
  if (!s || s.isCollapsed) return;
  const spans = [...E.wordEls].filter((sp) => s.containsNode(sp, true));
  if (!spans.length) return;
  const a = E.take.words[Number(spans[0].dataset.i)], b = E.take.words[Number(spans.at(-1).dataset.i)];
  E.sel = { start: a.start, end: b.end, words: true };
  draw();
}

async function transcribe() {
  const t = E.take;
  const bar = h('div', { class: 'progress' }, h('div'));
  E.transBar = bar.firstChild;
  el.words.replaceChildren(h('div', { class: 'quiet' }, h('p', {}, 'Listening to the take. The first time, the speech model is downloaded once.'), bar));
  try {
    t.words = await api.call('take:transcribe', t.dir, t.id);
    if (E.take === t) renderWords();
    app.refreshLibrary();
  } catch (e) {
    fail(e);
    if (E.take === t) renderWords();
  }
}

// Clean up

function setTab(tab) {
  E.tab = tab;
  el.tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  el.panelWords.classList.toggle('hidden', tab !== 'words');
  el.panelFinds.classList.toggle('hidden', tab !== 'finds');
  for (const [id, box] of Object.entries(el.panels ?? {})) box.classList.toggle('hidden', tab !== id);
}

async function findAll() {
  const t = E.take;
  if (!t) return;
  if (!E.peaks) { try { const p = await api.call('take:peaks', t.dir, t.id); E.peaks = p.peaks; E.rate = p.rate; } catch (e) { return fail(e); } }
  const found = T.suggestions(tl(), length(), { peaks: E.peaks, rate: E.rate, words: t.words ?? [], pause: app.settings.pause });
  // Something cut already is not found again.
  E.finds = found.filter((f) => !tl().cuts.some((c) => c.on !== false && c.start <= f.start + 0.05 && c.end >= f.end - 0.05));
  t.edit.finds = { ...(t.edit.finds ?? {}), local: t.words ? T.fingerprintWords(t.words.map((w) => w.text)) : undefined, cuts: E.finds };
  save();
  renderFinds();
  renderWords();
  draw();
  toast(E.finds.length ? `Found ${E.finds.length}. Cut them all, or one by one.` : 'Nothing to clean up.', { seconds: 3 });
}

function renderFinds() {
  if (!E.take) return;
  const live = E.finds.filter((f) => !tl().cuts.some((c) => c.on !== false && Math.abs(c.start - f.start) < 0.01 && Math.abs(c.end - f.end) < 0.01));
  const kinds = [...new Set(live.map((f) => f.why))];
  const head = h('div', { class: 'row', style: { marginBottom: '10px', flexWrap: 'wrap' } },
    h('button', { class: 'pill small', onclick: () => findAll() }, E.finds.length ? 'Look again' : 'Find'),
    live.length ? h('button', { class: 'pill small primary', onclick: () => cutAll(live) }, `Cut all ${live.length}`) : null,
    ...kinds.map((k) => h('button', { class: 'pill small', onclick: () => cutAll(live.filter((f) => f.why === k)) }, `Cut ${plural(k, live.filter((f) => f.why === k).length)}`)));
  const note = E.take.words ? null : h('p', { class: 'faint', style: { fontSize: '12.5px' } }, 'Without a transcript only pauses are found. Make one in Transcript to find ums and repeats too.');
  el.findList.replaceChildren(head, note, ...(live.length ? live.map((f) => h('div', {
    class: 'find plate', onclick: () => { E.picked = f.id; seek(Math.max(0, f.start - 1)); },
  },
  h('div', {}, h('div', { class: 'what' }, `${f.why}  ${clock(f.start, true)}`), h('div', { class: 'why' }, f.hint?.reason ?? '', ' ', f.end - f.start >= 0.1 ? `(${(f.end - f.start).toFixed(1)} s)` : '')),
  h('div', { class: 'acts' },
    h('button', { class: 'pill small', title: 'Cut it', onclick: (e) => { e.stopPropagation(); toggleCut(f); } }, 'Cut'),
    h('button', { class: 'pill small', title: 'Keep it, and don\'t find it again', onclick: (e) => { e.stopPropagation(); decline(f); } }, 'Keep')))) : [h('p', { class: 'quiet' }, E.finds.length ? 'All done.' : 'Clean up finds the long pauses, the ums and the lines you said twice. You see each one before it is cut.')]));
}

const plural = (why, n) => `${n} ${why.toLowerCase()}${n === 1 ? '' : why.endsWith('s') ? '' : 's'}`;

function cutAll(list) {
  if (!list.length) return;
  change(`Clean up (${list.length})`, (t) => {
    for (const f of list) t.cuts.push({ ...f, on: true });
    t.cuts.sort((a, b) => a.start - b.start);
  });
}

function decline(f) {
  change('Keep', (t) => { t.declined = [...(t.declined ?? []), { start: f.start, end: f.end, why: f.why }]; });
  E.finds = E.finds.filter((x) => x.id !== f.id);
  save();
  renderFinds(); renderWords(); draw();
}

// Export

function exportMenu(e) {
  const r = e.currentTarget.getBoundingClientRect();
  menu(r.left - 100, r.bottom + 6, [
    { label: 'Video, ready to post', run: () => doExport('edit') },
    { label: 'Best quality (MOV)', run: () => doExport('best') },
    { label: 'Only the voice', run: () => doExport('voice') },
    ...app.hooks.exportKinds.map((k) => ({ label: k.label, run: () => (k.run ? k.run(ed) : doExport(k.kind)) })),
  ]);
}

async function doExport(kind) {
  const t = E.take;
  pause();
  const bar = h('div', { class: 'progress', style: { width: '200px' } }, h('div'));
  E.exportBar = bar.firstChild;
  const note = toast('', { seconds: 3600 });
  note.firstChild.replaceChildren(h('div', {}, kind === 'voice' ? 'Exporting the voice...' : 'Exporting the video...'), bar);
  note.append(h('button', { class: 'pill small', onclick: () => api.call('take:cancelExport') }, 'Stop'));
  try {
    const out = await api.call('take:export', t.dir, t.id, kind, tl(), t.edit.title ?? null);
    note.remove();
    toast(`Exported ${out.split(/[\\/]/).pop()}`, { seconds: 12, action: { label: 'Show in folder', run: () => api.call('shell:reveal', out) } });
    app.refreshLibrary();
  } catch (err) {
    note.remove();
    if (!/aborted|255/.test(err.message)) fail(err); else toast('Export stopped.');
  }
}

function moreMenu(e) {
  const r = e.currentTarget.getBoundingClientRect();
  const t = tl();
  menu(r.left - 60, r.bottom + 6, [
    { label: t.flipped ? 'Unflip the picture' : 'Flip the picture', run: () => { change('Flip', (x) => { x.flipped = x.flipped === true ? undefined : true; }); el.video.classList.toggle('flipped', tl().flipped === true); } },
    { label: t.voiceOn === false ? 'Turn the voice on' : 'Turn the voice off', run: () => change('Voice', (x) => { x.voiceOn = x.voiceOn === false; }) },
    'line',
    { label: E.take.words ? 'Make the transcript again' : 'Make transcript', run: () => { setTab('words'); transcribe(); } },
    { label: 'Put back every cut', run: () => change('Put back every cut', (x) => { x.cuts.forEach((c) => { if (!c.gone) c.on = false; }); }) },
    ...app.hooks.editorMenu.flatMap((f) => { try { const items = f(ed); return items?.length ? ['line', ...items] : []; } catch { return []; } }),
    'line',
    { label: 'Show the take in its folder', run: () => api.call('shell:reveal', E.take.movie) },
  ]);
}

// Keys

export function key(e) {
  if (!E.take) return false;
  for (const f of app.hooks.editorKeys) { try { if (f(e, ed)) return true; } catch (err) { console.error(err); } }
  const k = e.key, ctrl = e.ctrlKey;
  if (ctrl && (k === 'z' || k === 'Z')) return undoRedo(e.shiftKey), true;
  if (ctrl && (k === 'y' || k === 'Y')) return undoRedo(true), true;
  if (ctrl && (k === '=' || k === '+')) return zoomBy(1.5), true;
  if (ctrl && k === '-') return zoomBy(1 / 1.5), true;
  if (ctrl && k === '0') { E.zoom = 1; E.scroll = 0; draw(); return true; }
  if (ctrl || e.altKey) return false;
  switch (k) {
    case ' ': togglePlay(); return true;
    case 'i': case 'I': E.inAt = now(); draw(); return true;
    case 'o': case 'O': {
      if (E.inAt === null) { toast('Press I where the cut starts.'); return true; }
      const a = E.inAt, b = now();
      E.inAt = null;
      change('Cut', (t) => T.addCut(t, a, b, 'Cut', length()));
      return true;
    }
    case 's': case 'S': splitHere(); return true;
    case 'Delete': case 'Backspace': del(); return true;
    case 'h': case 'H': E.hide = !E.hide; el.hideBtn.classList.toggle('on', E.hide); draw(); return true;
    case 'k': case 'K': change('Star', (t) => T.toggleStar(t, now())); return true;
    case 'Escape': E.sel = null; E.picked = null; E.inAt = null; window.getSelection()?.removeAllRanges(); draw(); return true;
    case 'ArrowLeft': seek(now() - (e.shiftKey ? 5 : 1 / 30)); return true;
    case 'ArrowRight': seek(now() + (e.shiftKey ? 5 : 1 / 30)); return true;
    case 'Home': seek(0); return true;
    default: return false;
  }
}

export const current = () => E.take;
