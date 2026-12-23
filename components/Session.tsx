"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Finished } from "@/app/page";
import { START_TRUST, nextTrust, runTurn, type Mode } from "@/lib/engine";
import { OPENING_LINE } from "@/lib/prompts";
import { TurnRecorder, countWords, prepareClip } from "@/lib/audio";
import { VoicePlayer } from "@/lib/voice";
import { checkStudentText, stepOutScript, trainerContact, trainerName } from "@/lib/safety";
import { GeminiError, type KeyMode } from "@/lib/gemini";
import type { SafetyEvent, Turn, UsageLine, VoiceMode } from "@/lib/types";
import { VoiceToggle } from "./VoiceToggle";
import { CoachPanel } from "./CoachPanel";

type Status = "starting" | "idle" | "listening" | "thinking" | "speaking";

interface Pause {
  crisis: boolean;
  reason: string;
}

export function Session(props: {
  mode: Mode;
  turnModel: string;
  voiceMode: VoiceMode;
  onVoiceMode: (v: VoiceMode) => void;
  onFinished: (f: Finished) => void;
  onExit: () => void;
}) {
  const [status, setStatus] = useState<Status>("starting");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [trust, setTrust] = useState(START_TRUST);
  const [memories, setMemories] = useState<string[]>([]);
  const [usage, setUsage] = useState<UsageLine[]>([]);
  const [safety, setSafety] = useState<SafetyEvent[]>([]);
  const [pause, setPause] = useState<Pause | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [coach, setCoach] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const [micReady, setMicReady] = useState(false);

  const recorder = useRef(new TurnRecorder());
  const voice = useRef<VoicePlayer | null>(null);
  const interruptedRef = useRef(false);
  const startedAt = useRef(Date.now());
  const busy = useRef(false);
  const logRef = useRef<HTMLDivElement>(null);
  // Latest values for async callbacks.
  const live = useRef({ turns, trust, memories, voiceMode: props.voiceMode, pause });
  live.current = { turns, trust, memories, voiceMode: props.voiceMode, pause };

  const keyMode: KeyMode | null = props.mode.kind === "mock" ? null : props.mode;

  // Set up voice + microphone, then Margaret opens the conversation.
  useEffect(() => {
    const v = new VoicePlayer();
    voice.current = v;
    v.onSpeakingChange = (s) => {
      if (s) setStatus("speaking");
      else setStatus((st) => (st === "speaking" ? "idle" : st));
    };
    v.unlock();
    const rec = recorder.current;
    let cancelled = false;
    (async () => {
      try {
        await rec.init();
        if (!cancelled) setMicReady(true);
      } catch {
        if (!cancelled) setError("Microphone access was blocked. Allow the microphone in Chrome's address bar, or type your replies below.");
      }
      if (cancelled) return;
      setStatus("idle");
      await speak(OPENING_LINE, "confused");
    })();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt.current) / 1000)), 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
      v.stop();
      rec.release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [turns, status]);

  const speak = useCallback(
    async (text: string, emotion: Parameters<VoicePlayer["speakMargaret"]>[1]) => {
      const v = voice.current;
      if (!v) return;
      const res = await v.speakMargaret(text, emotion, live.current.voiceMode, keyMode);
      if (res.usage) setUsage((u) => [...u, res.usage!]);
      if (res.fallbackReason) {
        setNotice(`${res.fallbackReason} (free fallback).`);
        if (/quota/.test(res.fallbackReason)) props.onVoiceMode("browser");
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keyMode],
  );

  const handleStudent = useCallback(
    async (input: { audio?: { wavBase64: string; speechSeconds: number }; typedText?: string }) => {
      if (busy.current) return;
      busy.current = true;
      setStatus("thinking");
      setError(null);
      const { turns: prev, trust: t0, memories: mem } = live.current;
      const interrupted = interruptedRef.current;
      interruptedRef.current = false;
      try {
        const { result: raw, usage: u } = await runTurn(props.mode, props.turnModel, {
          turns: prev,
          trust: t0,
          memories: mem,
          audioWavBase64: input.audio?.wavBase64,
          typedText: input.typedText,
          speechSeconds: input.audio?.speechSeconds ?? 0,
          wordsPerMinuteHint: null,
          interrupted,
        });
        if (u) setUsage((x) => [...x, u]);
        const said = input.typedText ?? raw.transcript;
        const words = countWords(said);
        const secs = input.audio?.speechSeconds ?? 0;
        const metrics = {
          speechSeconds: secs,
          wordsPerMinute: !input.typedText && secs >= 1 && words ? (words / secs) * 60 : null,
          interruptedMargaret: interrupted,
          typed: !!input.typedText,
        };

        // Safety first: the word check and the model's judgement, before Margaret says anything.
        const kw = checkStudentText(said);
        const stepOut = kw.stepOut || raw.distress === "genuine";
        if (stepOut) {
          const crisis = kw.crisis;
          const reason = kw.matched ? `Words: "${kw.matched}"` : `Voice and words: ${raw.distress_evidence || "student sounded distressed"}`;
          const turn: Turn = { id: prev.length + 1, student: said, metrics, result: raw, trustBefore: t0, trustAfter: t0, steppedOut: true };
          setTurns([...prev, turn]);
          setSafety((s) => [...s, { afterTurn: turn.id, reason, crisis, source: kw.matched ? "keywords" : "model" }]);
          setPause({ crisis, reason });
          setStatus("idle");
          await voice.current?.speakNarrator(stepOutScript(crisis));
          return;
        }

        const { trust: t1, result } = nextTrust(t0, raw, interrupted);
        const turn: Turn = { id: prev.length + 1, student: said, metrics, result, trustBefore: t0, trustAfter: t1, steppedOut: false };
        setTurns([...prev, turn]);
        setTrust(t1);
        if (result.new_memories.length) {
          setMemories((m) => [...m, ...result.new_memories.filter((x) => !m.includes(x))].slice(-12));
        }
        if (!said) setNotice("Margaret didn't catch that. Try speaking a little closer to the microphone.");
        await speak(result.margaret_reply, result.margaret_emotion);
      } catch (e) {
        const msg =
          e instanceof GeminiError && e.rateLimited
            ? "Gemini's free-tier limit was reached for the moment. Wait about a minute, then try again."
            : `Something went wrong talking to Gemini: ${e instanceof Error ? e.message : "unknown error"}`;
        setError(msg);
      } finally {
        busy.current = false;
        setStatus((s) => (s === "thinking" ? "idle" : s));
      }
    },
    [props.mode, props.turnModel, speak],
  );

  // ---- Talk button: press and hold (mouse, touch or the space bar) ----
  const startTalking = useCallback(() => {
    if (live.current.pause || busy.current || !recorder.current.ready || recorder.current.recording) return;
    setNotice(null);
    if (voice.current?.speaking) {
      interruptedRef.current = true;
      voice.current.stop();
    }
    try {
      recorder.current.start();
      setStatus("listening");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start recording");
    }
  }, []);

  const stopTalking = useCallback(async () => {
    const rec = recorder.current;
    if (!rec.recording) return;
    const held = rec.elapsedSeconds;
    const blob = await rec.stop();
    if (held < 0.5) {
      setStatus("idle");
      setNotice("Hold the button down while you speak, then let go.");
      return;
    }
    setStatus("thinking");
    try {
      const clip = await prepareClip(blob);
      if (clip.speechSeconds < 0.3) {
        setStatus("idle");
        setNotice("I couldn't hear anything. Check your microphone and try again.");
        return;
      }
      await handleStudent({ audio: clip });
    } catch (e) {
      setStatus("idle");
      setError(`Could not process the recording: ${e instanceof Error ? e.message : "error"}`);
    }
  }, [handleStudent]);

  useEffect(() => {
    const isTyping = (el: EventTarget | null) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" && !e.repeat && !isTyping(e.target)) {
        e.preventDefault();
        startTalking();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isTyping(e.target)) {
        e.preventDefault();
        void stopTalking();
      }
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [startTalking, stopTalking]);

  function sendTyped() {
    const text = typed.trim();
    if (!text || busy.current || pause) return;
    if (voice.current?.speaking) {
      interruptedRef.current = true;
      voice.current.stop();
    }
    setTyped("");
    void handleStudent({ typedText: text });
  }

  function askForPause() {
    voice.current?.stop();
    const reason = "Student pressed \"I need a pause\"";
    setSafety((s) => [...s, { afterTurn: turns.length, reason, crisis: false, source: "student-button" }]);
    setPause({ crisis: false, reason });
    void voice.current?.speakNarrator(stepOutScript(false));
  }

  function resume() {
    voice.current?.stop();
    setPause(null);
    setStatus("idle");
  }

  function end() {
    voice.current?.stop();
    if (recorder.current.recording) void recorder.current.stop().catch(() => undefined);
    props.onFinished({
      turns,
      safety,
      usage,
      trust,
      seconds: Math.floor((Date.now() - startedAt.current) / 1000),
      feedback: null,
      feedbackError: null,
    });
  }

  const last = turns.at(-1);
  const outcome = [...turns].reverse().find((t) => !t.steppedOut)?.result.outcome ?? "refusing";
  const mmss = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;

  return (
    <main className="session">
      <header className="topbar">
        <div className={`badge ${pause ? "pause" : "live"}`} aria-live="polite">
          <span className="dot" />
          {pause ? "Safety Pause: Trainer Referral Active" : "In character: Margaret (82)"}
        </div>
        <div className="topbar-right">
          <span className="timer" title="Session time">{mmss}</span>
          {props.mode.kind === "mock" && <span className="chip warn-chip">Offline test mode</span>}
          <VoiceToggle value={props.voiceMode} onChange={props.onVoiceMode} compact />
          <label className="switch">
            <input type="checkbox" checked={coach} onChange={(e) => setCoach(e.target.checked)} /> Coach view
          </label>
        </div>
      </header>

      <div className={`stage ${coach ? "with-coach" : ""}`}>
        <section className="convo">
          <div className="margaret-card">
            <div className={`avatar ${status === "speaking" ? "talking" : ""} emo-${last && !last.steppedOut ? last.result.margaret_emotion : "confused"}`}>M</div>
            <div>
              <h2>Margaret Hughes, 82</h2>
              <p className="muted">Willow Court aged care, Melbourne · mild memory loss · fictional resident</p>
            </div>
          </div>

          <div className="log" ref={logRef}>
            <Bubble who="margaret" text={OPENING_LINE} />
            {turns.map((t) => (
              <div key={t.id}>
                <Bubble who="student" text={t.student || "(Margaret couldn't make that out)"} meta={coach ? studentMeta(t) : undefined} />
                {t.steppedOut ? (
                  <div className="step-out-line">Role-play paused here for a wellbeing check</div>
                ) : (
                  <Bubble who="margaret" text={t.result.margaret_reply} />
                )}
              </div>
            ))}
            {status === "thinking" && <div className="typing">Margaret is thinking…</div>}
          </div>

          {notice && <p className="notice">{notice}</p>}
          {error && <p className="error">{error}</p>}
          {(outcome === "agreed" || outcome === "postponed") && !pause && (
            <p className="success">
              {outcome === "agreed" ? "Margaret has agreed, on her terms." : "Margaret is happy for you to come back later."} You can end the session whenever you&apos;re ready.
            </p>
          )}

          <div className="controls">
            <button
              className={`talk ${status === "listening" ? "rec" : ""}`}
              disabled={!micReady || !!pause || status === "thinking" || status === "starting"}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                startTalking();
              }}
              onPointerUp={() => void stopTalking()}
              onPointerCancel={() => void stopTalking()}
              onContextMenu={(e) => e.preventDefault()}
            >
              <span className="mic" aria-hidden>●</span>
              {status === "listening" ? "Listening… let go when you're done" : status === "speaking" ? "Hold to talk (interrupts Margaret)" : "Hold to talk"}
            </button>
            <p className="hint">Or hold the space bar. {statusText(status)}</p>
            <form
              className="type-row"
              onSubmit={(e) => {
                e.preventDefault();
                sendTyped();
              }}
            >
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="Or type what you'd say…"
                disabled={!!pause || status === "thinking"}
              />
              <button type="submit" disabled={!typed.trim() || !!pause || status === "thinking"}>
                Send
              </button>
            </form>
            <div className="end-row">
              <button className="secondary" onClick={askForPause} disabled={!!pause}>
                I need a pause
              </button>
              <button className="primary" onClick={end} disabled={status === "thinking"}>
                End session &amp; view feedback
              </button>
            </div>
          </div>
        </section>

        {coach && <CoachPanel turns={turns} trust={trust} memories={memories} usage={usage} outcome={outcome} />}
      </div>

      {pause && (
        <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="pause-title">
          <div className="pause-card">
            <p className="eyebrow">Out of character</p>
            <h2 id="pause-title">Let&apos;s take a pause</h2>
            <p>{stepOutScript(pause.crisis)}</p>
            <div className="trainer">
              <strong>Talk to {trainerName()}</strong>
              {trainerContact() && <span>{trainerContact()}</span>}
              {pause.crisis && (
                <span>
                  If you are in danger or might hurt yourself, call your local emergency number now (112 in India and the EU,
                  999 in the UK, 911 or 988 in the US).
                </span>
              )}
            </div>
            {coach && <p className="muted small">Why the pause: {pause.reason}</p>}
            <div className="end-row">
              <button className="secondary" onClick={resume}>
                I&apos;m ready: resume simulation
              </button>
              <button className="primary" onClick={end}>
                End session &amp; view support notes
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function Bubble(props: { who: "margaret" | "student"; text: string; meta?: React.ReactNode }) {
  return (
    <div className={`bubble ${props.who}`}>
      <span className="who">{props.who === "margaret" ? "Margaret" : "You"}</span>
      <p>{props.text}</p>
      {props.meta}
    </div>
  );
}

function studentMeta(t: Turn) {
  const r = t.result;
  const delta = t.trustAfter - t.trustBefore;
  return (
    <div className="meta">
      <span className={`chip tone-${r.student_tone}`}>{r.student_tone}</span>
      {t.metrics.wordsPerMinute && <span className="chip">{Math.round(t.metrics.wordsPerMinute)} wpm</span>}
      {t.metrics.interruptedMargaret && <span className="chip tone-rushed">talked over her</span>}
      {r.asked_permission && <span className="chip good">asked permission</span>}
      {r.offered_choice && <span className="chip good">offered a choice</span>}
      {r.respected_refusal && <span className="chip good">accepted her no</span>}
      {r.dignity_concerns.map((d) => (
        <span key={d} className="chip tone-forceful">{d}</span>
      ))}
      {!t.steppedOut && <span className={`chip ${delta > 0 ? "good" : delta < 0 ? "tone-forceful" : ""}`}>trust {delta > 0 ? `+${delta}` : delta}</span>}
    </div>
  );
}

function statusText(s: Status) {
  switch (s) {
    case "starting":
      return "Getting ready…";
    case "listening":
      return "Recording.";
    case "thinking":
      return "Margaret is thinking.";
    case "speaking":
      return "Margaret is speaking.";
    default:
      return "Your turn.";
  }
}
