// Phrase packs by language. Language-independent patterns live here, language packs in en.mjs / uk.mjs.
// Runtime imports: the packs only.
import * as en from './en.mjs';
import * as uk from './uk.mjs';

const PACKS = { en, uk };

// Not language-bound: ADR headings, placeholders and archive paths look the same in every locale.
const ADR_HEADING = /^#{1,4}\s*ADR[-\s]?(\d+)\b(.*)$/gm;
const PLACEHOLDER = /⚠️ TODO ⚠️|\bTODO\b|\bTBD\b|<fill[^>]*>/;
const ARCHIVE = /(^|\/)(archive|archived|handoffs?|old|deprecated)\/|\d{4}-\d{2}-\d{2}-[^/]*\.(md)$/i;

const copy = (re) => new RegExp(re.source, re.flags);

/**
 * Patterns for the named locales (config `locales`), merged in the order given.
 * Unknown names add nothing and are listed in `unknown`, so the caller can tell the user.
 * Every call returns fresh RegExp objects: `adrHeading` is global and therefore stateful.
 */
export function locales(names) {
  const overBroad = [];
  const safety = [];
  const unknown = [];
  for (const name of names ?? []) {
    const pack = PACKS[name];
    if (!pack) {
      unknown.push(name);
      continue;
    }
    overBroad.push(...pack.overBroad.map(copy));
    safety.push(...pack.safety.map(copy));
  }
  return {
    overBroad,
    safety,
    adrHeading: copy(ADR_HEADING),
    placeholder: copy(PLACEHOLDER),
    archive: copy(ARCHIVE),
    unknown,
  };
}
