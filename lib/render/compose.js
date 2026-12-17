// One way to build the video (ARCHITECTURE.md, decision 5): what plays in the editor and what is exported come from the
// same playlist. This turns an edit into one ffmpeg run. Features add stages in lib/render/stages/*.js; see docs/MODULES.md.
//
// The plan: the playlist's segments are grouped into runs, each a stretch of one file read in order. A run is one input,
// picked with select, so a long take with many cuts is still decoded once. Run stages see the file's own time (`t`);
// after the runs are joined, video and audio stages see edited time.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findTools, run, probe } from '../media.js';
import { normalize, fromRecording } from '../core/timeline.js';
import { recordings, playlist, output, source } from '../core/pieces.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let stagesCache = null;

/** Every stage, in order. */
export async function stages() {
  if (stagesCache) return stagesCache;
  const dir = path.join(here, 'stages');
  const list = [];
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.js')).sort() : []) {
    const m = await import(pathToFileURL(path.join(dir, f)).href);
    list.push({ name: f.replace(/\.js$/, ''), order: 50, ...(m.default ?? m) });
  }
  stagesCache = list.sort((a, b) => a.order - b.order);
  return stagesCache;
}

export const between = (ranges, v = 't') => ranges.map((r) => `between(${v},${r.start.toFixed(4)},${r.end.toFixed(4)})`).join('+') || '0';

/** Where a file named in an edit is on disk. */
export function mediaPath(ctx, file) {
  if (file.startsWith('made/')) {
    const [, job, ...rest] = file.split('/');
    const name = rest.join('/');
    return job === 'you' ? path.join(ctx.dir, 'assets', name) : path.join(ctx.dir, 'jobs', job, 'assets', name);
  }
  if (file.startsWith('library/')) {
    const found = ctx.resolveLibrary?.(file.slice('library/'.length));
    if (!found) throw new Error(`The library clip ${file.slice(8)} can't be found. Is its drive plugged in?`);
    return found;
  }
  return path.join(ctx.dir, 'media', path.basename(file));
}

/** The voice of a recording: its own WAV when there is one, else the movie's sound. */
export function voicePath(ctx, file) {
  const movie = mediaPath(ctx, file);
  const wav = movie.replace(/\.[^.\\/]+$/, '.WAV');
  return fs.existsSync(wav) ? wav : movie;
}

/** Everything a stage may read. */
export async function context({ dir, id, doc, edit, timeline, kind = 'edit', settings = {}, resolveLibrary }) {
  edit = edit ?? doc.edit ?? {};
  const t = normalize(timeline ?? edit.timeline ?? fromRecording(doc.recording));
  const recs = recordings(id, doc.recording?.duration_s ?? 0, edit.more);
  const ctx = { dir, id, doc, edit, t, recs, kind, settings, resolveLibrary, files: null };
  ctx.files = new Set(fs.existsSync(path.join(dir, 'media')) ? fs.readdirSync(path.join(dir, 'media')) : []);
  const files = new Set([...ctx.files, ...t.cuts.filter((c) => c.fill && /^(library|made)\//.test(c.fill.file)).map((c) => c.fill.file)]);
  ctx.plan = playlist(t, recs, files);
  const main = mediaPath(ctx, `${id}.mov`);
  const info = fs.existsSync(main) ? await probe(main) : { width: 1920, height: 1080, fps: 30 };
  ctx.camera = { width: info.width || doc.recording?.video?.width || 1920, height: info.height || doc.recording?.video?.height || 1080 };
  ctx.fps = doc.recording?.video?.fps > 1 ? doc.recording.video.fps : info.fps > 1 ? info.fps : 30;
  // The finished picture's size. A frame stage may change it (wide, tall, a room).
  ctx.out = { ...ctx.camera };
  ctx.toEdited = (rec, atEnd) => output(rec, ctx.plan.pieces, atEnd);
  ctx.toRecording = (e) => source(e, ctx.plan.pieces);
  return ctx;
}

/** Stretches of one file read in order, so one input and one select do each. */
function runsOf(segments) {
  const runs = [];
  for (const s of segments) {
    const last = runs.at(-1);
    if (last && last.file === s.file && s.from >= last.segs.at(-1).to - 1e-6) last.segs.push(s);
    else runs.push({ file: s.file, kind: s.kind, here: s.here, segs: [s] });
  }
  return runs;
}

/**
 * Builds and runs ffmpeg. `kind`: `edit` (MP4 to post), `best` (MOV, best quality), `voice` (only the voice, M4A).
 * Writes in a hidden file and renames it when done, never over a file that is there.
 */
export async function render(opts) {
  const { out, kind = 'edit', onProgress, signal } = opts;
  const ctx = await context(opts);
  const all = await stages();
  for (const s of all) await s.prepare?.(ctx);
  const plan = ctx.plan;
  if (!plan.segments.length) throw new Error('Everything is cut. There is nothing to export.');
  const voiceOnly = kind === 'voice';
  const inputs = [];
  const input = (file, args = []) => { inputs.push({ file, args }); return inputs.length - 1; };
  ctx.input = input;
  const graph = [];
  let n = 0;
  const label = (p) => `${p}${n++}`;
  ctx.label = label;
  ctx.graph = graph;
  const R = Math.round(ctx.fps * 1000) / 1000;
  const runs = runsOf(plan.segments);
  const vs = [], as = [];
  for (const r of runs) {
    r.path = mediaPath(ctx, r.file);
    if (!fs.existsSync(r.path)) throw new Error(`${path.basename(r.path)} is missing, so the export can't be made.`);
    const sel = between(r.segs.map((s) => ({ start: s.from, end: s.to })));
    if (!voiceOnly) {
      const vi = input(r.path);
      let v = label('v');
      graph.push(`[${vi}:v]fps=${R},select='${sel}'[${v}]`);
      for (const s of all) if (s.run) { const nv = s.run(ctx, r, v); if (nv) v = nv; }
      const o = label('v');
      // A part of another size fills the frame the way the Mac app fits it: whole, centered.
      graph.push(`[${v}]setpts=N/(${R}*TB),scale=${ctx.out.width}:${ctx.out.height}:force_original_aspect_ratio=decrease,pad=${ctx.out.width}:${ctx.out.height}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[${o}]`);
      vs.push(o);
    }
    const ai = input(r.here ? voicePath(ctx, r.file) : r.path);
    let a = label('a');
    graph.push(`[${ai}:a]aresample=48000,aformat=channel_layouts=mono,aselect='${sel}'[${a}]`);
    for (const s of all) if (s.runAudio) { const na = s.runAudio(ctx, r, a); if (na) a = na; }
    const ao = label('a');
    graph.push(`[${a}]asetpts=N/SR/TB[${ao}]`);
    as.push(ao);
  }
  let v = null, a;
  if (runs.length === 1) { v = vs[0] ?? null; a = as[0]; }
  else {
    a = label('a');
    if (voiceOnly) graph.push(`${as.map((x) => `[${x}]`).join('')}concat=n=${as.length}:v=0:a=1[${a}]`);
    else { v = label('v'); graph.push(`${vs.map((x, i) => `[${x}][${as[i]}]`).join('')}concat=n=${runs.length}:v=1:a=1[${v}][${a}]`); }
  }
  for (const s of all) {
    if (!voiceOnly && s.video) { const nv = s.video(ctx, v); if (nv) v = nv; }
    if (s.audio) { const na = s.audio(ctx, a); if (na) a = na; }
  }
  const args = ['-hide_banner', '-y', '-progress', 'pipe:1', '-nostats'];
  for (const i of inputs) args.push(...i.args, '-i', i.file);
  const temp = path.join(path.dirname(out), `.${path.basename(out)}.part${path.extname(out)}`);
  const script = `${temp}.filter.txt`;
  fs.writeFileSync(script, graph.join(';\n'));
  args.push('-/filter_complex', script);
  if (voiceOnly) args.push('-map', `[${a}]`, '-c:a', 'aac', '-b:a', '256k');
  else {
    args.push('-map', `[${v}]`, '-map', `[${a}]`, '-r', String(R));
    if (kind === 'best') args.push('-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', '-c:a', 'pcm_s24le');
    else {
      args.push(...(await encoder()), '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart');
    }
  }
  args.push(temp);
  const { ffmpeg } = findTools();
  try {
    await run(ffmpeg, args, {
      signal,
      onLine: (l) => { const m = /^out_time_(?:us|ms)=(\d+)/.exec(l); if (m && onProgress) onProgress(Math.min(1, Number(m[1]) / 1e6 / (plan.length || 1))); },
    });
    if (fs.existsSync(out)) throw new Error(`${path.basename(out)} is there already.`);
    fs.renameSync(temp, out);
  } finally {
    fs.rmSync(temp, { force: true });
    if (!process.env.OPENCAM_KEEP_FILTER) fs.rmSync(script, { force: true });
  }
  for (const s of all) await s.after?.(ctx, out);
  return { out, length: plan.length, ctx };
}

let enc = null;
/** H.264 on the NVIDIA card when there is one, else on the processor. */
export async function encoder() {
  if (enc) return enc;
  const { ffmpeg } = findTools();
  try {
    await run(ffmpeg, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=256x256:d=0.1', '-c:v', 'h264_nvenc', '-f', 'null', '-']);
    enc = ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '19', '-b:v', '0', '-pix_fmt', 'yuv420p'];
  } catch {
    enc = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p'];
  }
  return enc;
}
