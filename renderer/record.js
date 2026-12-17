// The Record room: the camera at its own size, the mic in its own file, and the marks made while talking.

import { h, $, api, toast, fail, ask, prompt, clock, icon } from './kit.js';
import { TakeSession, scrapRule, takeName, SILENCE_DB } from '../lib/core/session.js';

let app;
const S = {
  cameras: [], mics: [], camera: null, mic: null,
  video: null, audio: null, ctx: null, tap: null,
  level: -120,
  // The take
  rec: null, // { id, session, media, chunks, pending, startedAt, acc, resumedAt, autosave }
  muted: false,
  // The prompter
  script: null, line: 0, mode: 'side', size: 26,
  undo: [],
};

const el = {};

/** What modules may use while recording: docs/MODULES.md. */
export const rec = {
  get recording() { return !!S.rec; },
  get paused() { return !!S.rec?.paused; },
  get id() { return S.rec?.id ?? null; },
  get session() { return S.rec?.session ?? null; },
  get files() { return S.rec?.files ?? null; },
  get camera() { return S.video; },
  get mic() { return S.audio; },
  get cameraLabel() { return label(S.cameras, S.camera); },
  get cameras() { return S.cameras; },
  get stage() { return el.stage; },
  get preview() { return el.video; },
  get level() { return S.level; },
  get script() { return S.script; },
  get line() { return S.line; },
  now: () => now(),
  flash: (t) => flash(t),
  remember: () => remember(),
  start: () => start(), stop: (o) => stop(o), togglePause: () => togglePause(),
  reopenCamera: () => openCamera(),
  /** Puts a script in the teleprompter: { title, text, path? }. */
  setScript: (script) => setScript(script),
  moveTo: (line) => moveTo(line),
  /** Extra streams to record beside the camera, set by modules before start: { name, stream } list. */
  extras: [],
};

export function init(a) {
  app = a;
  app.rec = rec;
  const root = $('#record');
  el.camera = h('select', { class: 'kit-field', title: 'Camera', onchange: () => { S.camera = el.camera.value; app.settings.camera = S.camera; api.call('settings:set', { camera: S.camera }); openCamera(); } });
  el.mic = h('select', { class: 'kit-field', title: 'Mic', onchange: () => { S.mic = el.mic.value; app.settings.mic = S.mic; api.call('settings:set', { mic: S.mic }); openMic(); } });
  el.project = h('button', { class: 'pill', title: 'New takes are saved in this project. Click to pick another.', onclick: (e) => app.pickProject(e) });
  el.size = h('span', { class: 'quiet', style: { fontSize: '12.5px' } });
  el.scriptBtn = h('button', { class: 'pill', onclick: (e) => scriptMenu(e) }, 'Script');
  el.promptBtn = h('button', { class: 'pill', title: 'Teleprompter: beside the picture, over it, or off (T)', onclick: () => cycleMode() }, 'Prompter: side');

  el.video = h('video', { autoplay: true, muted: true, playsinline: true });
  el.empty = h('div', { class: 'empty' }, 'Looking for your camera...');
  el.rec = h('div', { class: 'corner-pill tl hidden' });
  el.res = h('div', { class: 'corner-pill tr hidden' });
  el.flash = h('div', { class: 'flash' });
  el.stage = h('div', { id: 'stage' }, el.video, el.empty, el.rec, el.res, el.flash);

  el.lines = h('div', { class: 'inner' });
  el.prompter = h('div', { id: 'prompter', class: 'glass' },
    h('div', { class: 'head' },
      h('span', { class: 'label grow' }, 'Teleprompter'),
      h('button', { class: 'round', title: 'Smaller text (-)', onclick: () => resize(-2) }, '-'),
      h('button', { class: 'round', title: 'Bigger text (+)', onclick: () => resize(2) }, '+')),
    h('div', { class: 'lines' }, el.lines));
  dragOver(el.prompter);

  el.recordBtn = h('button', { id: 'record-btn', title: 'Record (R). Stop and save (Ctrl+.)', onclick: () => (S.rec ? stop() : start()) }, h('span'));
  el.clock = h('div', { id: 'clock' }, '0:00');
  el.meter = h('div', { id: 'meter', title: 'Mic level' }, h('div'));
  el.mute = h('button', { class: 'round', title: 'Mute the mic (M). A muted part is silent in the take.', html: icon.mic, onclick: () => toggleMute() });
  el.pause = h('button', { class: 'round', title: 'Pause and resume (Space), all in one video', html: icon.pause, disabled: true, onclick: () => togglePause() });
  el.strip = h('canvas', { id: 'marks-strip', title: 'The take so far. Red is cut, the dashes are what X would cut next.' });
  el.scrap = h('button', { class: 'pill', disabled: true, title: 'Scrap the sentence you just said (X). Again for the one before.', onclick: () => scrap() }, 'Scrap  X');
  el.star = h('button', { class: 'pill', disabled: true, title: 'Star a good moment (K)', onclick: () => star() }, 'Star  K');

  root.append(
    h('div', { class: 'bar glass' }, h('div', { class: 'room-title', style: { marginRight: '6px' } }, 'Record'), el.camera, el.mic, el.size, h('div', { class: 'grow' }), el.project, el.scriptBtn, el.promptBtn),
    h('div', { class: 'stage-wrap' }, el.stage, el.prompter),
    h('div', { id: 'transport', class: 'glass' }, el.recordBtn, el.clock, el.pause, el.mute, el.meter, el.strip, el.scrap, el.star),
  );
  el.bar = root.querySelector('.bar');
  el.transport = root.querySelector('#transport');
  for (const f of app.hooks.recordToolbar) { try { f({ bar: el.bar, transport: el.transport, stage: el.stage }, rec); } catch (e) { console.error(e); } }

  S.mode = app.settings.prompterMode ?? 'side';
  S.size = app.settings.prompterSize ?? 26;
  if (app.settings.script) setScript(app.settings.script, false);
  layoutPrompter();
  renderLines();
  navigator.mediaDevices.addEventListener('devicechange', () => listDevices());
  requestAnimationFrame(tick);
}

export function shown(on) {
  // The camera rests while another room is open, unless a take is rolling.
  if (on) { el.project.textContent = app.projectName(); if (!S.video) start0(); } else if (!S.rec) closeCamera();
}

async function start0() {
  await listDevices();
  await openCamera();
  await openMic();
}

async function listDevices() {
  try {
    // Labels are only there once the browser has asked.
    if (!S.cameras.length) { const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: true }); s.getTracks().forEach((t) => t.stop()); }
  } catch (e) {
    el.empty.textContent = 'OpenCam can\'t use the camera or mic. In Windows Settings, Privacy and security, turn on Camera and Microphone for desktop apps.';
  }
  const all = await navigator.mediaDevices.enumerateDevices();
  S.cameras = all.filter((d) => d.kind === 'videoinput');
  S.mics = all.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications');
  const fill = (sel, list, pick) => {
    sel.replaceChildren(...list.map((d, i) => h('option', { value: d.deviceId }, d.label || `Device ${i + 1}`)));
    if (pick && list.some((d) => d.deviceId === pick)) sel.value = pick;
    return sel.value;
  };
  S.camera = fill(el.camera, S.cameras, S.camera ?? app.settings.camera);
  S.mic = fill(el.mic, S.mics, S.mic ?? app.settings.mic);
  if (!S.cameras.length) el.empty.textContent = 'No camera found. Plug one in, or connect your phone as a webcam.';
}

const label = (list, id) => list.find((d) => d.deviceId === id)?.label || 'Camera';

/** The camera's own size: its biggest picture, at the best frame rate it has there. Never scaled. */
async function openCamera() {
  if (S.rec) return;
  closeCamera();
  if (!S.camera) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: S.camera }, width: { ideal: 7680 }, height: { ideal: 4320 } } });
    const track = stream.getVideoTracks()[0];
    const cap = track.getCapabilities?.() ?? {};
    if (cap.width?.max && cap.height?.max) {
      try { await track.applyConstraints({ width: { exact: cap.width.max }, height: { exact: cap.height.max }, frameRate: { ideal: Math.min(60, cap.frameRate?.max ?? 30) } }); } catch {}
    }
    S.video = stream;
    el.video.srcObject = stream;
    el.empty.classList.add('hidden');
    const s = track.getSettings();
    el.size.textContent = `${s.width}x${s.height}, ${Math.round(s.frameRate ?? 30)} fps`;
  } catch (e) {
    el.empty.classList.remove('hidden');
    el.empty.textContent = `The camera did not start: ${e.message}. Another app may be using it.`;
  }
}

function closeCamera() {
  S.video?.getTracks().forEach((t) => t.stop());
  S.video = null;
  el.video.srcObject = null;
}

/** The mic as it is: no echo cancelling, no noise suppression, no automatic level. */
async function openMic() {
  if (S.rec) return;
  S.audio?.getTracks().forEach((t) => t.stop());
  if (!S.mic) return;
  try {
    S.audio = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: S.mic }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, sampleRate: 48000 } });
    if (!S.ctx) {
      S.ctx = new AudioContext({ sampleRate: 48000 });
      await S.ctx.audioWorklet.addModule('mic-worklet.js');
    }
    S.source?.disconnect();
    S.source = S.ctx.createMediaStreamSource(S.audio);
    if (!S.tap) {
      S.tap = new AudioWorkletNode(S.ctx, 'mic-tap', { numberOfOutputs: 0 });
      S.tap.port.onmessage = onTap;
    }
    S.source.connect(S.tap);
    if (S.ctx.state === 'suspended') await S.ctx.resume();
  } catch (e) {
    toast(`The mic did not start: ${e.message}`, { bad: true });
  }
}

function onTap({ data }) {
  if ('db' in data) {
    S.level = data.db;
    if (S.rec && !S.rec.paused) S.rec.session.addLevel(data.db, now());
  }
  if (data.pcm && S.rec) api.sendAudio(S.rec.id, data.pcm);
  if (data.flushed) S.flushed?.();
}

// The clock: seconds in the recording, pauses left out.
function now() {
  const r = S.rec;
  if (!r) return 0;
  return r.acc + (r.paused ? 0 : (performance.now() - r.resumedAt) / 1000);
}

function pickMime() {
  const kinds = ['video/mp4;codecs=avc1.640034,mp4a.40.2', 'video/mp4;codecs=avc1.4d0034,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=h264,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];
  return kinds.find((k) => MediaRecorder.isTypeSupported(k)) ?? '';
}

async function start() {
  if (S.rec || S.starting) return;
  if (!S.video) return toast('Pick a camera first.', { bad: true });
  if (!S.audio) return toast('Pick a mic first.', { bad: true });
  S.starting = true;
  try {
    const track = S.video.getVideoTracks()[0];
    const set = track.getSettings();
    const mime = pickMime();
    const fps = set.frameRate ?? 30;
    const id = takeName(new Date());
    const ext = mime.includes('mp4') ? 'mp4' : 'webm';
    const info = {
      startedAt: new Date(), movieFile: `${id}.mov`, wavFile: `${id}.WAV`, width: set.width, height: set.height, fps,
      codec: mime.includes('avc1') || mime.includes('h264') || mime === 'video/mp4' ? 'h264' : 'vp9', droppedFrames: 0,
      camera: label(S.cameras, S.camera), mic: label(S.mics, S.mic), sampleRate: 48000, channels: 1,
    };
    const files = await api.call('rec:begin', { project: app.project(), id, ext, info: { camera: info.camera, mic: info.mic, sampleRate: 48000, channels: 1 } });
    const script = S.script ? { path: S.script.path ?? null, title: S.script.title, lines: S.script.lines } : null;
    const session = new TakeSession(info, script, S.script ? S.line : 0, S.muted);
    // The movie has the mic too, so it plays by itself. The voice that is edited is the WAV.
    const stream = new MediaStream([track, ...S.audio.getAudioTracks()]);
    const bits = Math.min(80e6, Math.max(8e6, set.width * set.height * fps * 0.25));
    const mr = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: Math.round(bits), audioBitsPerSecond: 256000 });
    const rec = S.rec = { id, files, session, mr, chain: Promise.resolve(), acc: 0, resumedAt: performance.now(), paused: false };
    mr.ondataavailable = (e) => {
      if (!e.data?.size) return;
      rec.chain = rec.chain.then(async () => api.sendVideo(id, await e.data.arrayBuffer()));
    };
    mr.onerror = (e) => fail(e.error ?? new Error('The recorder stopped.'));
    S.undo = [];
    mr.start(500);
    rec.resumedAt = performance.now();
    S.tap.port.postMessage({ rolling: true, muted: S.muted });
    rec.autosave = setInterval(() => api.call('rec:autosave', id, session.take(now())).catch(() => {}), 5000);
    setRolling(true);
    for (const f of app.hooks.recordStart) { try { f(rec, info); } catch (e) { console.error(e); } }
  } catch (e) {
    fail(e);
    S.rec = null;
  } finally {
    S.starting = false;
  }
}

/** Waits for the last pieces of picture and sound. */
async function drain(rec) {
  await new Promise((resolve) => { rec.mr.onstop = resolve; rec.mr.stop(); });
  await new Promise((resolve) => { S.flushed = resolve; S.tap.port.postMessage({ rolling: false, flush: true }); setTimeout(resolve, 800); });
  await rec.chain;
  clearInterval(rec.autosave);
}

async function stop({ edit = false } = {}) {
  const rec = S.rec;
  if (!rec || rec.stopping) return;
  rec.stopping = true;
  const end = now();
  const take = rec.session.take(end);
  setRolling(false, 'Saving...');
  try {
    await drain(rec);
    for (const f of app.hooks.recordStop) { try { await f(rec, { id: rec.id, take, stopping: true }); } catch (e) { console.error(e); } }
    const saved = await api.call('rec:finish', rec.id, take);
    S.rec = null;
    for (const f of app.hooks.recordStop) { try { await f(rec, { ...saved, saved: true }); } catch (e) { console.error(e); } }
    toast(`Saved ${rec.id}${take.marks.filter((m) => m.type === 'cut').length ? `, with ${take.marks.filter((m) => m.type === 'cut').length} cut` : ''}.`, { action: { label: 'Edit', run: () => app.openEditor(saved.dir, saved.id) } });
    app.refreshLibrary();
    if (edit) app.openEditor(saved.dir, saved.id);
  } catch (e) {
    S.rec = null;
    fail(e);
  }
  setRolling(false);
}

/** Cancel: stop and keep nothing. Restart: the same, and go again. What was recorded goes to the Recycle Bin. */
async function cancel(again) {
  const rec = S.rec;
  if (!rec || rec.stopping) return;
  rec.stopping = true;
  setRolling(false, again ? 'Restarting...' : 'Cancelled');
  try {
    await drain(rec);
    for (const f of app.hooks.recordStop) { try { await f(rec, { id: rec.id, cancelled: true }); } catch (e) { console.error(e); } }
    await api.call('rec:cancel', rec.id);
  } catch (e) { fail(e); }
  S.rec = null;
  setRolling(false);
  if (again) start();
  else flash('Cancelled. It is in the Recycle Bin.');
}

function togglePause() {
  const r = S.rec;
  if (!r) return;
  if (r.paused) {
    r.mr.resume();
    S.tap.port.postMessage({ rolling: true });
    r.paused = false;
    r.resumedAt = performance.now();
    r.session.resume(now());
    flash('Recording');
  } else {
    const t = now();
    r.session.pause(t);
    r.acc = t;
    r.paused = true;
    r.mr.pause();
    S.tap.port.postMessage({ rolling: false });
    flash('Paused');
  }
  el.pause.innerHTML = r.paused ? icon.play : icon.pause;
}

function toggleMute() {
  S.muted = !S.muted;
  S.tap?.port.postMessage({ muted: S.muted });
  S.audio?.getAudioTracks().forEach((t) => { t.enabled = !S.muted; });
  S.rec?.session.setMuted(S.muted, now());
  el.mute.innerHTML = S.muted ? icon.micOff : icon.mic;
  el.mute.classList.toggle('on', S.muted);
  flash(S.muted ? 'Mic muted' : 'Mic on');
}

function remember() { if (S.rec) { S.undo.push(S.rec.session.saved); S.undo = S.undo.slice(-50); } }

function scrap() {
  if (!S.rec) return;
  remember();
  if (S.rec.session.scrap(now(), scrapRule())) flash('Scrapped');
  else { S.undo.pop(); flash('Nothing left to scrap'); }
}

function star() {
  if (!S.rec) return;
  remember();
  S.rec.session.keeper(now());
  flash('Starred');
}

function markIn() { if (!S.rec) return; remember(); S.rec.session.markIn(now()); flash('Cut starts here. O ends it.'); }
function markOut() { if (!S.rec) return; remember(); if (S.rec.session.markOut(now())) flash('Cut'); else { S.undo.pop(); flash('Press I first'); } }

function undoMark() {
  if (!S.rec || !S.undo.length) return;
  S.rec.session.saved = S.undo.pop();
  flash('Undone');
}

function setRolling(on, text) {
  el.recordBtn.classList.toggle('rolling', on);
  el.pause.disabled = !on;
  el.scrap.disabled = !on;
  el.star.disabled = !on;
  el.camera.disabled = on;
  el.mic.disabled = on;
  el.pause.innerHTML = icon.pause;
  el.rec.classList.toggle('hidden', !on && !text);
  el.rec.replaceChildren(...(on ? [h('span', { class: 'rec-dot' }), 'REC'] : [text ?? '']));
  if (!on && !text) el.clock.textContent = '0:00';
}

let flashTimer;
function flash(text) {
  el.flash.textContent = text;
  el.flash.classList.add('show');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => el.flash.classList.remove('show'), 900);
}

function tick() {
  requestAnimationFrame(tick);
  if (app.room === 'record') for (const f of app.hooks.recordFrame) { try { f(rec, now()); } catch (e) { console.error(e); } }
  const pct = Math.max(0, Math.min(1, (S.level + 60) / 60));
  el.meter.firstChild.style.width = `${pct * 100}%`;
  if (!S.rec) { drawStrip(0); return; }
  const t = now();
  el.clock.textContent = clock(t);
  if (S.rec.paused) el.rec.replaceChildren('Paused');
  drawStrip(t);
}

function drawStrip(t) {
  const c = el.strip, dpr = devicePixelRatio;
  const w = c.clientWidth, hgt = c.clientHeight;
  if (c.width !== w * dpr) { c.width = w * dpr; c.height = hgt * dpr; }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, hgt);
  if (!S.rec) {
    g.fillStyle = 'rgba(255,255,255,0.45)'; g.font = '12px Segoe UI';
    g.fillText('Press R to record. X scraps the sentence you just said.', 10, hgt / 2 + 4);
    return;
  }
  const span = Math.max(30, t);
  const x = (s) => (s / span) * w;
  const s = S.rec.session;
  // The sound
  g.fillStyle = 'rgba(255,255,255,0.22)';
  for (const l of s.levels) {
    const v = Math.max(0, (l.db - SILENCE_DB) / 45);
    const bh = Math.max(1, v * (hgt - 8));
    g.fillRect(x(l.t), hgt / 2 - bh / 2, Math.max(1, w / span / 20), bh);
  }
  for (const m of s.marks) {
    if (m.type === 'cut') { g.fillStyle = 'rgba(255,90,95,0.55)'; g.fillRect(x(m.start), 0, Math.max(2, x(m.end) - x(m.start)), hgt); }
    else { g.fillStyle = '#ffd34d'; g.beginPath(); g.arc(x(m.at), 6, 4, 0, Math.PI * 2); g.fill(); }
  }
  if (s.cutIn !== null) { g.fillStyle = 'rgba(255,90,95,0.3)'; g.fillRect(x(s.cutIn), 0, x(t) - x(s.cutIn), hgt); }
  // What X would cut next
  if (!S.rec.paused) {
    const next = s.scrapSpan(t, scrapRule());
    if (next.end > next.start) {
      g.setLineDash([4, 3]); g.strokeStyle = 'rgba(255,140,140,0.9)'; g.lineWidth = 1.5;
      g.strokeRect(x(next.start) + 0.5, 2.5, x(next.end) - x(next.start) - 1, hgt - 5);
      g.setLineDash([]);
    }
  }
  g.fillStyle = '#fff';
  g.fillRect(x(t) - 1, 0, 2, hgt);
}

// The prompter

function setScript(script, save = true) {
  const lines = script.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  S.script = { path: script.path ?? null, title: script.title || 'Script', text: script.text, lines };
  S.line = 0;
  if (save) api.call('settings:set', { script: { path: S.script.path, title: S.script.title, text: S.script.text } });
  app.settings.script = S.script;
  if (S.mode === 'off' && lines.length) { S.mode = 'side'; layoutPrompter(); }
  renderLines();
}

function scriptMenu(e) {
  const r = e.currentTarget.getBoundingClientRect();
  import('./kit.js').then(({ menu }) => menu(r.left, r.bottom + 6, [
    { label: 'Write a script...   Ctrl+N', run: () => writeScript('') },
    { label: 'Edit this script...   Ctrl+E', run: () => writeScript(S.script?.text ?? ''), disabled: !S.script },
    { label: 'Open a script...   Ctrl+O', run: () => openScript() },
    'line',
    { label: 'Clear the script', run: () => { S.script = null; app.settings.script = null; api.call('settings:set', { script: null }); renderLines(); }, disabled: !S.script },
  ]));
}

async function writeScript(text) {
  const t = await prompt(text ? 'Edit the script' : 'Write a script', text, { multiline: true, placeholder: 'One line for each thing you say. Ctrl+Enter saves.' });
  if (t === null) return;
  setScript({ title: S.script?.title ?? 'Script', path: S.script?.path ?? null, text: t });
}

async function openScript() {
  try { const s = await api.call('script:open'); if (s) setScript(s); } catch (e) { fail(e); }
}

function cycleMode() {
  S.mode = { side: 'over', over: 'off', off: 'side' }[S.mode];
  layoutPrompter();
  api.call('settings:set', { prompterMode: S.mode });
}

function layoutPrompter() {
  el.prompter.classList.toggle('hidden', S.mode === 'off');
  el.prompter.classList.toggle('over', S.mode === 'over');
  if (S.mode === 'over') el.stage.append(el.prompter);
  else el.stage.after(el.prompter);
  el.prompter.style.left = el.prompter.style.top = '';
  el.promptBtn.textContent = `Prompter: ${{ side: 'side', over: 'over', off: 'off' }[S.mode]}`;
  renderLines();
}

function resize(by) {
  S.size = Math.max(14, Math.min(64, S.size + by));
  api.call('settings:set', { prompterSize: S.size });
  renderLines();
}

function renderLines() {
  if (!el.lines) return;
  if (!S.script?.lines.length) {
    el.lines.replaceChildren(h('div', { class: 'empty' }, 'No script. Use Script to write or open one. The line you are on moves with Up and Down, and B goes back a line and marks the bad try.'));
    el.lines.style.top = '0px';
    return;
  }
  el.lines.replaceChildren(...S.script.lines.map((l, i) => h('div', {
    class: `line${i === S.line ? ' now' : i < S.line ? ' said' : ''}`, style: { fontSize: `${S.size}px` },
    ondblclick: () => editLine(i), onclick: () => moveTo(i),
  }, l)));
  requestAnimationFrame(() => {
    const now = el.lines.children[S.line];
    if (now) el.lines.style.top = `${el.lines.parentElement.clientHeight * 0.3 - now.offsetTop}px`;
  });
}

function moveTo(i) {
  if (!S.script) return;
  S.line = Math.max(0, Math.min(S.script.lines.length - 1, i));
  S.rec?.session.moved(S.line, now());
  renderLines();
}

async function editLine(i) {
  const t = await prompt('Edit the line', S.script.lines[i]);
  if (t === null) return;
  const lines = [...S.script.lines];
  lines[i] = t.trim();
  const text = lines.filter(Boolean).join('\n');
  const keep = S.line;
  setScript({ ...S.script, text });
  S.line = Math.min(keep, S.script.lines.length - 1);
  renderLines();
}

/** B: back a line, and the bad try is cut. */
function backALine() {
  if (!S.script || S.line === 0) return;
  if (S.rec) { remember(); if (S.rec.session.retake(S.line, S.line - 1, now())) flash('Back a line. The bad try is cut.'); }
  moveTo(S.line - 1);
}

function dragOver(box) {
  const head = box.querySelector('.head');
  head.addEventListener('mousedown', (e) => {
    if (!box.classList.contains('over') || e.target.closest('button')) return;
    const r = box.getBoundingClientRect(), p = box.parentElement.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    const move = (m) => { box.style.left = `${m.clientX - p.left - dx}px`; box.style.top = `${m.clientY - p.top - dy}px`; };
    const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); };
    addEventListener('mousemove', move); addEventListener('mouseup', up);
  });
}

// Keys

export function key(e) {
  for (const f of app.hooks.recordKeys) { try { if (f(e, rec)) return true; } catch (err) { console.error(err); } }
  const k = e.key, ctrl = e.ctrlKey;
  if (ctrl && k === '.') return stop(), true;
  if (ctrl && (k === 'r' || k === 'R')) return (S.rec ? cancel(true) : start()), true;
  if (ctrl && (k === 'Backspace' || k === 'Delete')) return cancel(false), true;
  if (ctrl && (k === 'z' || k === 'Z')) return undoMark(), true;
  if (ctrl && (k === 'n' || k === 'N')) return writeScript(''), true;
  if (ctrl && (k === 'e' || k === 'E')) return writeScript(S.script?.text ?? ''), true;
  if (ctrl && (k === 'o' || k === 'O')) return openScript(), true;
  if (e.altKey && (k === 'ArrowLeft' || k === 'ArrowRight')) { if (S.rec) { remember(); S.rec.session.nudge(k === 'ArrowLeft' ? -0.25 : 0.25, e.shiftKey, now()); } return true; }
  if (ctrl || e.altKey || e.metaKey) return false;
  switch (k.toLowerCase()) {
    case 'r': if (!S.rec) start(); return true;
    case ' ': if (S.rec) togglePause(); else start(); return true;
    case 'x': scrap(); return true;
    case 'i': markIn(); return true;
    case 'o': markOut(); return true;
    case 'k': star(); return true;
    case 'm': toggleMute(); return true;
    case 'e': if (S.rec) stop({ edit: true }); else app.openLatest(); return true;
    case 't': cycleMode(); return true;
    case 'b': backALine(); return true;
    case 'arrowup': moveTo(S.line - 1); return true;
    case 'arrowdown': moveTo(S.line + 1); return true;
    case '+': case '=': resize(2); return true;
    case '-': resize(-2); return true;
    default: return false;
  }
}

export const isRecording = () => !!S.rec;
export function setProjectLabel(name) { if (el.project) el.project.textContent = name; }
export const scrapNow = scrap;
