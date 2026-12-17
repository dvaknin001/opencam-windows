// Projects and takes on disk, in the same layout as the Mac app (docs/FORMAT.md), so a folder of takes opens on either.
// A project is `<Name>.ftc/` with media/, takes/, exports/ and cache/. Takes with no project are in Inbox.ftc.
// Recordings are never changed or overwritten here, and are only removed by the person, to the Recycle Bin.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';

export const EXT = 'ftc';
export const INBOX = 'Inbox';
export const TAKE_SCHEMA = 'freethecam.take/1';
export const PROJECT_SCHEMA = 'freethecam.project/1';
export const EDIT_SCHEMA = 'recorder.edit/1';

export const defaultRoot = () => path.join(os.homedir(), 'Videos', 'OpenCam');

export const projectDir = (root, name) => path.join(root, `${name}.${EXT}`);

/** Each save is first put in `<file>.journal` and forced onto the disk, so a crash leaves the old file or the new one. */
export function safeWrite(file, data) {
  const journal = `${file}.journal`;
  fs.rmSync(journal, { force: true });
  const fd = fs.openSync(journal, 'w');
  try {
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  const temp = path.join(path.dirname(file), `.${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, data);
    fs.renameSync(temp, file);
  } catch (e) {
    fs.rmSync(temp, { force: true });
    fs.rmSync(journal, { force: true });
    throw e;
  }
  fs.rmSync(journal, { force: true });
}

/** null: there is no file. A whole journal wins when the file is broken or older. */
export function safeRead(file, works = (d) => { try { JSON.parse(d); return true; } catch { return false; } }) {
  const journal = `${file}.journal`;
  const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return null; } };
  const left = mtime(journal);
  if (left !== null) {
    const data = fs.readFileSync(journal, 'utf8');
    if (works(data)) {
      const current = mtime(file);
      let broken = current === null;
      if (!broken) { try { JSON.parse(fs.readFileSync(file, 'utf8')); } catch { broken = true; } }
      if (broken || left >= current) return data;
    }
  }
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file, 'utf8');
}

const json = (v) => `${JSON.stringify(v, null, 2)}\n`;

export function createProject(dir, name) {
  for (const sub of ['media', 'takes', 'exports', 'cache']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  const file = path.join(dir, 'project.json');
  if (!fs.existsSync(file)) {
    safeWrite(file, json({ schema: PROJECT_SCHEMA, id: crypto.randomUUID().toUpperCase(), name, created_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z') }));
  }
  return dir;
}

export function ensureRoot(root) {
  fs.mkdirSync(root, { recursive: true });
  createProject(projectDir(root, INBOX), INBOX);
}

export function listProjects(root) {
  ensureRoot(root);
  const out = [];
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    if (!e.isDirectory() || !e.name.endsWith(`.${EXT}`) || e.name.startsWith('.')) continue;
    const dir = path.join(root, e.name);
    const folder = e.name.slice(0, -(EXT.length + 1));
    let name = folder;
    try { name = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8')).name || folder; } catch {}
    out.push({ dir, folder, name: folder === INBOX ? 'Unsorted' : name, inbox: folder === INBOX });
  }
  return out.sort((a, b) => (a.inbox ? -1 : b.inbox ? 1 : a.name.localeCompare(b.name)));
}

export function takeFile(dir, id) { return path.join(dir, 'takes', `${id}.json`); }

/** Throws when the file is there but cannot be read, or was saved by a newer version: it is never replaced by mistake. */
export function readTake(dir, id) {
  const data = safeRead(takeFile(dir, id), (d) => { try { return JSON.parse(d).schema === TAKE_SCHEMA; } catch { return false; } });
  if (data === null) return null;
  const doc = JSON.parse(data);
  if (doc.schema !== TAKE_SCHEMA) throw new Error('This was saved by a newer version of OpenCam.');
  // The copy beside it, for versions that drop layers.
  if (doc.edit && !('layers' in (doc.edit.timeline ?? {}))) {
    try {
      const side = JSON.parse(fs.readFileSync(path.join(dir, 'takes', `${id}.layers.json`), 'utf8'));
      if (doc.edit.timeline && Array.isArray(side.layers)) doc.edit.timeline.layers = side.layers;
    } catch {}
  }
  return doc;
}

/** The one way to change a take's document: read, change, replace in one step. */
export function updateTake(dir, id, body) {
  const old = readTake(dir, id) ?? { schema: TAKE_SCHEMA, id };
  const doc = structuredClone(old);
  body(doc);
  if (doc.edit) doc.edit.schema ??= EDIT_SCHEMA;
  safeWrite(takeFile(dir, id), json(doc));
  if (doc.edit?.timeline?.layers) {
    safeWrite(path.join(dir, 'takes', `${id}.layers.json`), json({ schema: 'freethecam.layers/1', layers: doc.edit.timeline.layers }));
  }
  return doc;
}

/** SHA-256 of the size as text, the first megabyte and the last. A file smaller than a megabyte counts twice. */
export function fingerprint(file) {
  const size = fs.statSync(file).size;
  const block = 1 << 20;
  const hash = crypto.createHash('sha256');
  hash.update(String(size));
  const fd = fs.openSync(file, 'r');
  try {
    const read = (at, n) => { const b = Buffer.alloc(n); const got = fs.readSync(fd, b, 0, n, at); return b.subarray(0, got); };
    hash.update(read(0, Math.min(block, size)));
    hash.update(read(Math.max(0, size - block), Math.min(block, size)));
  } finally {
    fs.closeSync(fd);
  }
  return { bytes: size, fingerprint: hash.digest('hex') };
}

export function mediaOf(dir, id) {
  const media = path.join(dir, 'media');
  const files = [[`${id}.mov`, 'camera'], [`${id}.WAV`, 'mic']];
  for (const f of safeList(media)) if (f.startsWith(`${id}.`) && f.endsWith('.screen.mov')) files.push([f, 'screen']);
  return files.filter(([f]) => fs.existsSync(path.join(media, f))).map(([file, role]) => ({ role, file, ...fingerprint(path.join(media, file)) }));
}

function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }

/** Every take in a project, newest first, with what the Cutting room shows on its card. */
export function listTakes(dir) {
  const out = [];
  for (const f of safeList(path.join(dir, 'takes'))) {
    if (!f.endsWith('.json') || f.startsWith('.') || f.endsWith('.layers.json')) continue;
    const id = f.slice(0, -5);
    let doc;
    try { doc = readTake(dir, id); } catch (e) { out.push({ id, dir, error: e.message }); continue; }
    if (!doc || doc.edit?.partOf || doc.partOf) continue; // a part recorded into another take
    const rec = doc.recording;
    const t = doc.edit?.timeline;
    const cuts = t ? t.cuts.filter((c) => c.on !== false).length : (rec?.marks ?? []).filter((m) => m.type === 'cut').length;
    out.push({
      id, dir,
      title: doc.edit?.title || null,
      startedAt: rec?.started_at ?? null,
      duration: rec?.duration_s ?? 0,
      width: rec?.video?.width, height: rec?.video?.height,
      cuts,
      movie: path.join(dir, 'media', `${id}.mov`),
      hasMovie: fs.existsSync(path.join(dir, 'media', `${id}.mov`)),
      thumb: path.join(dir, 'cache', `${id}.thumb.jpg`),
      transcribed: fs.existsSync(path.join(dir, 'cache', `${id}.words.json`)),
      exports: exportsOf(dir, id),
    });
  }
  return out.sort((a, b) => (b.startedAt ?? b.id).localeCompare(a.startedAt ?? a.id));
}

/** `REC_1` never counts `REC_12`. */
export function exportsOf(dir, id) {
  return safeList(path.join(dir, 'exports'))
    .filter((n) => n.startsWith(`${id}_`) && /^_[A-Za-z0-9_-]+_v\d+/.test(n.slice(id.length)))
    .map((n) => path.join(dir, 'exports', n));
}

// Names of exports: the take's file name, what it is, a version, and ` - ` and the title.

export function safeTitle(title, take) {
  if (!title) return null;
  let text = title.replace(/[\u0000-\u001f\u007f/:\\]/g, ' ').split(' ').filter(Boolean).join(' ');
  text = text.replace(/^\.+/, '').slice(0, 60).trim().replace(/^\.+/, '');
  // Windows also refuses these in a file name.
  text = text.replace(/[<>"|?*]/g, ' ').trim();
  if (!text || text.toLowerCase() === take.toLowerCase()) return null;
  return text;
}

export function nextVersion(stem, folder) {
  let highest = 0;
  for (const n of safeList(folder)) {
    if (!n.startsWith(stem)) continue;
    const m = /^\d+/.exec(n.slice(stem.length));
    if (m) highest = Math.max(highest, Number(m[0]));
  }
  return highest + 1;
}

export function exportName(dir, id, kind, title, ext) {
  const folder = path.join(dir, 'exports');
  fs.mkdirSync(folder, { recursive: true });
  const stem = `${id}_${kind}_v`;
  const t = safeTitle(title, id);
  return path.join(folder, `${stem}${nextVersion(stem, folder)}${t ? ` - ${t}` : ''}${ext}`);
}

/** Every file that belongs to a take: its recordings, its document and what sits beside it, its cache and its exports. */
export function filesOf(dir, id) {
  const pick = (sub, test) => safeList(path.join(dir, sub)).filter(test).map((n) => path.join(dir, sub, n));
  const mine = (n) => n === id || n.startsWith(`${id}.`) || n.startsWith(`.${id}.`) || n.startsWith(`${id}_cam2`);
  return [
    ...pick('media', mine),
    ...pick('takes', mine),
    ...pick('cache', mine),
    ...exportsOf(dir, id),
  ];
}

/** Moves a take to another project. Never writes over a file there; a move that is cut off is listed in `.moving.json`. */
export async function moveTake(root, fromDir, id, toDir) {
  if (path.resolve(fromDir) === path.resolve(toDir)) return;
  createProject(toDir, path.basename(toDir, `.${EXT}`));
  const files = filesOf(fromDir, id);
  const pairs = files.map((f) => [f, path.join(toDir, path.relative(fromDir, f))]);
  for (const [, to] of pairs) if (fs.existsSync(to)) throw new Error(`There is already a take called ${id} there.`);
  const note = path.join(root, '.moving.json');
  safeWrite(note, json({ files: pairs.map(([from, to]) => ({ from, to })) }));
  for (const [from, to] of pairs) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    await fsp.rename(from, to);
  }
  fs.rmSync(note, { force: true });
}

/** A move that did not finish: put the files back. */
export function finishMoves(root) {
  const note = path.join(root, '.moving.json');
  if (!fs.existsSync(note)) return;
  try {
    for (const { from, to } of JSON.parse(fs.readFileSync(note, 'utf8')).files) {
      if (fs.existsSync(to) && !fs.existsSync(from)) fs.renameSync(to, from);
    }
    fs.rmSync(note, { force: true });
  } catch {}
}
