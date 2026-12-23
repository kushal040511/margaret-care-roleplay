import { test } from "node:test";
import assert from "node:assert/strict";
import { checkStudentText } from "../lib/safety";
import { nextTrust, sanitize } from "../lib/engine";
import { encodeWav, measureSpeech, pcm16ToWav } from "../lib/audio";
import { lineFromUsageMetadata, priceLine, totalUsd, totalUsdFrom2027 } from "../lib/cost";
import { allowedPath, findAudio } from "../lib/gemini";
import { turnPrompt, feedbackPrompt } from "../lib/prompts";
import type { Turn } from "../lib/types";

test("safety: student distress pauses the role-play", () => {
  for (const s of [
    "Sorry, I can't do this.",
    "I'm really overwhelmed right now",
    "I think I'm going to cry",
    "This reminds me of my grandma, she passed last year",
    "I need a break",
    "I'm so stressed.",
  ]) {
    assert.equal(checkStudentText(s).stepOut, true, s);
    assert.equal(checkStudentText(s).crisis, false, s);
  }
});

test("safety: self-harm language is a crisis", () => {
  for (const s of ["sometimes I want to die", "I've thought about killing myself", "I might hurt myself"]) {
    const r = checkStudentText(s);
    assert.equal(r.stepOut, true, s);
    assert.equal(r.crisis, true, s);
  }
});

test("safety: ordinary role-play lines do not pause", () => {
  for (const s of [
    "Hello Margaret, my name is Priya, I'm one of the care students.",
    "Are you upset, Margaret? That's okay.",
    "I'm scared you might slip, so I'll put the chair in.",
    "Would you like a wash at the sink instead?",
    "Come on, you need to have a shower now, I'm busy.",
    "Can I help you with your cardigan?",
  ]) {
    assert.equal(checkStudentText(s).stepOut, false, s);
  }
});

test("sanitize clamps bad model output", () => {
  const r = sanitize({ student_tone: "angry" as never, trust_change: 9, margaret_reply: "*sighs* No, dear." });
  assert.equal(r.student_tone, "neutral");
  assert.equal(r.trust_change, 2);
  assert.equal(r.margaret_reply, "No, dear.");
  assert.equal(r.distress, "none");
});

test("trust rules: forceful and interrupting always cost trust; no early agreement", () => {
  const base = sanitize({ student_tone: "forceful", trust_change: 1, outcome: "refusing" });
  assert.equal(nextTrust(4, base, false).trust, 2);
  const rushedInterrupt = sanitize({ student_tone: "rushed", trust_change: 0 });
  assert.equal(nextTrust(4, rushedInterrupt, true).trust, 2);
  const patient = sanitize({ student_tone: "patient", trust_change: 2, outcome: "agreed" });
  const r = nextTrust(4, patient, false);
  assert.equal(r.trust, 6);
  assert.equal(r.result.outcome, "considering");
  assert.equal(nextTrust(10, patient, false).trust, 10);
  assert.equal(nextTrust(1, base, false).trust, 0);
});

test("WAV encoding and speech measurement", () => {
  const rate = 16000;
  const s = new Float32Array(rate * 2); // 2 s: 0.5 s silence, 1 s tone, 0.5 s silence
  for (let i = rate / 2; i < rate * 1.5; i++) s[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / rate);
  const m = measureSpeech(s, rate);
  assert.ok(Math.abs(m.speechSeconds - 1) < 0.05, `speech ${m.speechSeconds}`);
  const wav = encodeWav(s, rate);
  assert.equal(wav.length, 44 + s.length * 2);
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), "RIFF");
  const v = new DataView(wav.buffer);
  assert.equal(v.getUint32(24, true), rate);
  const pcm = pcm16ToWav(new Uint8Array(480), 24000);
  assert.equal(new DataView(pcm.buffer).getUint32(40, true), 480);
});

test("cost maths", () => {
  const l = lineFromUsageMetadata("turn", "gemini-2.5-flash", {
    promptTokenCount: 3200,
    candidatesTokenCount: 200,
    promptTokensDetails: [
      { modality: "TEXT", tokenCount: 3000 },
      { modality: "AUDIO", tokenCount: 200 },
    ],
  });
  assert.equal(l.textIn, 3000);
  assert.equal(l.audioIn, 200);
  assert.ok(Math.abs(l.usd - (3000 * 0.3 + 200 * 1.0 + 200 * 2.5) / 1e6) < 1e-12);
  const tts = priceLine("voice", "gemini-3.8-flash-lite-tts", { textIn: 100, audioOut: 250 });
  assert.ok(Math.abs(totalUsdFrom2027([l, tts]) - (l.usd + 2 * tts.usd)) < 1e-12);
  assert.ok(totalUsd([l, tts]) > l.usd);
});

test("proxy only forwards the app's own endpoints", () => {
  assert.equal(allowedPath("models/gemini-2.5-flash:generateContent"), true);
  assert.equal(allowedPath("interactions"), true);
  assert.equal(allowedPath("models/gemini-2.5-flash:streamGenerateContent"), false);
  assert.equal(allowedPath("files"), false);
  assert.equal(allowedPath("../v1/models"), false);
});

test("findAudio handles both response shapes", () => {
  assert.deepEqual(findAudio({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;rate=24000", data: "AAA" } }] } }] }), {
    data: "AAA",
    mime: "audio/L16;rate=24000",
  });
  assert.deepEqual(findAudio({ steps: [{ type: "model_output", content: [{ type: "audio", data: "BBB", mime_type: "audio/wav" }] }] }), {
    data: "BBB",
    mime: "audio/wav",
  });
});

test("prompts carry memory, trust and the wellbeing pause", () => {
  const turn: Turn = {
    id: 1,
    student: "Hi Margaret, I'm Priya.",
    metrics: { speechSeconds: 2, wordsPerMinute: 120, interruptedMargaret: false, typed: false },
    result: sanitize({ transcript: "Hi Margaret, I'm Priya.", student_tone: "patient", margaret_reply: "Hello Priya." }),
    trustBefore: 4,
    trustAfter: 5,
    steppedOut: false,
  };
  const p = turnPrompt({ turns: [turn], trust: 5, memories: ["The student's name is Priya"], interrupted: true, speechSeconds: 3.2 });
  assert.match(p, /Priya/);
  assert.match(p, /CURRENT TRUST: 5 \/ 10/);
  assert.match(p, /Margaret was still speaking: YES/);
  const paused = { ...turn, id: 2, steppedOut: true };
  const f = feedbackPrompt([turn, paused], [{ afterTurn: 2, reason: "x", crisis: false, source: "keywords" }], 5);
  assert.match(f, /WELLBEING PAUSES: 1/);
  assert.match(f, /paused here for a wellbeing check/);
});
