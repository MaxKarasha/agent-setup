// Text that is safe to show: secrets redacted, control characters removed. Every output that carries repository text
// (the HTML report, the CI check formats) goes through `safeText`. Runtime imports: sibling modules only.
import { redactSecretsStrict } from './settings.mjs';

/** C0 and C1 control characters (ESC included), except tab and newline: never printed from repository text. */
export const stripControls = (s) => String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
// A token prefix and its characters, then control characters, TAB or newlines, then more token characters: one token
// split in two. Joined before the second redaction, so neither half reaches the output.
const SPLIT_TOKEN = /((?<![A-Za-z0-9])(?:gh[pousr]_|github_pat_|figd_|sk-|xox[abpr]-|AKIA)[A-Za-z0-9_-]*)[\u0000-\u001f\u007f-\u009f]+(?=[A-Za-z0-9_-])/g;

/**
 * Text safe to show. Token halves split by control characters, TAB or newlines are joined first (redacting before the
 * join would mask a long first half and leave the tail bare); then redacted; control characters removed (with
 * `oneLine`, TAB, CR and LF become spaces); redacted again.
 */
export function safeText(s, { oneLine = false } = {}) {
  let t = String(s ?? '');
  for (let prev = null; prev !== t; ) {
    prev = t;
    t = t.replace(SPLIT_TOKEN, '$1');
  }
  t = redactSecretsStrict(t);
  if (oneLine) t = t.replace(/[\t\n\r]/g, ' ');
  return redactSecretsStrict(stripControls(t));
}
