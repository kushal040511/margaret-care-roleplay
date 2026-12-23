"use client";

import type { VoiceMode } from "@/lib/types";

export function VoiceToggle(props: { value: VoiceMode; onChange: (v: VoiceMode) => void; compact?: boolean }) {
  return (
    <div className={`toggle ${props.compact ? "compact" : ""}`} role="radiogroup" aria-label="Margaret's voice">
      {(["browser", "gemini"] as const).map((v) => (
        <button
          key={v}
          role="radio"
          aria-checked={props.value === v}
          className={props.value === v ? "on" : ""}
          onClick={() => props.onChange(v)}
        >
          {v === "browser" ? "Browser voice (free)" : "Gemini voice"}
        </button>
      ))}
    </div>
  );
}
