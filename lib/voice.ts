import type { Emotion, UsageLine } from "./types";
import { GeminiError, TTS_FALLBACK_MODEL, TTS_MODEL, findAudio, geminiPost, type KeyMode } from "./gemini";
import { base64ToBytes, pcm16ToWav } from "./audio";
import { AUDIO_TOKENS_PER_SECOND_OUT, lineFromUsageMetadata, priceLine } from "./cost";

/**
 * Margaret's voice. Two engines:
 *  - "browser": Chrome's speechSynthesis. Free, instant, no quota. The default.
 *  - "gemini": Gemini TTS, a more natural older voice. The free tier allows only a handful
 *    of TTS requests a day, so any failure (429 or otherwise) falls back to the browser voice
 *    for that line and the caller is told, so Margaret never goes silent.
 */

const MARGARET_VOICE = "Gacrux"; // "Mature" prebuilt voice
const STYLE: Record<Emotion, string> = {
  calm: "a frail, gentle 82-year-old Englishwoman originally from Yorkshire, speaking slowly and softly",
  wary: "a frail 82-year-old Englishwoman, slow, guarded and a little suspicious",
  confused: "a frail 82-year-old Englishwoman, slow and uncertain, slightly lost",
  upset: "a frail 82-year-old Englishwoman, upset and shaky, close to tears but dignified",
  warm: "a frail 82-year-old Englishwoman, slow, warm and gently amused",
};

export interface SpeakResult {
  engine: "browser" | "gemini";
  usage?: UsageLine;
  fallbackReason?: string;
}

export class VoicePlayer {
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private speakingFlag = false;
  private voices: SpeechSynthesisVoice[] = [];
  onSpeakingChange?: (speaking: boolean) => void;

  constructor() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      const load = () => (this.voices = window.speechSynthesis.getVoices());
      load();
      window.speechSynthesis.addEventListener("voiceschanged", load);
    }
  }

  get speaking() {
    return this.speakingFlag;
  }

  private setSpeaking(v: boolean) {
    this.speakingFlag = v;
    this.onSpeakingChange?.(v);
  }

  /** Must be called from a user gesture once, so audio can play later. */
  unlock() {
    if (!this.ctx) this.ctx = new AudioContext();
    void this.ctx.resume();
  }

  stop() {
    try {
      this.source?.stop();
    } catch {
      /* already stopped */
    }
    this.source = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    if (this.speakingFlag) this.setSpeaking(false);
  }

  async speakMargaret(text: string, emotion: Emotion, engine: "browser" | "gemini", mode: KeyMode | null): Promise<SpeakResult> {
    this.stop();
    if (engine === "gemini" && mode) {
      try {
        const { wav, usage } = await this.geminiTts(text, emotion, mode);
        await this.playWav(wav);
        return { engine: "gemini", usage };
      } catch (e) {
        const reason =
          e instanceof GeminiError && e.rateLimited
            ? "Gemini voice quota reached, so Margaret is using the Chrome browser voice"
            : `Gemini voice failed (${e instanceof Error ? e.message.slice(0, 80) : "error"}), so Margaret is using the Chrome browser voice`;
        await this.browserSpeak(text, "margaret");
        return { engine: "browser", fallbackReason: reason };
      }
    }
    await this.browserSpeak(text, "margaret");
    return { engine: "browser" };
  }

  /** The safety narrator always uses the browser voice: instant and never rate limited. */
  async speakNarrator(text: string) {
    this.stop();
    await this.browserSpeak(text, "narrator");
  }

  private pickVoice(kind: "margaret" | "narrator"): SpeechSynthesisVoice | undefined {
    const en = this.voices.filter((v) => v.lang?.toLowerCase().startsWith("en"));
    const byName = (names: string[]) => {
      for (const n of names) {
        const v = en.find((x) => x.name.toLowerCase().includes(n));
        if (v) return v;
      }
      return undefined;
    };
    if (kind === "margaret") {
      return (
        byName(["google uk english female", "martha", "kate", "serena", "stephanie", "moira", "fiona", "susan", "karen", "samantha"]) ??
        en.find((v) => v.lang === "en-GB") ??
        en[0]
      );
    }
    return byName(["google us english", "daniel", "aaron", "alex", "tom", "rishi"]) ?? en[0];
  }

  private browserSpeak(text: string, kind: "margaret" | "narrator"): Promise<void> {
    return new Promise((resolve) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return resolve();
      const u = new SpeechSynthesisUtterance(text);
      const v = this.pickVoice(kind);
      if (v) u.voice = v;
      u.lang = v?.lang ?? "en-GB";
      u.rate = kind === "margaret" ? 0.82 : 0.95;
      u.pitch = kind === "margaret" ? 0.85 : 1;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        this.setSpeaking(false);
        resolve();
      };
      u.onend = finish;
      u.onerror = finish;
      this.setSpeaking(true);
      window.speechSynthesis.speak(u);
      // Safety net: Chrome sometimes never fires onend.
      setTimeout(finish, Math.max(4000, text.length * 120));
    });
  }

  private async geminiTts(text: string, emotion: Emotion, mode: KeyMode): Promise<{ wav: Uint8Array; usage: UsageLine }> {
    // Current API: the Interactions endpoint with a style annotation (returns WAV).
    try {
      const json = await geminiPost(mode, "interactions", {
        model: TTS_MODEL,
        input: [
          {
            type: "user_input",
            content: [
              { type: "text", text, annotations: [{ type: "speech_metadata", style: STYLE[emotion] }] },
            ],
          },
        ],
        response_format: { type: "audio" },
        generation_config: { speech_config: [{ voice: MARGARET_VOICE }] },
        store: false,
      });
      const audio = findAudio(json);
      if (!audio) throw new GeminiError("No audio in TTS response", 502);
      const wav = toWav(audio);
      const seconds = wavSeconds(wav);
      const u = (json.usage ?? {}) as { total_input_tokens?: number; total_output_tokens?: number };
      return {
        wav,
        usage: priceLine("Margaret's voice", TTS_MODEL, {
          textIn: u.total_input_tokens ?? Math.ceil(text.length / 4),
          audioOut: u.total_output_tokens ?? Math.round(seconds * AUDIO_TOKENS_PER_SECOND_OUT),
        }),
      };
    } catch (e) {
      if (e instanceof GeminiError && e.rateLimited) throw e;
      // Older generateContent TTS as a second try.
      const json = await geminiPost(mode, `models/${TTS_FALLBACK_MODEL}:generateContent`, {
        contents: [{ role: "user", parts: [{ text: `Say this as ${STYLE[emotion]}: ${text}` }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: MARGARET_VOICE } } },
        },
      });
      const audio = findAudio(json);
      if (!audio) throw new GeminiError("No audio in TTS response", 502);
      return { wav: toWav(audio), usage: lineFromUsageMetadata("Margaret's voice", TTS_FALLBACK_MODEL, json.usageMetadata) };
    }
  }

  private async playWav(wav: Uint8Array): Promise<void> {
    if (!this.ctx) this.ctx = new AudioContext();
    await this.ctx.resume();
    const buf = await this.ctx.decodeAudioData(wav.slice().buffer);
    return new Promise((resolve) => {
      const src = this.ctx!.createBufferSource();
      src.buffer = buf;
      src.connect(this.ctx!.destination);
      src.onended = () => {
        if (this.source === src) this.source = null;
        this.setSpeaking(false);
        resolve();
      };
      this.source = src;
      this.setSpeaking(true);
      src.start();
    });
  }
}

function toWav(audio: { data: string; mime: string }): Uint8Array {
  const bytes = base64ToBytes(audio.data);
  const isRiff = bytes.length > 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF";
  if (isRiff) return bytes;
  const rate = Number(/rate=(\d+)/.exec(audio.mime)?.[1] ?? 24000);
  return pcm16ToWav(bytes, rate);
}

function wavSeconds(wav: Uint8Array): number {
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const rate = v.getUint32(24, true) || 24000;
  return Math.max(0, wav.length - 44) / (rate * 2);
}
