"use client";

import type { Outcome, Turn, UsageLine } from "@/lib/types";
import { formatInr, formatUsd, totalUsd, totalUsdFrom2027 } from "@/lib/cost";

const OUTCOME_TEXT: Record<Outcome, string> = {
  refusing: "Refusing",
  hesitant: "Hesitant",
  considering: "Considering it",
  agreed: "Agreed",
  postponed: "Happy to try later",
};

/** The "coach view": makes the hidden state visible, which helps both learning and the demo. */
export function CoachPanel(props: { turns: Turn[]; trust: number; memories: string[]; usage: UsageLine[]; outcome: Outcome }) {
  const spoken = props.turns.filter((t) => !t.steppedOut);
  const last = spoken.at(-1);
  const interruptions = props.turns.filter((t) => t.metrics.interruptedMargaret).length;
  const any = (k: "introduced_self" | "explained_purpose" | "asked_permission" | "offered_choice" | "respected_refusal") =>
    props.turns.some((t) => t.result[k]);
  const usd = totalUsd(props.usage);
  const usd27 = totalUsdFrom2027(props.usage);
  const trustPct = (props.trust / 10) * 100;
  const trustClass = props.trust <= 2 ? "low" : props.trust <= 5 ? "mid" : "high";

  return (
    <aside className="coach" aria-label="Coach view">
      <h3>Coach view</h3>

      <div className="coach-block">
        <div className="row-between">
          <span>Margaret&apos;s trust</span>
          <strong>{props.trust} / 10</strong>
        </div>
        <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={10} aria-valuenow={props.trust}>
          <div className={`fill ${trustClass}`} style={{ width: `${trustPct}%` }} />
        </div>
        <div className="row-between small">
          <span>Mood: {last ? last.result.margaret_emotion : "confused"}</span>
          <span>Shower: {OUTCOME_TEXT[props.outcome]}</span>
        </div>
      </div>

      <div className="coach-block">
        <span className="label">Last tone heard</span>
        {last ? (
          <>
            <span className={`chip tone-${last.result.student_tone}`}>{last.result.student_tone}</span>
            <p className="small muted">{last.result.tone_evidence}</p>
          </>
        ) : (
          <p className="small muted">Say something to Margaret.</p>
        )}
        <p className="small">Times you talked over her: {interruptions}</p>
      </div>

      <div className="coach-block">
        <span className="label">Skills so far</span>
        <ul className="ticks">
          <Tick ok={any("introduced_self")}>Introduced yourself</Tick>
          <Tick ok={any("explained_purpose")}>Explained why you&apos;re there</Tick>
          <Tick ok={any("asked_permission")}>Asked her permission</Tick>
          <Tick ok={any("offered_choice")}>Offered a real choice</Tick>
          <Tick ok={any("respected_refusal")}>Accepted her &quot;no&quot;</Tick>
        </ul>
      </div>

      <div className="coach-block">
        <span className="label">What Margaret remembers about you</span>
        {props.memories.length ? (
          <ul className="memories">
            {props.memories.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        ) : (
          <p className="small muted">Nothing yet. Tell her your name.</p>
        )}
      </div>

      <div className="coach-block">
        <span className="label">Session cost</span>
        <p className="small">
          Free tier: <strong>₹0</strong>
        </p>
        <p className="small">
          Paid tier now: {formatUsd(usd)} ({formatInr(usd)})
          <br />
          Paid tier from 1 Jan 2027: {formatUsd(usd27)} ({formatInr(usd27)})
        </p>
        <details className="small">
          <summary>Token breakdown</summary>
          <table className="usage">
            <thead>
              <tr>
                <th>Call</th>
                <th>Text in</th>
                <th>Audio in</th>
                <th>Out</th>
                <th>Audio out</th>
              </tr>
            </thead>
            <tbody>
              {aggregate(props.usage).map((l) => (
                <tr key={l.key}>
                  <td title={l.model}>{l.label}</td>
                  <td>{l.textIn}</td>
                  <td>{l.audioIn}</td>
                  <td>{l.out}</td>
                  <td>{l.audioOut}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>
    </aside>
  );
}

function Tick(props: { ok: boolean; children: React.ReactNode }) {
  return <li className={props.ok ? "ok" : ""}>{props.ok ? "✓" : "○"} {props.children}</li>;
}

function aggregate(lines: UsageLine[]) {
  const m = new Map<string, { key: string; label: string; model: string; textIn: number; audioIn: number; out: number; audioOut: number }>();
  for (const l of lines) {
    const key = `${l.label}|${l.model}`;
    const a = m.get(key) ?? { key, label: l.label, model: l.model, textIn: 0, audioIn: 0, out: 0, audioOut: 0 };
    a.textIn += l.textIn;
    a.audioIn += l.audioIn;
    a.out += l.out;
    a.audioOut += l.audioOut;
    m.set(key, a);
  }
  return [...m.values()];
}
