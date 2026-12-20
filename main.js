// OpenCam for Windows: the app's process. It owns the files; the window asks for everything through preload.cjs.

import { app, BrowserWindow, ipcMain, shell, dialog, session, Menu, protocol, net } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as store from './lib/store.js';
import * as media from './lib/media.js';
import * as recorder from './lib/recorder.js';
import { normalize, fromRecording } from './lib/core/timeline.js';
import * as compose from './lib/render/compose.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

protocol.registerSchemesAsPrivileged([{ scheme: 'media', privileges: { stream: true, supportFetchAPI: true, bypassCSP: true } }]);

let settings = {};
function loadSettings() {
  try { settings = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { settings = {}; }
  settings.root ??= store.defaultRoot();
  settings.whisperModel ??= 'small';
  return settings;
}
function saveSettings() {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  store.safeWrite(settingsFile(), JSON.stringify(settings, null, 2));
}

const trash = (f) => shell.trashItem(f);
const projectFolder = (p) => (p && path.resolve(p).startsWith(path.resolve(settings.root)) ? p : store.projectDir(settings.root, store.INBOX));

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 980, minHeight: 640,
    backgroundColor: '#0d1220', title: 'OpenCam',
    icon: path.join(here, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: false, backgroundThrottling: false },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(here, 'renderer', 'index.html'));
  win.on('close', (e) => {
    if (!recorder.recording()) return;
    const pick = dialog.showMessageBoxSync(win, { type: 'warning', buttons: ['Keep recording', 'Stop and quit'], defaultId: 0, message: 'A take is being recorded.', detail: 'Stop it first, so it is saved with its marks.' });
    if (pick === 0) e.preventDefault();
  });
}

if (process.env.OPENCAM_USERDATA) app.setPath('userData', process.env.OPENCAM_USERDATA);

app.whenReady().then(async () => {
  loadSettings();
  if (process.env.OPENCAM_ROOT) settings.root = process.env.OPENCAM_ROOT;
  // Direct iPhone launch skips the PC webcam and opens only the capture window.
  if (process.argv.includes('--iphone')) {
    try {
      const { launch } = await import('./lib/iphone/controller.js');
      await launch(path.join(settings.root, 'iPhone'));
    } catch (e) {
      dialog.showErrorBox('OpenCam | iPhone', e.message);
      app.quit();
    }
    return;
  }
  store.ensureRoot(settings.root);
  store.finishMoves(settings.root);

  // Recordings are played from disk, with seeking, without letting the page read anything else.
  protocol.handle('media', (req) => {
    const file = decodeURIComponent(new URL(req.url).pathname.replace(/^\//, ''));
    const ok = [settings.root, app.getPath('userData'), app.getPath('temp')].some((r) => path.resolve(file).toLowerCase().startsWith(path.resolve(r).toLowerCase()));
    if (!ok) return new Response('Not here', { status: 403 });
    return net.fetch(pathToFileURL(file).toString(), { headers: req.headers });
  });

  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write'].includes(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => ['media', 'display-capture'].includes(permission));
  await loadModules();
  createWindow();
  if (process.env.OPENCAM_SMOKE) smoke(process.env.OPENCAM_SMOKE);

  // A take cut short last time is finished now, before anything else.
  const found = await recorder.recoverCutShort(settings.root);
  const tell = () => win.webContents.send('recovered', found.map((f) => ({ id: f.id, error: f.error })));
  if (found.length) { if (win.webContents.isLoading()) win.webContents.once('did-finish-load', tell); else tell(); }
});

/** A check of the window without a person: each room's picture and every error the page logs, into `out`. Then it quits. */
function smoke(out) {
  fs.mkdirSync(out, { recursive: true });
  const log = [];
  win.webContents.on('console-message', (e) => log.push(`${e.level} ${e.message} (${e.sourceId}:${e.lineNumber})`));
  win.webContents.on('render-process-gone', (_e, d) => log.push(`gone ${d.reason}`));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  win.webContents.once('did-finish-load', async () => {
    const steps = (process.env.OPENCAM_SMOKE_STEPS ?? 'record,cutting,editor,howto,settings').split(',');
    for (const room of steps) {
      await wait(room === 'record' ? 4000 : 2500);
      if (room === 'rectest') {
        // A real take: the camera and mic for a few seconds, a scrap, and stop.
        const report = await win.webContents.executeJavaScript(`(async () => {
          const v = document.querySelector('#stage video');
          const kinds = ['video/mp4;codecs=avc1.640034,mp4a.40.2', 'video/mp4', 'video/webm;codecs=h264,opus'].map((k) => k + ' ' + MediaRecorder.isTypeSupported(k));
          const c = document.createElement('canvas'); c.width = 64; c.height = 36; const g = c.getContext('2d');
          g.drawImage(v, 0, 0, 64, 36); const d = g.getImageData(0, 0, 64, 36).data; let sum = 0; for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i+1] + d[i+2];
          return { size: v.videoWidth + 'x' + v.videoHeight, brightness: Math.round(sum / (d.length / 4) / 3), kinds };
        })()`);
        log.push(`rectest ${JSON.stringify(report)}`);
        const key = (k, ctrl = false) => win.webContents.executeJavaScript(`dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', ctrlKey: ${ctrl} })); true`);
        await key('r'); await wait(3000); await key('k'); await wait(2500); await key('x'); await wait(500);
        fs.writeFileSync(path.join(out, 'rolling.png'), (await win.webContents.capturePage()).toPNG());
        await key('.', true); await wait(6000);
      } else if (room === 'editor') {
        await win.webContents.executeJavaScript(`document.querySelector('.take-card')?.click(); true`);
        await wait(3500);
      } else {
        await win.webContents.executeJavaScript(`document.querySelector('.room-link[data-room="${room}"]')?.click(); true`);
        await wait(1200);
      }
      fs.writeFileSync(path.join(out, `${room}.png`), (await win.webContents.capturePage()).toPNG());
    }
    fs.writeFileSync(path.join(out, 'console.txt'), log.join('\n'));
    app.exit(0);
  });
}

app.on('window-all-closed', () => app.quit());

/**
 * What the modules in lib/ipc/*.js get: see docs/MODULES.md. Each exports `register(ctx)`, and adds its own handlers with
 * ctx.handle. Nothing else of main.js is theirs to change.
 */
const ctx = {
  get settings() { return settings; },
  get win() { return win; },
  here, app, store, media, compose, recorder, shell, dialog,
  handle: (...a) => handle(...a),
  on: (name, fn) => ipcMain.on(name, fn),
  send: (...a) => send(...a),
  trash: (f) => shell.trashItem(f),
  saveSettings: () => saveSettings(),
  resolveLibrary: null, // set by the library module: clip id -> file path
  afterTake: [], // functions (dir, id, doc) run after each take is saved
  onQuit: [],
};

async function loadModules() {
  const dir = path.join(here, 'lib', 'ipc');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.js')).sort() : []) {
    try { (await import(pathToFileURL(path.join(dir, f)).href)).register?.(ctx); } catch (e) { console.error(`module ${f}: ${e.stack}`); }
  }
}

/** The window's modules, renderer/modules/*.js. */
const rendererModules = () => {
  const dir = path.join(here, 'renderer', 'modules');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.js')).sort() : [];
};

const handle = (name, fn) => ipcMain.handle(name, async (_e, ...args) => {
  try { return { ok: true, value: await fn(...args) }; } catch (e) { return { ok: false, error: e.message }; }
});
const send = (channel, ...args) => win?.webContents.send(channel, ...args);

// Settings

handle('app:modules', () => rendererModules());
handle('settings:get', () => ({ ...settings, tools: media.findTools() }));
handle('settings:set', (patch) => { Object.assign(settings, patch); saveSettings(); store.ensureRoot(settings.root); return settings; });
handle('settings:chooseRoot', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Where new takes are saved', properties: ['openDirectory', 'createDirectory'], defaultPath: settings.root });
  if (r.canceled || !r.filePaths[0]) return null;
  settings.root = r.filePaths[0];
  saveSettings();
  store.ensureRoot(settings.root);
  return settings.root;
});

// Library

handle('library:list', () => store.listProjects(settings.root).map((p) => ({ ...p, takes: store.listTakes(p.dir) })));
handle('project:create', (name) => {
  const clean = String(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().slice(0, 60);
  if (!clean || clean.toLowerCase() === store.INBOX.toLowerCase()) throw new Error('Pick another name.');
  const dir = store.projectDir(settings.root, clean);
  if (fs.existsSync(dir)) throw new Error('There is a project with that name.');
  store.createProject(dir, clean);
  return dir;
});
handle('take:move', (dir, id, to) => store.moveTake(settings.root, dir, id, to));
handle('take:trash', async (dir, id) => {
  for (const f of store.filesOf(dir, id)) await trash(f);
});
handle('take:thumb', async (dir, id) => {
  const movie = path.join(dir, 'media', `${id}.mov`);
  if (!fs.existsSync(movie)) return null;
  return media.thumbnail(movie, path.join(dir, 'cache', `${id}.thumb.jpg`));
});

// One take

handle('take:open', (dir, id) => {
  const doc = store.readTake(dir, id);
  if (!doc) throw new Error('This take has no document.');
  const edit = doc.edit ?? { schema: store.EDIT_SCHEMA };
  edit.timeline = edit.timeline ? normalize(edit.timeline) : fromRecording(doc.recording);
  let words = null;
  try { words = JSON.parse(fs.readFileSync(path.join(dir, 'cache', `${id}.words.json`), 'utf8')).words; } catch {}
  const movie = path.join(dir, 'media', `${id}.mov`);
  const proxyFile = path.join(dir, 'cache', `${id}.proxy.mp4`);
  const own = doc.recording?.duration_s ?? 0;
  const files = fs.existsSync(path.join(dir, 'media')) ? fs.readdirSync(path.join(dir, 'media')) : [];
  // Where each part from elsewhere is: the project's assets, a job's, or the library.
  const paths = {};
  const c = { dir, resolveLibrary: ctx.resolveLibrary };
  for (const cut of edit.timeline.cuts) {
    const f = cut.fill?.file;
    if (!f || f === '.' || !/^(library|made)\//.test(f)) continue;
    try { const p = compose.mediaPath(c, f); if (fs.existsSync(p)) paths[f] = p; } catch {}
  }
  return {
    dir, id, doc, edit, words, files, paths, own,
    movie, wav: path.join(dir, 'media', `${id}.WAV`),
    proxy: fs.existsSync(proxyFile) ? proxyFile : null,
    length: own + (edit.more ?? []).reduce((s, m) => s + m.length, 0),
  };
});

handle('take:saveEdit', (dir, id, edit) => {
  store.updateTake(dir, id, (d) => { d.edit = { ...(d.edit ?? {}), ...edit, schema: store.EDIT_SCHEMA }; });
  return true;
});

handle('take:peaks', async (dir, id) => {
  const wav = path.join(dir, 'media', `${id}.WAV`);
  const src = fs.existsSync(wav) ? wav : path.join(dir, 'media', `${id}.mov`);
  return media.peaks(src, path.join(dir, 'cache', `${id}.peaks.json`));
});

handle('take:proxy', (dir, id) => media.proxy(path.join(dir, 'media', `${id}.mov`), path.join(dir, 'cache', `${id}.proxy.mp4`), (p) => send('progress', { what: 'proxy', id, p })));

const pythonFor = () => settings.python || 'python';

handle('take:transcribe', (dir, id) => new Promise((resolve, reject) => {
  const wav = path.join(dir, 'media', `${id}.WAV`);
  const src = fs.existsSync(wav) ? wav : path.join(dir, 'media', `${id}.mov`);
  const out = path.join(dir, 'cache', `${id}.words.json`);
  const script = path.join(here, 'tools', 'transcribe.py').replace('app.asar', 'app.asar.unpacked');
  const args = [script, src, out, '--model', settings.whisperModel, '--ffmpeg', media.findTools().ffmpeg ?? 'ffmpeg'];
  if (settings.language) args.push('--language', settings.language);
  const p = spawn(pythonFor(), args, { windowsHide: true });
  let last = '';
  p.stdout.on('data', (b) => {
    for (const l of b.toString().split(/\r?\n/)) {
      if (l.startsWith('progress ')) send('progress', { what: 'transcribe', id, p: Number(l.slice(9)) });
      else if (l.startsWith('error ')) last = l.slice(6);
    }
  });
  p.stderr.on('data', (b) => { const t = b.toString().trim(); if (t && !/warn|download|%\|/i.test(t)) last = t.split(/\r?\n/).at(-1); });
  p.on('error', () => reject(new Error('Python was not found. Install it, then run scripts\\setup.ps1.')));
  p.on('close', (code) => {
    if (code !== 0) return reject(new Error(last || 'Could not make the transcript.'));
    resolve(JSON.parse(fs.readFileSync(out, 'utf8')).words);
  });
}));

let exporting = null;
/** kind: edit (MP4 to post), best (MOV, best quality) or voice. Modules add more kinds through ctx.exportKinds. */
handle('take:export', async (dir, id, kind, timeline, title) => {
  const doc = store.readTake(dir, id);
  const ext = { voice: '.m4a', best: '.mov' }[kind] ?? '.mp4';
  const out = store.exportName(dir, id, kind === 'voice' ? 'voice' : 'edit', title, ext);
  exporting = new AbortController();
  try {
    await compose.render({
      dir, id, doc, edit: doc.edit, timeline, kind, out, settings, resolveLibrary: ctx.resolveLibrary,
      signal: exporting.signal, onProgress: (p) => send('progress', { what: 'export', id, p }),
    });
  } finally { exporting = null; }
  return out;
});
handle('take:cancelExport', () => exporting?.abort());

// Recording

handle('rec:begin', (opts) => recorder.begin({ ...opts, root: settings.root, project: projectFolder(opts.project) }));
ipcMain.on('rec:video', (_e, id, data) => recorder.videoChunk(id, data));
ipcMain.on('rec:audio', (_e, id, data) => recorder.audioChunk(id, data));
handle('rec:autosave', (id, take) => recorder.autosave(id, take));
handle('rec:finish', async (id, take) => {
  const r = await recorder.finish(id, take);
  media.thumbnail(r.doc ? path.join(r.dir, 'media', `${id}.mov`) : '', path.join(r.dir, 'cache', `${id}.thumb.jpg`), 0.5).catch(() => {});
  for (const f of ctx.afterTake) Promise.resolve().then(() => f(r.dir, r.id, r.doc)).catch((e) => console.error(e));
  return { dir: r.dir, id: r.id };
});
handle('rec:cancel', (id) => recorder.cancel(id, trash));

// Scripts for the prompter

handle('script:open', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Open a script', filters: [{ name: 'Scripts', extensions: ['txt', 'md'] }], properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return null;
  return { path: r.filePaths[0], title: path.basename(r.filePaths[0]).replace(/\.(txt|md)$/i, ''), text: fs.readFileSync(r.filePaths[0], 'utf8') };
});

// The shell

handle('shell:reveal', (f) => shell.showItemInFolder(f));
handle('shell:open', (f) => shell.openPath(f));
handle('shell:url', (u) => { if (/^https?:\/\//.test(u)) return shell.openExternal(u); });
