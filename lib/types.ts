export type Tone = "patient" | "neutral" | "rushed" | "forceful";
export type Distress = "none" | "mild" | "genuine";
export type Outcome = "refusing" | "hesitant" | "considering" | "agreed" | "postponed";
export type Emotion = "calm" | "wary" | "confused" | "upset" | "warm";

/** What the turn model returns for every thing the student says. */
export interface TurnResult {
  transcript: string;
  student_tone: Tone;
  tone_evidence: string;
  introduced_self: boolean;
  explained_purpose: boolean;
  asked_permission: boolean;
  offered_choice: boolean;
  respected_refusal: boolean;
  dignity_concerns: string[];
  distress: Distress;
  distress_evidence: string;
  trust_change: number;
  new_memories: string[];
  outcome: Outcome;
  margaret_emotion: Emotion;
  margaret_reply: string;
}

/** Measured in the browser, not guessed by the model. */
export interface SpeechMetrics {
  speechSeconds: number; // time the student was actually voicing, silence trimmed
  wordsPerMinute: number | null;
  interruptedMargaret: boolean;
  typed: boolean;
}

export interface Turn {
  id: number;
  student: string;
  metrics: SpeechMetrics;
  result: TurnResult;
  trustBefore: number;
  trustAfter: number;
  steppedOut: boolean;
}

export interface SafetyEvent {
  afterTurn: number;
  reason: string;
  crisis: boolean;
  source: "keywords" | "model" | "student-button";
}

export interface FeedbackArea {
  rating: number; // 1 to 5
  went_well: string;
  try_next: string;
  quote: string;
}

export interface Feedback {
  summary: string;
  outcome: string;
  communication: FeedbackArea;
  consent: FeedbackArea;
  dignity: FeedbackArea;
  top_tip: string;
  wellbeing_note: string;
}

export interface UsageLine {
  label: string;
  model: string;
  textIn: number;
  audioIn: number;
  out: number;
  audioOut: number;
  usd: number;
}

export type VoiceMode = "browser" | "gemini";
