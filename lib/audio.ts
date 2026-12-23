/**
 * Microphone capture and audio helpers. Everything runs in the browser.
 *
 * A turn is recorded with MediaRecorder (Opus in WebM on Chrome), decoded with the Web Audio
 * API, mixed to mono, resampled to 16 kHz and packed as a WAV file, which Gemini accepts.
 */

export const TARGET_RATE = 16000;

export class TurnRecorder {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;

  async init(): Promise<void> {
    if (this.stream) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
  }

  get ready() {
    return !!this.stream;
  }

  start(): void {
    if (!this.stream) throw new Error("Microphone not ready");
    this.chunks = [];
    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
    this.recorder = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
    this.recorder.ondataavailable = (e) => {
      if (e.data.size) this.chunks.push(e.data);
    };
    this.recorder.start();
    this.startedAt = performance.now();
  }

  get recording() {
    return this.recorder?.state === "recording";
  }

  get elapsedSeconds() {
    return this.recording ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  stop(): Promise<Blob> {
    return new Promise((resolve, reject) => {
      const r = this.recorder;
      if (!r || r.state !== "recording") return reject(new Error("Not recording"));
      r.onstop = () => resolve(new Blob(this.chunks, { type: r.mimeType || "audio/webm" }));
      r.stop();
    });
  }

  release(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }
}

export interface PreparedClip {
  wavBase64: string;
  speechSeconds: number;
  totalSeconds: number;
}

/** Decode a recorded blob to 16 kHz mono WAV and measure how long the student actually spoke. */
export async function prepareClip(blob: Blob): Promise<PreparedClip> {
  const buf = await blob.arrayBuffer();
  const ctx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(buf);
  } finally {
    void ctx.close();
  }
  const frames = Math.max(1, Math.ceil(decoded.duration * TARGET_RATE));
  const off = new OfflineAudioContext(1, frames, TARGET_RATE);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  const samples = rendered.getChannelData(0);
  const { speechSeconds, first, last } = measureSpeech(samples, TARGET_RATE);
  // Trim long silences at both ends (keep a little padding) to save tokens.
  const pad = Math.floor(0.25 * TARGET_RATE);
  const trimmed = speechSeconds > 0 ? samples.subarray(Math.max(0, first - pad), Math.min(samples.length, last + pad)) : samples;
  return {
    wavBase64: bytesToBase64(encodeWav(trimmed, TARGET_RATE)),
    speechSeconds,
    totalSeconds: decoded.duration,
  };
}

/** Counts 20 ms frames louder than a noise-relative threshold. */
export function measureSpeech(samples: Float32Array, rate: number) {
  const frame = Math.floor(rate * 0.02);
  const rms: number[] = [];
  for (let i = 0; i + frame <= samples.length; i += frame) {
    let s = 0;
    for (let j = i; j < i + frame; j++) s += samples[j] * samples[j];
    rms.push(Math.sqrt(s / frame));
  }
  if (!rms.length) return { speechSeconds: 0, first: 0, last: 0 };
  const sorted = [...rms].sort((a, b) => a - b);
  const noise = sorted[Math.floor(sorted.length * 0.1)];
  const threshold = Math.max(0.01, noise * 3);
  let voiced = 0;
  let firstIdx = -1;
  let lastIdx = -1;
  rms.forEach((v, i) => {
    if (v > threshold) {
      voiced++;
      if (firstIdx < 0) firstIdx = i;
      lastIdx = i;
    }
  });
  return {
    speechSeconds: (voiced * frame) / rate,
    first: Math.max(0, firstIdx) * frame,
    last: (Math.max(0, lastIdx) + 1) * frame,
  };
}

export function encodeWav(samples: Float32Array, rate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const v = new DataView(bytes.buffer);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

/** Wraps raw 16-bit PCM (what some TTS endpoints return) in a WAV header. */
export function pcm16ToWav(pcm: Uint8Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + pcm.length);
  const header = encodeWav(new Float32Array(0), rate);
  out.set(header);
  out.set(pcm, 44);
  const v = new DataView(out.buffer);
  v.setUint32(4, 36 + pcm.length, true);
  v.setUint32(40, pcm.length, true);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function countWords(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}
