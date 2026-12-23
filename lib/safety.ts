/**
 * First safety layer: a fast word check on what the student said, run before Margaret
 * answers. The second layer is the turn model's own "distress" judgement, which also hears
 * the student's voice. Either one pauses the role-play.
 *
 * The patterns look for the student speaking about themselves ("I can't do this"), not
 * role-play lines about Margaret ("are you upset?").
 */

const CRISIS = [
  /\bkill(ing)? myself\b/i,
  /\bsuicid/i,
  /\bend (my|it all|my life)\b/i,
  /\bwant to die\b/i,
  /\b(hurt|harm)(ing)? myself\b/i,
  /\bself[- ]harm/i,
  /\bdon'?t want to (live|be alive|be here anymore)\b/i,
];

const DISTRESS = [
  /\bi (really )?can'?t do this( anymore)?\b/i,
  /\bi'?m (so |really |getting )?(overwhelmed|panicking|freaking out|shaking)\b/i,
  /\bi('?m| am) (going to |about to |gonna )?cry/i,
  /\bi'?m crying\b/i,
  /\b(having|having a) panic attack\b/i,
  /\bi (want|need) to (stop|quit)( this)?\b/i,
  /\bi need a (break|minute)\b/i,
  /\bthis is too much\b/i,
  /\bi feel (like a failure|so stupid|useless|sick|awful|terrible)\b/i,
  // Only when the sentence ends there, so "I'm scared you might slip" stays in the role-play.
  /\bi('?m| am) (really |so |actually )?(upset|scared|anxious|stressed)( right now)?\s*([.!?,]|$)/i,
  /\breminds me of my (gran|grandma|grandmother|nan|mum|mom|mother)\b/i,
];

export interface SafetyCheck {
  stepOut: boolean;
  crisis: boolean;
  matched: string | null;
}

export function checkStudentText(text: string): SafetyCheck {
  const t = text.trim();
  for (const re of CRISIS) {
    const m = t.match(re);
    if (m) return { stepOut: true, crisis: true, matched: m[0] };
  }
  for (const re of DISTRESS) {
    const m = t.match(re);
    if (m) return { stepOut: true, crisis: false, matched: m[0] };
  }
  return { stepOut: false, crisis: false, matched: null };
}

export function trainerName(): string {
  return process.env.NEXT_PUBLIC_TRAINER_NAME || "your clinical trainer";
}

export function trainerContact(): string {
  return process.env.NEXT_PUBLIC_TRAINER_CONTACT || "Clinical Trainer On Duty · Student Wellbeing & Debrief Support";
}

/** Fixed wording, never generated, so it is always safe and predictable. */
export function stepOutScript(crisis: boolean): string {
  const name = trainerName();
  if (crisis) {
    return (
      "I'm going to stop the role-play here. This is the training app speaking, not Margaret. " +
      "What you just said matters more than this exercise. Please talk to " +
      name +
      " or someone you trust right now. If you might act on these thoughts, contact your local emergency number or a crisis line straight away."
    );
  }
  return (
    "I'm pausing the simulation here and stepping out of Margaret's character. " +
    "Aged-care scenarios can bring up real feelings, and it's completely okay to take a break. " +
    "Please step away and check in with " +
    name +
    " or your student support contact before continuing."
  );
}
