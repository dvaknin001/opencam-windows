// The files of a take being recorded. The window sends the picture in half-second pieces and the mic as 24-bit samples;
// both are on disk at once, so a crash loses at most the last moment. A note beside the projects, `.recording_<take>.json`,
// says a take is being recorded. One left over at the next start is a take that was cut short, and is finished then.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { WavWriter, finishMovie, fixWavHeader, probe } from './media.js';
import { createProject, updateTake, mediaOf, safeWrite, projectDir, INBOX } from './store.js';

const live = new Map();

const noteFile = (root, id) => path.join(root, `.recording_${id}.json`);

/** Starts the files of a take. Returns where they are. */
export function begin({ root, project, id, info, ext = 'mp4' }) {
  const dir = project ?? projectDir(root, INBOX);
  createProject(dir, path.basename(dir, '.ftc'));
  const media = path.join(dir, 'media');
  const movie = path.join(media, `${id}.mov`);
  const wav = path.join(media, `${id}.WAV`);
  const raw = path.join(media, `.${id}.recording.${ext}`);
  for (const f of [movie, wav, raw]) if (fs.existsSync(f)) throw new Error(`${path.basename(f)} is there already, and is never written over.`);
  const video = fs.openSync(raw, 'wx');
  const audio = new WavWriter(wav, { channels: info.channels ?? 1, rate: info.sampleRate ?? 48000 });
  const rec = { id, root, dir, movie, wav, raw, video, audio, info, written: 0 };
  live.set(id, rec);
  writeNote(rec, null);
  return { id, dir, movie, wav };
}

function writeNote(rec, take) {
  safeWrite(noteFile(rec.root, rec.id), JSON.stringify({
    movie: rec.movie, raw: rec.raw, wav: rec.wav, project: rec.dir, take: rec.id,
    camera: rec.info.camera, mic: rec.info.mic, recording: take,
    by: { app: 'OpenCam for Windows', host: os.hostname(), pid: process.pid },
  }, null, 2));
}

export function videoChunk(id, data) {
  const rec = live.get(id);
  if (!rec) return;
  fs.writeSync(rec.video, Buffer.from(data));
  rec.written += data.byteLength;
}

export function audioChunk(id, data) { live.get(id)?.audio.write(Buffer.from(data)); }

/** Every few seconds: what was recorded so far is forced onto the disk, and the note has the marks. */
export function autosave(id, take) {
  const rec = live.get(id);
  if (!rec) return;
  try { fs.fsyncSync(rec.video); } catch {}
  rec.audio.sync();
  writeNote(rec, take);
}

function close(rec) {
  try { fs.closeSync(rec.video); } catch {}
  rec.audio.close();
  live.delete(rec.id);
}

/** Stop: the movie is made from the pieces, and the take's document is written. */
export async function finish(id, take) {
  const rec = live.get(id);
  if (!rec) throw new Error('That take is not being recorded.');
  close(rec);
  return complete(rec, take);
}

async function complete(rec, take) {
  const info = await finishMovie(rec.raw, rec.movie);
  // The pieces are the same picture as the movie, which is now whole and checked: they are not a recording of their own.
  fs.rmSync(rec.raw, { force: true });
  const recording = { ...take };
  recording.video = { ...recording.video, width: info.width || recording.video.width, height: info.height || recording.video.height, codec: info.codec || recording.video.codec };
  if (info.fps && !recording.video.fps) recording.video.fps = Math.round(info.fps * 1000) / 1000; // the camera's own rate wins: a dim room drops frames
  const doc = updateTake(rec.dir, rec.id, (d) => {
    d.id = rec.id;
    d.media = mediaOf(rec.dir, rec.id);
    d.recording = recording;
  });
  fs.rmSync(noteFile(rec.root, rec.id), { force: true });
  return { doc, dir: rec.dir, id: rec.id };
}

/** Cancel or Restart: nothing is kept. What was recorded goes to the Recycle Bin, not away for good. */
export async function cancel(id, trash) {
  const rec = live.get(id);
  if (!rec) return;
  close(rec);
  for (const f of [rec.raw, rec.wav]) if (fs.existsSync(f)) await trash(f);
  fs.rmSync(noteFile(rec.root, rec.id), { force: true });
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Takes cut short by a crash or a power cut, finished as Stop would have. */
export async function recoverCutShort(root) {
  const done = [];
  let names = [];
  try { names = fs.readdirSync(root); } catch { return done; }
  for (const n of names) {
    if (!n.startsWith('.recording_') || !n.endsWith('.json')) continue;
    const file = path.join(root, n);
    let note;
    try { note = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
    if (note.by?.host && note.by.host !== os.hostname()) continue; // another computer's, on a shared disk
    if (note.by?.pid === process.pid || (note.by?.pid && alive(note.by.pid))) continue; // still being recorded
    try {
      if (fs.existsSync(note.wav)) fixWavHeader(note.wav);
      if (fs.existsSync(note.movie)) { fs.rmSync(file, { force: true }); continue; }
      if (!fs.existsSync(note.raw) || fs.statSync(note.raw).size === 0) continue;
      const rec = { id: note.take, root, dir: note.project, movie: note.movie, raw: note.raw, wav: note.wav, info: {} };
      let take = note.recording;
      if (!take) {
        const p = await probe(note.raw).catch(() => ({ duration: 0, width: 0, height: 0, fps: 0, codec: '' }));
        take = {
          schema: 'recorder.take/1', id: null, started_at: new Date(fs.statSync(note.raw).birthtimeMs).toISOString().replace(/\.\d+Z$/, 'Z'),
          duration_s: p.duration, video: { file: path.basename(note.movie), width: p.width, height: p.height, fps: p.fps, codec: p.codec, dropped_frames: 0 },
          audio: { file: path.basename(note.wav), device: note.mic ?? '', sample_rate: 48000 }, camera: note.camera ?? '', script: null,
          segments: [{ start: 0, end: p.duration, first_line: null, last_line: null }], mutes: [], marks: [], line_times: [],
        };
      }
      done.push(await complete(rec, take));
    } catch (e) {
      done.push({ id: note.take, error: e.message });
    }
  }
  return done;
}

export const recording = () => live.size > 0;
