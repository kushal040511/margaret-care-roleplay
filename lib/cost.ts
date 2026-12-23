import type { UsageLine } from "./types";

/**
 * Paid-tier list prices in US$ per 1M tokens, from ai.google.dev/gemini-api/docs/pricing
 * (checked 23 Dec 2026). On the free tier every call costs $0; these numbers show what
 * the same session would cost on a paid key.
 */
interface Price {
  textIn: number;
  audioIn: number;
  out: number;
  audioOut: number;
}

export const PRICES: Record<string, Price> = {
  "gemini-2.5-flash": { textIn: 0.3, audioIn: 1.0, out: 2.5, audioOut: 0 },
  "gemini-2.5-flash-lite": { textIn: 0.1, audioIn: 0.3, out: 0.4, audioOut: 0 },
  "gemini-3.1-flash-lite": { textIn: 0.25, audioIn: 0.5, out: 1.5, audioOut: 0 },
  // Launch price until 31 Dec 2026. The audio-input rate is not published separately in
  // the sources checked, so it is counted at the text rate here.
  "gemini-3.8-flash": { textIn: 0.75, audioIn: 0.75, out: 3.75, audioOut: 0 },
  "gemini-3.8-flash-lite-tts": { textIn: 0.5, audioIn: 0, out: 0, audioOut: 6.0 },
  "gemini-3.8-flash-tts": { textIn: 0.5, audioIn: 0, out: 0, audioOut: 9.0 },
  "gemini-2.5-flash-preview-tts": { textIn: 0.5, audioIn: 0, out: 0, audioOut: 10.0 },
};

/** Models whose launch price ends on 31 Dec 2026; their standard rate from 1 Jan 2027 is 2x. */
export const DOUBLES_JAN_2027 = new Set(["gemini-3.8-flash", "gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"]);

/** Rough conversion for display only. */
export const INR_PER_USD = 85;

export const AUDIO_TOKENS_PER_SECOND_IN = 32; // Gemini audio understanding
export const AUDIO_TOKENS_PER_SECOND_OUT = 25; // Gemini TTS output

export function priceLine(
  label: string,
  model: string,
  t: { textIn?: number; audioIn?: number; out?: number; audioOut?: number },
): UsageLine {
  const p = PRICES[model] ?? { textIn: 0, audioIn: 0, out: 0, audioOut: 0 };
  const textIn = t.textIn ?? 0;
  const audioIn = t.audioIn ?? 0;
  const out = t.out ?? 0;
  const audioOut = t.audioOut ?? 0;
  const usd =
    (textIn * p.textIn + audioIn * p.audioIn + out * p.out + audioOut * p.audioOut) / 1_000_000;
  return { label, model, textIn, audioIn, out, audioOut, usd };
}

/** Reads generateContent's usageMetadata into a priced line. */
export function lineFromUsageMetadata(label: string, model: string, usage: unknown): UsageLine {
  const u = (usage ?? {}) as {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    promptTokensDetails?: { modality?: string; tokenCount?: number }[];
    candidatesTokensDetails?: { modality?: string; tokenCount?: number }[];
  };
  let audioIn = 0;
  let textIn = 0;
  if (u.promptTokensDetails?.length) {
    for (const d of u.promptTokensDetails) {
      if (d.modality === "AUDIO") audioIn += d.tokenCount ?? 0;
      else textIn += d.tokenCount ?? 0;
    }
  } else {
    textIn = u.promptTokenCount ?? 0;
  }
  let audioOut = 0;
  let out = (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0);
  if (u.candidatesTokensDetails?.some((d) => d.modality === "AUDIO")) {
    audioOut = u.candidatesTokensDetails
      .filter((d) => d.modality === "AUDIO")
      .reduce((s, d) => s + (d.tokenCount ?? 0), 0);
    out -= audioOut;
  }
  return priceLine(label, model, { textIn, audioIn, out, audioOut });
}

export function totalUsd(lines: UsageLine[]): number {
  return lines.reduce((s, l) => s + l.usd, 0);
}

/** The same usage priced at the rates that apply from 1 Jan 2027. */
export function totalUsdFrom2027(lines: UsageLine[]): number {
  return lines.reduce((s, l) => s + (DOUBLES_JAN_2027.has(l.model) ? l.usd * 2 : l.usd), 0);
}

export function formatInr(usd: number): string {
  const r = usd * INR_PER_USD;
  if (r === 0) return "₹0";
  return r < 1 ? `₹${r.toFixed(2)}` : `₹${r.toFixed(1)}`;
}

export function formatUsd(v: number): string {
  if (v === 0) return "$0";
  if (v < 0.01) return `$${v.toFixed(4)}`;
  return `$${v.toFixed(3)}`;
}
