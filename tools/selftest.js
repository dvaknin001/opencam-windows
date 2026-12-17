// Records and edits a made-up take with no camera, and checks what comes out. Nothing is played through the speakers:
// the voice is rendered to a file by Windows' speech synthesizer.
//   node tools/selftest.js [folder]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as store from '../lib/store.js';
import * as media from '../lib/media.js';
import * as recorder from '../lib/recorder.js';
import { TakeSession } from '../lib/core/session.js';
import * as T from '../lib/core/timeline.js';
import * as compose from '../lib/render/compose.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'opencam-selftest-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'opencam-selftest-src-'));
const { ffmpeg } = media.findTools();
if (!ffmpeg) { console.error('ffmpeg not found'); process.exit(1); }
const ok = (cond, what) => { if (!cond) { console.error(`FAIL ${what}`); process.exitCode = 1; } else console.log(`ok   ${what}`); };

// A voice, to a file only.
const voice = path.join(work, 'voice.wav');
const said = 'Hello and welcome to the show. Today we talk about coffee. Um. Today we talk about coffee and why it matters.';
const ps = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${voice}'); $s.Speak('${said}'); $s.Dispose()`;
const tts = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
const haveVoice = tts.status === 0 && fs.existsSync(voice);
ok(haveVoice || true, `voice rendered to a file (${haveVoice ? 'speech' : 'none, a tone instead'})`);

// A camera: a test picture with the voice, as the window's MediaRecorder writes it (fragmented MP4, H.264).
const raw = path.join(work, 'raw.mp4');
const audioIn = haveVoice ? ['-i', voice] : ['-f', 'lavfi', '-i', 'sine=frequency=220:duration=12'];
execFileSync(ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30', ...audioIn, '-af', 'apad', '-t', '12',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', raw]);
// The mic as the worklet sends it: 24-bit mono at 48 kHz.
const pcm = execFileSync(ffmpeg, ['-hide_banner', '-v', 'error', ...audioIn, '-af', 'apad', '-t', '12', '-ac', '1', '-ar', '48000', '-f', 's24le', '-'], { maxBuffer: 1 << 28 });

store.ensureRoot(root);
const id = 'REC_20261217_120000';
const files = recorder.begin({ root, project: null, id, info: { camera: 'Test picture', mic: 'Test voice', sampleRate: 48000, channels: 1 } });
const bytes = fs.readFileSync(raw);
for (let i = 0; i < bytes.length; i += 65536) recorder.videoChunk(id, bytes.subarray(i, i + 65536));
for (let i = 0; i < pcm.length; i += 14400) recorder.audioChunk(id, pcm.subarray(i, i + 14400));
ok(fs.existsSync(path.join(root, `.recording_${id}.json`)), 'a note says the take is being recorded');

const session = new TakeSession({ startedAt: new Date(2026, 11, 17, 12), movieFile: `${id}.mov`, wavFile: `${id}.WAV`, width: 1920, height: 1080, fps: 30, codec: 'h264', droppedFrames: 0, camera: 'Test picture', mic: 'Test voice', sampleRate: 48000 });
session.markIn(1); session.markOut(2);
session.keeper(5);
const { dir } = await recorder.finish(id, session.take(12));
ok(!fs.existsSync(path.join(root, `.recording_${id}.json`)), 'the note is gone once the take is saved');
const doc = store.readTake(dir, id);
ok(doc.schema === 'freethecam.take/1' && doc.id === id, 'the take document is freethecam.take/1');
ok(doc.media.length === 2 && doc.media.every((m) => m.fingerprint.length === 64), 'camera and mic are registered with fingerprints');
const info = await media.probe(files.movie);
ok(info.width === 1920 && info.height === 1080, `the movie is the camera's own size (${info.width}x${info.height})`);
ok(Math.abs(info.duration - 12) < 0.3, `the movie is whole (${info.duration.toFixed(2)} s)`);
const wav = await media.probe(files.wav);
ok(Math.abs(wav.duration - 12) < 0.05, `the WAV is whole (${wav.duration.toFixed(2)} s)`);
ok(fs.readFileSync(files.wav).readUInt16LE(34) === 24, 'the WAV is 24-bit');

// Edit: the marks become cuts, and a second cut is added.
const timeline = T.fromRecording(doc.recording);
T.addCut(timeline, 8, 9, 'Cut', 12);
store.updateTake(dir, id, (d) => { d.edit = { schema: 'recorder.edit/1', title: 'Self test: one', timeline }; });
ok(store.readTake(dir, id).edit.timeline.cuts.length === 2, 'the edit is saved in the take');

// Peaks and Clean up
const p = await media.peaks(files.wav, path.join(dir, 'cache', `${id}.peaks.json`));
ok(p.peaks.length > 500, `the sound's peaks (${p.peaks.length})`);

// Transcript, with the speech model, on this PC.
let words = [];
if (haveVoice && !process.env.SKIP_WHISPER) {
  const out = path.join(dir, 'cache', `${id}.words.json`);
  const r = spawnSync('python', [path.join(here, 'transcribe.py'), files.wav, out, '--model', 'base', '--language', 'en'], { encoding: 'utf8' });
  ok(r.status === 0, `transcript made${r.status ? `: ${r.stdout.slice(-300)} ${r.stderr.slice(-300)}` : ''}`);
  if (r.status === 0) {
    words = JSON.parse(fs.readFileSync(out, 'utf8')).words;
    ok(words.length > 10, `words heard: ${words.map((w) => w.text).join(' ')}`);
  }
}
const found = T.suggestions(timeline, 12, { peaks: p.peaks, rate: p.rate, words });
console.log(`     Clean up found: ${found.map((f) => `${f.why} ${f.start.toFixed(2)}-${f.end.toFixed(2)}`).join(', ') || 'nothing'}`);
if (words.length) ok(found.some((f) => f.why === 'Repeat' || f.why === 'Filler'), 'Clean up finds the line said twice, or the um');

// Export
const out = store.exportName(dir, id, 'edit', 'Self test: one', '.mp4');
const docNow = store.readTake(dir, id);
await compose.render({ dir, id, doc: docNow, edit: docNow.edit, timeline, out, kind: 'edit' });
const e = await media.probe(out);
ok(path.basename(out) === `${id}_edit_v1 - Self test one.mp4`, `export named ${path.basename(out)}`);
ok(Math.abs(e.duration - 10) < 0.25, `the export is the take less its cuts (${e.duration.toFixed(2)} s of 10)`);
ok(e.width === 1920 && e.audio, 'the export has the picture at its size, and the voice');
const v = store.exportName(dir, id, 'voice', null, '.m4a');
await compose.render({ dir, id, doc: docNow, edit: docNow.edit, timeline, out: v, kind: 'voice' });
// A part recorded in place of a cut (a fill of this same take, as Duplicate makes) plays there.
const t2 = structuredClone(timeline);
t2.cuts.push({ id: T.uuid(), start: 10, end: 10, why: 'Added', on: true, fill: { file: '.', parts: [{ start: 3, end: 4 }] } });
const b = store.exportName(dir, id, 'edit', 'parts', '.mp4');
await compose.render({ dir, id, doc: docNow, edit: docNow.edit, timeline: t2, out: b, kind: 'edit' });
ok(Math.abs((await media.probe(b)).duration - 11) < 0.25, 'a duplicated part plays where it was put');
const best = store.exportName(dir, id, 'edit', 'best', '.mov');
await compose.render({ dir, id, doc: docNow, edit: docNow.edit, timeline, out: best, kind: 'best' });
ok((await media.probe(best)).codec === 'prores', 'best quality is ProRes');
ok(Math.abs((await media.probe(v)).duration - 10) < 0.15, 'only the voice');

// A take cut short: pieces and a note are left, and the next start finishes it.
const id2 = 'REC_20261217_120100';
recorder.begin({ root, project: null, id: id2, info: { camera: 'Test picture', mic: 'Test voice', sampleRate: 48000, channels: 1 } });
for (let i = 0; i < bytes.length / 2; i += 65536) recorder.videoChunk(id2, bytes.subarray(i, Math.min(i + 65536, bytes.length / 2)));
recorder.audioChunk(id2, pcm.subarray(0, 48000 * 3 * 5));
const note = path.join(root, `.recording_${id2}.json`);
const n = JSON.parse(fs.readFileSync(note, 'utf8'));
n.by.pid = 999999; // as if the app had crashed
fs.writeFileSync(note, JSON.stringify(n));
const fixed = await recorder.recoverCutShort(root);
ok(fixed.length === 1 && !fixed[0].error, `a take cut short is finished${fixed[0]?.error ? `: ${fixed[0].error}` : ''}`);
const d2 = store.readTake(store.projectDir(root, 'Inbox'), id2);
ok(d2?.recording?.duration_s > 2, `and saved up to that moment (${d2?.recording?.duration_s?.toFixed?.(2)} s)`);

console.log(process.exitCode ? '\nSelf test FAILED' : `\nSelf test passed. Files in ${root}`);
fs.rmSync(work, { recursive: true, force: true });
