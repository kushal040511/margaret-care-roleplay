# Talking with Margaret

A voice role-play prototype for care students. The student talks out loud with **Margaret**, a fictional 82-year-old aged-care resident with mild memory loss who doesn't want a shower this morning. Margaret answers by voice, stays in character, remembers the conversation, and reacts to *how* the student speaks. If the student seems genuinely distressed, the app steps out of the role-play and points them to their trainer. Each session ends with feedback on **communication, consent and dignity**.

Built for the GEMINI Education AI Agent Development assignment. Everything here is fictional: no real resident or student data.

- **Live demo:** https://margaret-care-roleplay-xclv.vercel.app (desktop Chrome; type `mock` as the key for an offline test run)
- **One-page design note:** [docs/Margaret_design_note.pdf](docs/Margaret_design_note.pdf)

![Session with the coach view](docs/screenshots/2-session.png)

## Try it

1. Open the site in **Google Chrome** on a computer.
2. Paste a free Gemini API key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey). The key stays in that browser tab (sessionStorage) and is sent only to Google.
3. Press **Start session**, allow the microphone, then **hold the talk button** (or the space bar) while you speak.
4. Press **End session & view feedback** when you're done.

Type `mock` as the key to click through the interface offline (scripted replies, no AI).

## How it works

```
 Student holds "talk"                                     Browser only
 ┌──────────────┐  WebM/Opus  ┌──────────────────────┐
 │ MediaRecorder├────────────►│ decode → 16 kHz mono │  measures speaking time,
 └──────────────┘             │ → trim → WAV          │  flags "talked over Margaret"
                              └─────────┬────────────┘
                                        │ current clip as audio + history as text
                                        ▼
                     ┌──────────────────────────────────────┐
                     │ Gemini 2.5 Flash (generateContent,    │  one call per turn
                     │ JSON schema): transcript, tone,       │
                     │ consent/dignity flags, distress,      │
                     │ trust change, new memories, reply     │
                     └─────────┬────────────────────────────┘
                               ▼
          ┌──────── safety gate (in code) ────────┐
          │ word check  OR  model distress flag    │──yes──► fixed "pause" script, trainer card,
          └────────────────┬───────────────────────┘         resume / end buttons
                           │ no
                           ▼
       trust rules in code (forceful ≤ −2, rushed ≤ −1, interrupting −1, no "yes" below 7)
                           ▼
       Margaret's voice: browser speechSynthesis (default, free)
                         or Gemini 3.8 Flash-Lite TTS (toggle; falls back to browser on 429/error)
```

* **Memory:** every turn sends the whole conversation as text plus a short list of facts the student told her (name, promises, offers). Only the current turn is sent as audio, which keeps tokens low. Nothing is stored on a server.
* **Tone:** Gemini hears the actual audio of the current turn (pace, sharpness, warmth), and the app adds measured facts: speaking time and whether the student talked over her. Trust (0 to 10) drives how Margaret behaves, and some rules are enforced in code, not left to the model.
* **Safety step-out:** two layers (a word check and the model's distress judgement). The pause message is fixed text written in code, never generated, and the student chooses when to resume. Self-harm language also shows emergency-number guidance.
* **Feedback:** a separate call reads the transcript and per-turn notes and returns ratings, what went well, what to try next (with an example phrase) and a short quote from the student for each area, grounded in person-centred care and Standard 1 "The individual" of the Strengthened Aged Care Quality Standards.
* **Coach view:** shows trust, the tone Gemini heard, skills used, what Margaret remembers, and the session's token cost at paid rates (free tier: ₹0).

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # logic tests (safety words, trust rules, WAV, costs)
npm run build
```

Optional `.env.local` (see `.env.example`): `NEXT_PUBLIC_TRAINER_NAME` and `NEXT_PUBLIC_TRAINER_CONTACT` are shown on the safety pause.

There is deliberately no server-side key and no proxy: the browser calls Google directly with the key the user pastes, so the site costs nothing to host and never handles anyone's key.

## Deploy to Vercel (free Hobby plan)

1. Push this folder to a GitHub repository.
2. In Vercel, **Add New → Project**, import the repository, keep the defaults (Next.js), and deploy.

## Files

| Path | What it does |
| --- | --- |
| `lib/prompts.ts` | Margaret's persona, the turn instructions, JSON schemas, feedback rubric |
| `lib/engine.ts` | One turn and the feedback call, output clamping, trust rules |
| `lib/safety.ts` | Word check and the fixed step-out wording |
| `lib/audio.ts` | Recording, WAV conversion, speech measurement |
| `lib/voice.ts` | Browser voice and Gemini TTS with automatic fallback |
| `lib/gemini.ts` | REST calls from the browser with the user's own key |
| `lib/cost.ts` | Paid-tier prices and per-session cost |
| `components/` | Setup screen, session screen, coach view, feedback screen |

## Known limits

* Tested for Chrome on a computer; other browsers may not record or speak correctly.
* Free-tier Gemini TTS allows only a few requests a day, so the browser voice is the default.
* Turn-based, not live: about 2 to 4 seconds between the student finishing and Margaret answering.
* English only. Tone judgement comes from a general model and can be wrong; it is a practice aid, not an assessment.
