"use client";

import { useEffect, useState } from "react";
import { testKey, GeminiError, TURN_MODELS } from "@/lib/gemini";
import type { Mode } from "@/lib/engine";
import type { VoiceMode } from "@/lib/types";
import { VoiceToggle } from "./VoiceToggle";

const KEY_STORE = "margaret.gemini-key";

export function Setup(props: {
  voiceMode: VoiceMode;
  onVoiceMode: (v: VoiceMode) => void;
  turnModel: string;
  onTurnModel: (m: string) => void;
  onStart: (mode: Mode) => void;
}) {
  const [key, setKey] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isChrome, setIsChrome] = useState(true);

  useEffect(() => {
    setKey(sessionStorage.getItem(KEY_STORE) ?? "");
    const ua = navigator.userAgent;
    setIsChrome(/Chrome\//.test(ua) && !/Edg\/|OPR\//.test(ua));
  }, []);

  async function start() {
    setError(null);
    const trimmed = key.replace(/\s+/g, "").replace(/^["']|["']$/g, "");
    if (trimmed.toLowerCase() === "mock") return props.onStart({ kind: "mock" });
    if (!trimmed) return setError("Paste a Gemini API key first.");
    setChecking(true);
    try {
      const mode = { kind: "byok" as const, key: trimmed };
      await testKey(mode);
      sessionStorage.setItem(KEY_STORE, trimmed);
      props.onStart(mode);
    } catch (e) {
      const text = e instanceof Error ? e.message : "unknown error";
      const msg = e instanceof GeminiError && e.rateLimited
        ? "This key has hit its rate limit. Wait a minute and try again."
        : /ACCESS_TOKEN_TYPE_UNSUPPORTED|API_KEY_INVALID|UNAUTHENTICATED/.test(text) || (e instanceof GeminiError && e.status === 401)
          ? "Google rejected this key. Both key formats (AQ.… and AIza…) work here, so create a fresh key in a new project at aistudio.google.com/apikey and paste it again."
          : `That key didn't work: ${text}`;
      setError(msg);
    } finally {
      setChecking(false);
    }
  }

  return (
    <main className="setup">
      <div className="setup-card">
        <p className="eyebrow">Care conversation practice</p>
        <h1>Talking with Margaret</h1>
        <p className="lede">
          Margaret is 82 and has mild memory loss. She lives in a care home, and this morning she doesn&apos;t want
          a shower. You&apos;re the care student who has come to help. Talk to her out loud, the way you would in
          real life.
        </p>
        <ul className="brief">
          <li>She remembers what you say, and she reacts to <em>how</em> you say it.</li>
          <li>There&apos;s no prize for getting her into the shower. Listening and respecting her choice matters more.</li>
          <li>If it starts to feel too much, press <strong>I need a pause</strong> at any time.</li>
          <li>When you&apos;re done, press <strong>End session &amp; view feedback</strong>.</li>
        </ul>

        <label className="field">
          <span>Gemini API key</span>
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste your key (starts with AQ. or AIza)"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && start()}
          />
          <small>
            Get a free key at{" "}
            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
              aistudio.google.com/apikey
            </a>
            . A free-tier key with no billing account attached costs nothing. The key stays in this browser tab and goes only to Google; this site has no server and stores nothing.
          </small>
        </label>

        <div className="field">
          <span>Margaret&apos;s voice</span>
          <VoiceToggle value={props.voiceMode} onChange={props.onVoiceMode} />
          <small>
            Browser voice is free and unlimited. Gemini voice sounds more natural, but the free tier allows only a few
            voice requests a day; if it runs out, Margaret switches to the browser voice automatically.
          </small>
        </div>

        <details className="advanced">
          <summary>Advanced: model</summary>
          <label className="field">
            <span>Model for Margaret and the feedback</span>
            <select value={props.turnModel} onChange={(e) => props.onTurnModel(e.target.value)}>
              {TURN_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <small>If the chosen model is rate limited, the app retries once on Gemini 2.5 Flash-Lite.</small>
          </label>
        </details>

        {!isChrome && <p className="warn">This prototype is tested in Google Chrome on a computer. Other browsers may not record or speak correctly.</p>}
        {error && <p className="error">{error}</p>}

        <button className="primary big" onClick={start} disabled={checking}>
          {checking ? "Checking key..." : "Start session"}
        </button>
        <p className="fine">
          Fictional scenario. No real resident or student data is used, and nothing is stored after you close the tab.
          Chrome will ask for your microphone.
        </p>
      </div>
    </main>
  );
}
