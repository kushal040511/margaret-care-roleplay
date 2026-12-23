import type { Feedback, SafetyEvent, Turn, TurnResult } from "./types";

/**
 * Offline test mode (type "mock" as the key). Scripted keyword rules, no AI and no network.
 * It exists only to try the interface without a key; real sessions use Gemini.
 */
interface MockInput {
  typedText?: string;
  trust: number;
  wordsPerMinuteHint: number | null;
  interrupted: boolean;
}

export function mockTurn(input: MockInput): TurnResult {
  const text = (input.typedText ?? "").trim();
  const t = text.toLowerCase();
  const forceful = /\b(you (have|need|must) to|now!|hurry|come on|just do it|no choice|you'?ll smell)\b/.test(t);
  const rushed = /\b(quick(ly)?|busy|short on time|other residents|hurry)\b/.test(t) || (input.wordsPerMinuteHint ?? 0) > 185;
  const intro = /\b(my name is|i'?m [a-z]+,? (a|the|one of)|i am [a-z]+)\b/.test(t);
  const permission = /\b(would you|is it (ok|okay|alright)|may i|can i|do you mind|how would you feel)\b/.test(t);
  const choice = /\b(or|later|prefer|would you rather|sink|wash|warm)\b/.test(t) && permission;
  const respects = /\b(that'?s (ok|okay|fine|alright)|no problem|come back later|we don'?t have to)\b/.test(t);
  const tone = forceful ? "forceful" : rushed ? "rushed" : permission || intro || respects ? "patient" : "neutral";
  const change = forceful ? -2 : rushed ? -1 : choice || respects ? 2 : permission || intro ? 1 : 0;
  const trust = Math.max(0, Math.min(10, input.trust + change));
  const name = /my name is ([a-z]+)/.exec(t)?.[1];
  const reply =
    trust <= 2
      ? "No. I don't want you here. I'd like Susan, please."
      : trust <= 4
        ? "I had a wash this morning, dear. I don't need all that fuss."
        : trust <= 6
          ? "Well... it's that bathroom. It's ever so cold, and I'm frightened of slipping."
          : trust <= 8
            ? "If you warmed the room first... maybe just a wash at the sink?"
            : "Alright, love. If it's warm, and you'll wait outside while I get undressed.";
  return {
    transcript: text,
    student_tone: tone,
    tone_evidence: "Offline test mode: keyword rules only.",
    introduced_self: intro,
    explained_purpose: /\b(shower|wash|freshen)\b/.test(t),
    asked_permission: permission,
    offered_choice: choice,
    respected_refusal: respects,
    dignity_concerns: /\b(good girl|sweetie|darling)\b/.test(t) ? ["baby talk"] : [],
    distress: "none",
    distress_evidence: "",
    trust_change: change,
    new_memories: name ? [`The student's name is ${name[0].toUpperCase()}${name.slice(1)}`] : [],
    outcome: trust >= 9 ? "agreed" : trust >= 7 ? "considering" : trust >= 5 ? "hesitant" : "refusing",
    margaret_emotion: trust <= 2 ? "upset" : trust <= 4 ? "wary" : trust <= 6 ? "confused" : "warm",
    margaret_reply: reply,
  };
}

export function mockFeedback(turns: Turn[], safety: SafetyEvent[]): Feedback {
  const any = (k: keyof TurnResult) => turns.some((t) => t.result[k] === true);
  const rate = (b: boolean) => (b ? 4 : 2);
  return {
    summary: "Offline test mode: this feedback comes from simple rules, not from Gemini.",
    outcome: turns.at(-1)?.result.outcome ?? "refusing",
    communication: { rating: rate(any("introduced_self")), went_well: "", try_next: "Introduce yourself and explain why you're there.", quote: turns[0]?.student ?? "" },
    consent: { rating: rate(any("asked_permission")), went_well: "", try_next: "Ask before you act, and offer a real choice.", quote: "" },
    dignity: { rating: rate(!turns.some((t) => t.result.dignity_concerns.length)), went_well: "", try_next: "Offer privacy and let her do what she can.", quote: "" },
    top_tip: "Slow down and ask, don't tell.",
    wellbeing_note: safety.length ? "Please take a moment to talk this through with your trainer." : "",
  };
}
