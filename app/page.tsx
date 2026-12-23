"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Setup } from "@/components/Setup";
import { Session } from "@/components/Session";
import { FeedbackView } from "@/components/FeedbackView";
import type { Mode } from "@/lib/engine";
import { DEFAULT_TURN_MODEL } from "@/lib/gemini";
import type { Feedback, SafetyEvent, Turn, UsageLine, VoiceMode } from "@/lib/types";

export interface Finished {
  turns: Turn[];
  safety: SafetyEvent[];
  usage: UsageLine[];
  trust: number;
  seconds: number;
  feedback: Feedback | null;
  feedbackError: string | null;
}

export default function Home() {
  const [mode, setMode] = useState<Mode | null>(null);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>("browser");
  const [turnModel, setTurnModel] = useState<string>(DEFAULT_TURN_MODEL);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [sessionKey, setSessionKey] = useState(0);
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const saved = localStorage.getItem("margaret.voice");
    if (saved === "gemini" || saved === "browser") setVoiceMode(saved);
  }, []);
  const changeVoice = useCallback((v: VoiceMode) => {
    setVoiceMode(v);
    localStorage.setItem("margaret.voice", v);
  }, []);

  return (
    <div ref={top}>
      {!mode && <Setup
          voiceMode={voiceMode}
          onVoiceMode={changeVoice}
          turnModel={turnModel}
          onTurnModel={setTurnModel}
          onStart={setMode}
        />}
      {mode && !finished && (
        <Session
          key={sessionKey}
          mode={mode}
          turnModel={turnModel}
          voiceMode={voiceMode}
          onVoiceMode={changeVoice}
          onFinished={(f) => {
            setFinished(f);
            top.current?.scrollIntoView();
          }}
          onExit={() => setMode(null)}
        />
      )}
      {mode && finished && (
        <FeedbackView
          mode={mode}
          turnModel={turnModel}
          finished={finished}
          onUpdate={setFinished}
          onRestart={() => {
            setFinished(null);
            setSessionKey((k) => k + 1);
          }}
          onExit={() => {
            setFinished(null);
            setMode(null);
          }}
        />
      )}
    </div>
  );
}
