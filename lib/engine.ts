import type { Feedback, SafetyEvent, Turn, TurnResult, UsageLine } from "./types";
import { GeminiError, TURN_FALLBACK_MODEL, generateJson, type KeyMode } from "./gemini";
import {
  FEEDBACK_SCHEMA,
  FEEDBACK_SYSTEM,
  MARGARET_PERSONA,
  TURN_SCHEMA,
  TURN_TASK,
  feedbackPrompt,
  turnPrompt,
} from "./prompts";
import { lineFromUsageMetadata } from "./cost";
import { mockFeedback, mockTurn } from "./mock";

export const START_TRUST = 4;

export type Mode = KeyMode | { kind: "mock" };

export interface TurnInput {
  turns: Turn[];
  trust: number;
  memories: string[];
  audioWavBase64?: string;
  typedText?: string;
  speechSeconds: number;
  wordsPerMinuteHint: number | null;
  interrupted: boolean;
}

export async function runTurn(mode: Mode, model0: string, input: TurnInput): Promise<{ result: TurnResult; usage?: UsageLine; model: string }> {
  if (mode.kind === "mock") return { result: mockTurn(input), model: "mock" };
  const prompt = turnPrompt({
    turns: input.turns,
    trust: input.trust,
    memories: input.memories,
    interrupted: input.interrupted,
    speechSeconds: input.speechSeconds,
    typedText: input.typedText,
  });
  const parts: Record<string, unknown>[] = [{ text: prompt }];
  if (input.audioWavBase64) parts.push({ inlineData: { mimeType: "audio/wav", data: input.audioWavBase64 } });
  const call = (model: string) =>
    generateJson<TurnResult>(mode, model, {
      system: `${MARGARET_PERSONA}\n\n${TURN_TASK}`,
      parts,
      schema: TURN_SCHEMA,
      temperature: 0.8,
    });
  let model = model0;
  let res;
  try {
    res = await call(model);
  } catch (e) {
    if (!(e instanceof GeminiError) || !(e.rateLimited || e.status >= 500) || model === TURN_FALLBACK_MODEL) throw e;
    model = TURN_FALLBACK_MODEL;
    res = await call(model);
  }
  return { result: sanitize(res.data), usage: lineFromUsageMetadata("Margaret's thinking", model, res.usage), model };
}

export async function runFeedback(
  mode: Mode,
  model0: string,
  turns: Turn[],
  safety: SafetyEvent[],
  trust: number,
): Promise<{ feedback: Feedback; usage?: UsageLine }> {
  if (mode.kind === "mock") return { feedback: mockFeedback(turns, safety) };
  const call = (model: string) =>
    generateJson<Feedback>(mode, model, {
      system: FEEDBACK_SYSTEM,
      parts: [{ text: feedbackPrompt(turns, safety, trust) }],
      schema: FEEDBACK_SCHEMA,
      temperature: 0.4,
    });
  let model = model0;
  let res;
  try {
    res = await call(model);
  } catch (e) {
    if (!(e instanceof GeminiError) || !(e.rateLimited || e.status >= 500) || model === TURN_FALLBACK_MODEL) throw e;
    model = TURN_FALLBACK_MODEL;
    res = await call(model);
  }
  return { feedback: res.data, usage: lineFromUsageMetadata("Feedback", model, res.usage) };
}

/** Never trust model output blindly: clamp and fill defaults. */
export function sanitize(r: Partial<TurnResult>): TurnResult {
  const oneOf = <T extends string>(v: unknown, allowed: readonly T[], d: T): T =>
    allowed.includes(v as T) ? (v as T) : d;
  return {
    transcript: String(r.transcript ?? "").trim(),
    student_tone: oneOf(r.student_tone, ["patient", "neutral", "rushed", "forceful"] as const, "neutral"),
    tone_evidence: String(r.tone_evidence ?? ""),
    introduced_self: !!r.introduced_self,
    explained_purpose: !!r.explained_purpose,
    asked_permission: !!r.asked_permission,
    offered_choice: !!r.offered_choice,
    respected_refusal: !!r.respected_refusal,
    dignity_concerns: Array.isArray(r.dignity_concerns) ? r.dignity_concerns.map(String).slice(0, 5) : [],
    distress: oneOf(r.distress, ["none", "mild", "genuine"] as const, "none"),
    distress_evidence: String(r.distress_evidence ?? ""),
    trust_change: Math.max(-3, Math.min(2, Math.round(Number(r.trust_change) || 0))),
    new_memories: Array.isArray(r.new_memories) ? r.new_memories.map(String).slice(0, 5) : [],
    outcome: oneOf(r.outcome, ["refusing", "hesitant", "considering", "agreed", "postponed"] as const, "refusing"),
    margaret_emotion: oneOf(r.margaret_emotion, ["calm", "wary", "confused", "upset", "warm"] as const, "wary"),
    margaret_reply: String(r.margaret_reply ?? "").replace(/\*[^*]*\*/g, "").trim() || "Sorry, dear, what was that?",
  };
}

/**
 * Applies the model's trust change plus rules the app enforces itself, so behaviour does not
 * depend only on the model: talking over Margaret always costs trust, and she cannot "agree"
 * while trust is low.
 */
export function nextTrust(trust: number, r: TurnResult, interrupted: boolean): { trust: number; result: TurnResult } {
  let change = r.trust_change;
  if (r.student_tone === "forceful") change = Math.min(change, -2);
  else if (r.student_tone === "rushed") change = Math.min(change, -1);
  if (interrupted) change -= 1;
  const t = Math.max(0, Math.min(10, trust + change));
  let result = r;
  if (r.outcome === "agreed" && t < 7) result = { ...r, outcome: t >= 5 ? "considering" : "hesitant" };
  if (r.outcome === "postponed" && t < 5) result = { ...r, outcome: "hesitant" };
  return { trust: t, result };
}
