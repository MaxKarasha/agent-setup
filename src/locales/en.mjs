// English phrase packs. Runtime imports: none.

/** Words that make a rule a safety rule: losing one to truncation matters most. */
export const safety = [
  /\bgit (commit|push|add|checkout|reset)\b/,
  /\bnever\b/i,
  /\bdo not\b/i,
  /\bprod(uction)?\b/i,
  /\b(secret|token|password)s?\b/i,
  /\b(delete|drop)\b/i,
  /--force\b/,
];

/** Phrases that tell the agent to read something before any work: the trigger is wider than the content. */
export const overBroad = [
  /before (editing|changing|touching) any (file|code)/i,
  /always read/i,
  /before (any|every) (change|edit|task)/i,
  /before planning/i,
];
