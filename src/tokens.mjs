// Token estimate: ceil(cyrillicChars / 2.5 + otherChars / 3.5), chars counted as code points.
// Every number built from this is `estimated`, never `measured`.

const CYRILLIC = /\p{Script=Cyrillic}/u;

/** Number of Unicode code points (not UTF-16 units). */
export function charCount(text) {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

/** Estimated tokens. Integer arithmetic: cyr/2.5 + other/3.5 = (14*cyr + 10*other) / 35. */
export function estimateTokens(text) {
  let cyrillic = 0;
  let other = 0;
  for (const ch of text) {
    if (CYRILLIC.test(ch)) cyrillic++;
    else other++;
  }
  return Math.ceil((14 * cyrillic + 10 * other) / 35);
}
