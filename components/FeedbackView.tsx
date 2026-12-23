"use client";

import { useEffect, useRef, useState } from "react";
import type { Finished } from "@/app/page";
import { runFeedback, type Mode } from "@/lib/engine";
import { conversationText } from "@/lib/prompts";
import { GeminiError } from "@/lib/gemini";
import { formatInr, formatUsd, totalUsd, totalUsdFrom2027 } from "@/lib/cost";
import type { Feedback, FeedbackArea } from "@/lib/types";

export function FeedbackView(props: {
  mode: Mode;
  turnModel: string;
  finished: Finished;
  onUpdate: (f: Finished) => void;
  onRestart: () => void;
  onExit: () => void;
}) {
  const f = props.finished;
  const [loading, setLoading] = useState(false);
  const started = useRef(false);

  async function load() {
    setLoading(true);
    try {
      const { feedback, usage } = await runFeedback(props.mode, props.turnModel, f.turns, f.safety, f.trust);
      props.onUpdate({ ...f, feedback, feedbackError: null, usage: usage ? [...f.usage, usage] : f.usage });
    } catch (e) {
      const msg =
        e instanceof GeminiError && e.rateLimited
          ? "Gemini's free-tier limit was reached. Wait a minute and press Try again."
          : `Could not get feedback: ${e instanceof Error ? e.message : "error"}`;
      props.onUpdate({ ...f, feedbackError: msg });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (started.current || f.feedback || !f.turns.length) return;
    started.current = true;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const usd = totalUsd(f.usage);
  const usd27 = totalUsdFrom2027(f.usage);
  const fb = f.feedback;

  return (
    <main className="feedback">
      <header className="topbar">
        <div className="badge ended">
          <span className="dot" />
          Session ended: feedback
        </div>
        <div className="topbar-right">
          <button className="secondary" onClick={props.onExit}>
            Change settings
          </button>
          <button className="primary" onClick={props.onRestart}>
            Start a new session
          </button>
        </div>
      </header>

      <section className="fb-wrap">
        <h1>How did it go?</h1>
        <p className="stats">
          {f.turns.length} turns · {Math.floor(f.seconds / 60)} min {f.seconds % 60} s · final trust {f.trust}/10
          {f.safety.length ? ` · ${f.safety.length} wellbeing pause${f.safety.length > 1 ? "s" : ""}` : ""}
        </p>

        {!f.turns.length && <p className="notice">You ended the session before saying anything, so there&apos;s nothing to give feedback on yet.</p>}
        {loading && <p className="typing">Your trainer is reading the conversation…</p>}
        {f.feedbackError && (
          <p className="error">
            {f.feedbackError}{" "}
            <button className="link" onClick={() => void load()} disabled={loading}>
              Try again
            </button>
          </p>
        )}

        {fb && (
          <>
            <p className="summary">{fb.summary}</p>
            <p className="outcome">
              <strong>Outcome:</strong> {fb.outcome}
            </p>
            <div className="cards">
              <Card title="Communication" a={fb.communication} />
              <Card title="Consent" a={fb.consent} />
              <Card title="Dignity" a={fb.dignity} />
            </div>
            <div className="tip">
              <strong>One thing to try next time:</strong> {fb.top_tip}
            </div>
            {fb.wellbeing_note && <div className="wellbeing">{fb.wellbeing_note}</div>}
          </>
        )}

        <div className="end-row">
          <button className="secondary" onClick={() => download(f, fb)} disabled={!f.turns.length}>
            Download session summary (.md)
          </button>
        </div>

        <details className="transcript">
          <summary>Full transcript</summary>
          <pre>{conversationText(f.turns)}</pre>
        </details>

        <p className="fine">
          Cost of this session: ₹0 on the free tier. On a paid key it would be {formatUsd(usd)} ({formatInr(usd)}) at
          December 2026 prices, or {formatUsd(usd27)} ({formatInr(usd27)}) from 1 January 2027.
        </p>
      </section>
    </main>
  );
}

function rating(n: number) {
  return n >= 4 ? "Strong" : n === 3 ? "Developing" : "Needs work";
}

function Card(props: { title: string; a: FeedbackArea }) {
  const r = Math.max(1, Math.min(5, Math.round(props.a.rating)));
  return (
    <article className={`card r${r}`}>
      <header>
        <h2>{props.title}</h2>
        <span className="rating" aria-label={`${r} out of 5`}>
          {"●".repeat(r)}
          <span className="off">{"●".repeat(5 - r)}</span> {rating(r)}
        </span>
      </header>
      {props.a.went_well && (
        <p>
          <strong>Went well:</strong> {props.a.went_well}
        </p>
      )}
      <p>
        <strong>Try next:</strong> {props.a.try_next}
      </p>
      {props.a.quote && <blockquote>&ldquo;{props.a.quote}&rdquo;</blockquote>}
    </article>
  );
}

function download(f: Finished, fb: Feedback | null) {
  const area = (t: string, a: FeedbackArea) =>
    `### ${t}: ${rating(a.rating)} (${a.rating}/5)\n- Went well: ${a.went_well || "-"}\n- Try next: ${a.try_next}\n${a.quote ? `- You said: "${a.quote}"\n` : ""}`;
  const md = [
    "# Talking with Margaret: session summary",
    "",
    `Date: ${new Date().toLocaleString()}`,
    `Turns: ${f.turns.length} · Duration: ${Math.floor(f.seconds / 60)} min ${f.seconds % 60} s · Final trust: ${f.trust}/10 · Wellbeing pauses: ${f.safety.length}`,
    "",
    ...(fb
      ? [
          "## Feedback",
          "",
          fb.summary,
          "",
          `**Outcome:** ${fb.outcome}`,
          "",
          area("Communication", fb.communication),
          area("Consent", fb.consent),
          area("Dignity", fb.dignity),
          `**One thing to try next time:** ${fb.top_tip}`,
          "",
          fb.wellbeing_note ? `_${fb.wellbeing_note}_\n` : "",
        ]
      : ["(Feedback not generated.)", ""]),
    "## Transcript",
    "",
    "```",
    conversationText(f.turns),
    "```",
    "",
    "## Per-turn notes",
    "",
    ...f.turns.map(
      (t, i) =>
        `${i + 1}. tone **${t.result.student_tone}** (${t.result.tone_evidence})${t.metrics.wordsPerMinute ? `, ${Math.round(t.metrics.wordsPerMinute)} wpm` : ""}${t.metrics.interruptedMargaret ? ", talked over Margaret" : ""}, trust ${t.trustBefore} → ${t.trustAfter}${t.steppedOut ? ", **wellbeing pause**" : ""}`,
    ),
    "",
    `Cost: ₹0 on the free tier; ${formatUsd(totalUsd(f.usage))} at paid December 2026 rates; ${formatUsd(totalUsdFrom2027(f.usage))} from 1 Jan 2027.`,
    "",
    "Fictional scenario. No real resident or student data.",
  ].join("\n");
  const blob = new Blob([md], { type: "text/markdown" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `margaret-session-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
