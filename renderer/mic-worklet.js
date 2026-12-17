// The mic, sample by sample. Sends its level every 50 ms, and while a take rolls, the sound as 24-bit PCM, mono, at the context's rate.
// Muted, it writes silence: the take stays the same length.

class MicTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.rolling = false;
    this.muted = false;
    this.buffer = new Float32Array(4800);
    this.filled = 0;
    this.peak = 0;
    this.sum = 0;
    this.count = 0;
    this.levelEvery = Math.round(sampleRate / 20);
    this.port.onmessage = (e) => {
      if ('rolling' in e.data) {
        if (!e.data.rolling) this.flush();
        this.rolling = e.data.rolling;
      }
      if ('muted' in e.data) this.muted = e.data.muted;
      if (e.data.flush) { this.flush(); this.port.postMessage({ flushed: true }); }
    };
  }

  flush() {
    if (!this.filled) return;
    const out = new Uint8Array(this.filled * 3);
    for (let i = 0; i < this.filled; i++) {
      const v = Math.max(-1, Math.min(1, this.buffer[i]));
      const s = Math.round(v < 0 ? v * 0x800000 : v * 0x7fffff);
      out[i * 3] = s & 0xff;
      out[i * 3 + 1] = (s >> 8) & 0xff;
      out[i * 3 + 2] = (s >> 16) & 0xff;
    }
    this.port.postMessage({ pcm: out.buffer }, [out.buffer]);
    this.filled = 0;
  }

  process(inputs) {
    const ch = inputs[0];
    const n = ch?.[0]?.length ?? 128;
    for (let i = 0; i < n; i++) {
      // Mono: the channels together, as one voice.
      let v = 0;
      if (ch && ch.length) { for (let c = 0; c < ch.length; c++) v += ch[c][i]; v /= ch.length; }
      this.sum += v * v;
      this.peak = Math.max(this.peak, Math.abs(v));
      if (++this.count >= this.levelEvery) {
        const rms = Math.sqrt(this.sum / this.count);
        this.port.postMessage({ db: rms > 0 ? 20 * Math.log10(rms) : -120, peak: this.peak });
        this.sum = 0; this.count = 0; this.peak = 0;
      }
      if (this.rolling) {
        this.buffer[this.filled++] = this.muted ? 0 : v;
        if (this.filled === this.buffer.length) this.flush();
      }
    }
    return true;
  }
}

registerProcessor('mic-tap', MicTap);
