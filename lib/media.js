// Everything done to sound and pictures with ffmpeg: finishing a recording, thumbnails, the sound's peaks and exports.
// The recordings are only ever read. What is made goes to cache/ or exports/, never over a file that is there.

import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { kept } from './core/timeline.js';

let tools = null;

/** ffmpeg and ffprobe: beside the app, then on the PATH. */
export function findTools(extra = []) {
  if (tools) return tools;
  const dirs = [...extra, ...(process.env.PATH ?? '').split(path.delimiter)];
  const find = (name) => {
    for (const d of dirs) {
      if (!d) continue;
      const f = path.join(d, `${name}.exe`);
      if (fs.existsSync(f)) return f;
    }
    try { return execFileSync('where', [name], { encoding: 'utf8' }).split(/\r?\n/)[0].trim() || null; } catch { return null; }
  };
  tools = { ffmpeg: find('ffmpeg'), ffprobe: find('ffprobe') };
  return tools;
}

export function run(bin, args, { onLine, signal } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true });
    let err = '', out = '';
    const lines = (buf, k) => {
      const text = buf.toString();
      if (k === 'out') out += text; else err = (err + text).slice(-20000);
      if (onLine) for (const l of text.split(/\r?\n/)) if (l) onLine(l);
    };
    p.stdout.on('data', (b) => lines(b, 'out'));
    p.stderr.on('data', (b) => lines(b, 'err'));
    signal?.addEventListener('abort', () => p.kill());
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${path.basename(bin)} failed (${code}): ${err.split(/\r?\n/).filter(Boolean).slice(-3).join(' ')}`))));
  });
}

export async function probe(file) {
  const { ffprobe } = findTools();
  const out = await run(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  const j = JSON.parse(out);
  const v = j.streams.find((s) => s.codec_type === 'video');
  const a = j.streams.find((s) => s.codec_type === 'audio');
  const rate = (r) => { const [n, d] = (r ?? '0/1').split('/').map(Number); return d ? n / d : 0; };
  return {
    duration: Number(j.format?.duration ?? v?.duration ?? 0),
    width: v?.width ?? 0, height: v?.height ?? 0,
    fps: rate(v?.avg_frame_rate) || rate(v?.r_frame_rate),
    codec: v?.codec_name ?? '', audio: a?.codec_name ?? null,
  };
}

/**
 * The movie the take keeps, from what the window wrote while recording. The picture is copied as it is, at its own size:
 * nothing is scaled or encoded again, unless the container cannot hold it.
 */
export async function finishMovie(raw, movie) {
  if (fs.existsSync(movie)) throw new Error(`${path.basename(movie)} is there already, and is never written over.`);
  const { ffmpeg } = findTools();
  const temp = `${movie}.part.mov`;
  fs.rmSync(temp, { force: true });
  try {
    await run(ffmpeg, ['-hide_banner', '-y', '-fflags', '+genpts', '-i', raw, '-map', '0', '-c', 'copy', '-movflags', '+faststart', '-f', 'mov', temp]);
  } catch {
    // WebM from an older recorder: the same picture size, in H.264.
    fs.rmSync(temp, { force: true });
    await run(ffmpeg, ['-hide_banner', '-y', '-i', raw, '-map', '0', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', '-f', 'mov', temp]);
  }
  fs.renameSync(temp, movie);
  return probe(movie);
}

export async function thumbnail(movie, out, at = 1) {
  if (fs.existsSync(out)) return out;
  const { ffmpeg } = findTools();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const temp = `${out}.tmp.jpg`;
  try {
    await run(ffmpeg, ['-hide_banner', '-y', '-ss', String(at), '-i', movie, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', temp]);
  } catch {
    await run(ffmpeg, ['-hide_banner', '-y', '-i', movie, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', temp]);
  }
  fs.renameSync(temp, out);
  return out;
}

export const PEAK_RATE = 50;

/** The loudest sample in each 1/50 s, 0 to 1. Kept in cache/. */
export async function peaks(wav, out) {
  if (fs.existsSync(out)) {
    try { return JSON.parse(fs.readFileSync(out, 'utf8')); } catch {}
  }
  const { ffmpeg } = findTools();
  const sr = 8000, per = sr / PEAK_RATE;
  const pcm = await new Promise((resolve, reject) => {
    const p = spawn(ffmpeg, ['-hide_banner', '-v', 'error', '-i', wav, '-ac', '1', '-ar', String(sr), '-f', 's16le', '-'], { windowsHide: true });
    const chunks = [];
    p.stdout.on('data', (b) => chunks.push(b));
    p.on('error', reject);
    p.on('close', (c) => (c === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error('Could not read the sound.'))));
  });
  const n = Math.floor(pcm.length / 2);
  const values = [];
  for (let i = 0; i < n; i += per) {
    let m = 0;
    for (let k = i; k < Math.min(n, i + per); k++) m = Math.max(m, Math.abs(pcm.readInt16LE(k * 2)));
    values.push(Math.round((m / 32768) * 10000) / 10000);
  }
  const result = { rate: PEAK_RATE, peaks: values };
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(result));
  return result;
}

let nvenc = null;
async function hasNvenc() {
  if (nvenc !== null) return nvenc;
  const { ffmpeg } = findTools();
  try {
    await run(ffmpeg, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=256x256:d=0.1', '-c:v', 'h264_nvenc', '-f', 'null', '-']);
    nvenc = true;
  } catch { nvenc = false; }
  return nvenc;
}

const between = (ranges) => ranges.map((r) => `between(t,${r.start.toFixed(4)},${r.end.toFixed(4)})`).join('+');

/**
 * A finished video: what plays, the voice from the mic's own file with its quiet parts silent, flipped if the take is.
 * `kind` is `edit` (a video) or `voice` (only the voice). Writes in a hidden file and renames it when done.
 */
export async function exportTake({ movie, wav, timeline, length, fps, out, kind = 'edit', onProgress, signal }) {
  const { ffmpeg } = findTools();
  const play = kept(timeline, length);
  if (!play.length) throw new Error('Everything is cut. There is nothing to export.');
  const total = play.reduce((s, r) => s + r.end - r.start, 0);
  const rate = fps > 1 && fps < 241 ? Math.round(fps * 1000) / 1000 : 30;
  const quiet = (timeline.quiet ?? []).filter((q) => q.end > q.start);
  const volume = timeline.voiceOn === false ? 0 : (timeline.volume ?? 1);
  let audio = `[a0]aresample=48000`;
  if (quiet.length) audio += `,volume=enable='${between(quiet)}':volume=0`;
  if (volume !== 1) audio += `,volume=${volume}`;
  audio += `,aselect='${between(play)}',asetpts=N/SR/TB[a]`;
  const args = ['-hide_banner', '-y', '-progress', 'pipe:1', '-nostats'];
  let graph;
  if (kind === 'voice') {
    args.push('-i', wav);
    graph = audio.replace('[a0]', '[0:a]');
  } else {
    args.push('-i', movie, '-i', wav);
    let video = `[0:v]fps=${rate}`;
    if (timeline.flipped === true) video += ',hflip';
    video += `,select='${between(play)}',setpts=N/(${rate}*TB),format=yuv420p[v]`;
    graph = `${video};${audio.replace('[a0]', '[1:a]')}`;
  }
  const temp = path.join(path.dirname(out), `.${path.basename(out)}.part${path.extname(out)}`);
  const script = `${temp}.filter.txt`;
  fs.writeFileSync(script, graph); // long edits make long filters: a file has no length limit
  args.push('-/filter_complex', script);
  if (kind === 'voice') {
    args.push('-map', '[a]', '-c:a', 'aac', '-b:a', '256k');
  } else {
    args.push('-map', '[v]', '-map', '[a]');
    if (await hasNvenc()) args.push('-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '19', '-b:v', '0');
    else args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '18');
    args.push('-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart');
  }
  args.push(temp);
  try {
    await run(ffmpeg, args, {
      signal,
      onLine: (l) => {
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(l);
        if (m && onProgress) onProgress(Math.min(1, Number(m[1]) / 1e6 / total));
      },
    });
    if (fs.existsSync(out)) throw new Error(`${path.basename(out)} is there already.`);
    fs.renameSync(temp, out);
  } finally {
    fs.rmSync(temp, { force: true });
    fs.rmSync(script, { force: true });
  }
  return out;
}

/** A copy that plays here, for a movie whose codec the window cannot play (HEVC from a Mac, say). Kept in cache/. */
export async function proxy(movie, out, onProgress) {
  if (fs.existsSync(out)) return out;
  const { ffmpeg } = findTools();
  const info = await probe(movie);
  const temp = `${out}.part.mp4`;
  const enc = (await hasNvenc()) ? ['-c:v', 'h264_nvenc', '-preset', 'p4', '-cq', '23'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23'];
  await run(ffmpeg, ['-hide_banner', '-y', '-progress', 'pipe:1', '-nostats', '-i', movie, '-vf', 'scale=-2:min(1080\\,ih),format=yuv420p', ...enc, '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', temp], {
    onLine: (l) => { const m = /^out_time_(?:us|ms)=(\d+)/.exec(l); if (m && onProgress) onProgress(Math.min(1, Number(m[1]) / 1e6 / (info.duration || 1))); },
  });
  fs.renameSync(temp, out);
  return out;
}

/** Writes 24-bit PCM WAV as it comes, and keeps the header right, so a take cut short still opens. */
export class WavWriter {
  constructor(file, { channels = 1, rate = 48000 } = {}) {
    if (fs.existsSync(file)) throw new Error(`${path.basename(file)} is there already, and is never written over.`);
    this.file = file;
    this.channels = channels;
    this.rate = rate;
    this.bytes = 0;
    this.fd = fs.openSync(file, 'wx');
    fs.writeSync(this.fd, header(0, channels, rate));
  }

  /** `data` is 24-bit little-endian samples, channels interleaved. */
  write(data) {
    if (this.fd === null) return;
    fs.writeSync(this.fd, data, 0, data.length, 44 + this.bytes);
    this.bytes += data.length;
  }

  /** The header says how long it is now. */
  sync() {
    if (this.fd === null) return;
    fs.writeSync(this.fd, header(this.bytes, this.channels, this.rate), 0, 44, 0);
    fs.fsyncSync(this.fd);
  }

  close() {
    if (this.fd === null) return;
    this.sync();
    fs.closeSync(this.fd);
    this.fd = null;
  }

  get seconds() { return this.bytes / (3 * this.channels * this.rate); }
}

function header(bytes, channels, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + bytes, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * channels * 3, 28); h.writeUInt16LE(channels * 3, 32); h.writeUInt16LE(24, 34);
  h.write('data', 36); h.writeUInt32LE(bytes, 40);
  return h;
}

/** A WAV left by a take that was cut short: the header is made to fit what is there. */
export function fixWavHeader(file) {
  const size = fs.statSync(file).size;
  if (size < 44) return;
  const fd = fs.openSync(file, 'r+');
  try {
    const h = Buffer.alloc(44);
    fs.readSync(fd, h, 0, 44, 0);
    const channels = h.readUInt16LE(22) || 1, rate = h.readUInt32LE(24) || 48000;
    const block = channels * 3;
    const bytes = Math.floor((size - 44) / block) * block;
    fs.writeSync(fd, header(bytes, channels, rate), 0, 44, 0);
  } finally {
    fs.closeSync(fd);
  }
}
