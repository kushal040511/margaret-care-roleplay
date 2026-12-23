/**
 * Talks to the Gemini API straight from the browser with the key the student or reviewer
 * pasted (bring your own key). The key is kept in sessionStorage for this tab only and is
 * sent only to Google: this site has no server-side key and no proxy.
 */

export const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

/** Models the student can pick for Margaret's "thinking" (and the feedback). */
export const TURN_MODELS = [
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash (default, cheapest good audio)" },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (newest, slower)" },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite (fastest)" },
  { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite (lowest cost)" },
] as const;
export const DEFAULT_TURN_MODEL = "gemini-2.5-flash";
/** Used automatically when the chosen model is rate limited or overloaded. */
export const TURN_FALLBACK_MODEL = "gemini-2.5-flash-lite";
export const TTS_MODEL = "gemini-3.8-flash-lite-tts";
export const TTS_FALLBACK_MODEL = "gemini-2.5-flash-preview-tts";

/**
 * Gemini 2.x takes a thinking budget (0 = off). Gemini 3.x takes a thinking level instead,
 * and 3.8 Flash's lowest level is "low". Keep thinking minimal: it adds latency and is
 * billed at the output rate.
 */
export function thinkingConfig(model: string) {
  return model.startsWith("gemini-3") ? { thinkingLevel: "low" } : { thinkingBudget: 0 };
}

export type KeyMode = { kind: "byok"; key: string };

export class GeminiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
  get rateLimited() {
    return this.status === 429;
  }
}

/** The only endpoints this app calls. Anything else is refused. */
export function allowedPath(path: string): boolean {
  return (
    /^models\/gemini-[a-z0-9.\-]+:generateContent$/.test(path) || path === "interactions"
  );
}

export async function geminiPost(mode: KeyMode, path: string, body: unknown, signal?: AbortSignal) {
  if (!allowedPath(path)) throw new GeminiError(`Blocked path ${path}`, 400);
  const res = await fetch(`${GEMINI_BASE}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": mode.key },
    body: JSON.stringify(body),
    signal,
    referrerPolicy: "no-referrer",
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const msg =
      (json as { error?: { message?: string } } | null)?.error?.message ?? text.slice(0, 300);
    throw new GeminiError(msg || `HTTP ${res.status}`, res.status);
  }
  return json as Record<string, unknown>;
}

/** generateContent with a JSON schema; returns the parsed object and the raw usage. */
export async function generateJson<T>(
  mode: KeyMode,
  model: string,
  opts: {
    system: string;
    parts: Record<string, unknown>[];
    schema: unknown;
    temperature?: number;
  },
): Promise<{ data: T; usage: unknown }> {
  const body = {
    systemInstruction: { parts: [{ text: opts.system }] },
    contents: [{ role: "user", parts: opts.parts }],
    generationConfig: {
      temperature: opts.temperature ?? 0.8,
      responseMimeType: "application/json",
      responseSchema: opts.schema,
      thinkingConfig: thinkingConfig(model),
    },
  };
  const json = await geminiPost(mode, `models/${model}:generateContent`, body);
  const cands = json.candidates as
    | { content?: { parts?: { text?: string }[] }; finishReason?: string }[]
    | undefined;
  const text = cands?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  if (!text) {
    const reason = cands?.[0]?.finishReason ?? (json.promptFeedback as { blockReason?: string })?.blockReason;
    throw new GeminiError(`Empty response from ${model}${reason ? ` (${reason})` : ""}`, 502);
  }
  return { data: JSON.parse(text) as T, usage: json.usageMetadata };
}

/** Quick check that a pasted key works, using the cheapest model. */
export async function testKey(mode: KeyMode): Promise<void> {
  await geminiPost(mode, `models/${TURN_FALLBACK_MODEL}:generateContent`, {
    contents: [{ role: "user", parts: [{ text: "Reply with the word OK." }] }],
    generationConfig: { maxOutputTokens: 5, thinkingConfig: thinkingConfig(TURN_FALLBACK_MODEL) },
  });
}

/** Finds base64 audio anywhere in a response (shapes differ between endpoints). */
export function findAudio(node: unknown): { data: string; mime: string } | null {
  if (!node || typeof node !== "object") return null;
  const o = node as Record<string, unknown>;
  const inline = (o.inlineData ?? o.inline_data) as { data?: string; mimeType?: string; mime_type?: string } | undefined;
  if (inline?.data) return { data: inline.data, mime: inline.mimeType ?? inline.mime_type ?? "audio/L16;rate=24000" };
  if (o.type === "audio" && typeof o.data === "string") {
    return { data: o.data, mime: (o.mime_type as string) ?? (o.mimeType as string) ?? "audio/wav" };
  }
  for (const v of Object.values(o)) {
    if (v && typeof v === "object") {
      const found = findAudio(v);
      if (found) return found;
    }
  }
  return null;
}
