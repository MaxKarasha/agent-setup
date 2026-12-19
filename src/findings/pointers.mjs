// Findings about references inside instruction files: over-broad triggers (PB005), broken and unshared targets
// (PB007, PB008), history behind an over-broad pointer (PB011), archives cited as current (PB023) and placeholders
// in always-on files (PB024). Precision over recall: uncertain matches carry lower confidence or are skipped.
// Runtime imports: node:* and sibling modules only.
import { isIgnored } from '../files.mjs';
import { isInactiveStatus } from '../adr.mjs';
import { ignoreMatcher } from '../globs.mjs';
import { placeholders } from '../pointers.mjs';
import { finding, fmt, quote, underBuildDir } from './common.mjs';

const OVER_BROAD_MIN_CHARS = 10000;
// A line that already calls the target history is not citing it as current.
const HISTORY_WORDS = /\b(?:superseded|archived?|history|historical|previously|formerly|legacy|old|background|replaced)\b|історі|архів|застар|замінен/i;
const PLACEHOLDER = String.raw`(?:⚠️ TODO ⚠️|TODO|TBD|<fill[^>]*>)`;
// Only punctuation may follow a placeholder that ends the line.
const LINE_END = String.raw`[\s.,:;!?…)]*$`;
// A placeholder that starts the line (after an optional list marker or checkbox) and either ends it or labels the rest
// ("TBD: deployment notes"). "TODO comments need a ticket link" is a rule about placeholders, not one.
const PLACEHOLDER_AT_START = new RegExp(String.raw`^(?:[-*+]\s+|\d+[.)]\s+)?(?:\[[ xX]\]\s+)?${PLACEHOLDER}(?:${LINE_END}|\s*[:—–-]\s)`);
// A placeholder after a colon that ends the line ("Deploy: TODO"); "Release notes: TODO after v2." is prose.
const PLACEHOLDER_AFTER_COLON = new RegExp(String.raw`:\s*${PLACEHOLDER}${LINE_END}`);
// Claude Code's personal files: guidance may name them ("put overrides in CLAUDE.local.md") without them existing or being shared.
const PERSONAL_FILE = /(?:^|\/)(?:CLAUDE\.local\.md|\.claude\/settings\.local\.json)$/;
const CODE_SPAN = /(`+)(.+?)\1(?!`)/g;

const isBare = (target) => !target.replace(/^\.\//, '').includes('/');

function adrIndex(adr) {
  const records = new Map(adr.records.filter((r) => !adr.embedded.some((e) => e.path === r.path)).map((r) => [r.path, r]));
  const embedded = new Set(adr.embedded.map((e) => e.path));
  const underLocation = (path) => adr.locations.some((l) => path === l || path.startsWith(`${l}/`));
  return { records, embedded, underLocation };
}

export function pointerFindings(core) {
  const out = [];
  const adr = adrIndex(core.adr);
  // The repository excluded these paths from the scan itself (`.agent-setup.json` `ignore`), so the scan cannot tell
  // whether a target there is tracked or exists: no broken or unshared pointer is reported for them.
  const ignoredByConfig = ignoreMatcher(core.config?.ignore);
  for (const p of core.pointers) {
    const at = `${p.file}:${p.line}`;
    const evidence = `${at}: ${quote(p.lineText)}`;

    if (PERSONAL_FILE.test(p.path ?? p.target)) continue;
    if ((p.status === 'missing' || p.status === 'unshared') && p.path !== null && ignoredByConfig(p.path)) continue;

    if (p.status === 'missing') {
      const low = isBare(p.target) || underBuildDir(p.path) || (core.files.git && p.path && isIgnored(core.root, p.path));
      out.push(finding('PB007', {
        key: p.target,
        file: p.file,
        line: p.line,
        message: `${p.file} points to ${p.target}, which does not exist in the repository.`,
        evidence,
        confidence: low ? 'low' : 'high',
      }));
      continue;
    }

    if (p.status === 'unshared' && !underBuildDir(p.path)) {
      const ignored = isIgnored(core.root, p.path);
      out.push(finding('PB008', {
        key: p.target,
        file: p.file,
        line: p.line,
        message: `${p.file} points to ${p.target}, which exists only on this machine (${ignored ? 'gitignored' : 'untracked'}): teammates, CI and a fresh clone do not have it.`,
        evidence,
        // untracked: probably never committed (high). gitignored: kept local on purpose, perhaps made by a setup step (low).
        confidence: isBare(p.target) || ignored ? 'low' : 'high',
      }));
    }

    if (p.overBroad && p.targetChars !== null && p.targetChars > OVER_BROAD_MIN_CHARS) {
      out.push(finding('PB005', {
        key: p.target,
        file: p.file,
        line: p.line,
        message: `${p.file} sends the agent to ${p.target} (${fmt(p.targetChars)} chars, ${fmt(p.targetTokens)} estimated tokens) on a trigger that fires for almost any work.`,
        evidence,
        tokens: p.targetTokens,
      }));
    }

    if (p.overBroad && p.path !== null && (adr.records.has(p.path) || adr.embedded.has(p.path) || adr.underLocation(p.path))) {
      const tokens = p.targetTokens ?? 0;
      out.push(finding('PB011', {
        key: `pointer:${p.target}`,
        file: p.file,
        line: p.line,
        message: `${p.file} sends the agent to decision history (${p.target}) on a trigger that fires for almost any work.`,
        evidence,
        tokens: p.targetTokens,
        severity: tokens >= 1000 ? 'high' : 'medium',
      }));
    }

    if (HISTORY_WORDS.test(p.lineText)) continue;
    const record = p.path !== null ? adr.records.get(p.path) : undefined;
    if (record && isInactiveStatus(record.status)) {
      out.push(finding('PB023', {
        key: `record:${p.target}`,
        file: p.file,
        line: p.line,
        message: `${p.file} cites ${record.id} (${p.target}) as current, but its status is ${record.status}.`,
        evidence,
      }));
    } else if (p.archive !== null) {
      out.push(finding('PB023', {
        key: p.target,
        file: p.file,
        line: p.line,
        message: p.archive === 'dir'
          ? `${p.file} cites ${p.target} as current, but it lives in an archive or hand-off location.`
          : `${p.file} cites ${p.target} as current, but the file name is dated, which usually marks a plan or hand-off of its day.`,
        evidence,
        confidence: p.archive === 'dir' ? 'medium' : 'low',
      }));
    }
  }

  for (const [file, { text, alwaysOn }] of core.texts) {
    if (!alwaysOn) continue;
    const seen = new Map(); // identical placeholder lines in one file are told apart by their order
    for (const ph of placeholders(text, core.loc)) {
      const visible = ph.text.replace(CODE_SPAN, (m) => ' '.repeat(m.length)).trim();
      if (!PLACEHOLDER_AT_START.test(visible) && !PLACEHOLDER_AFTER_COLON.test(visible)) continue;
      const n = seen.get(ph.text) ?? 0;
      seen.set(ph.text, n + 1);
      out.push(finding('PB024', {
        key: `${ph.text}#${n}`,
        file,
        line: ph.line,
        message: `${file} loads at every session start with an unfilled placeholder: ${quote(ph.text)}.`,
        evidence: `${file}:${ph.line}: ${quote(ph.text)}`,
      }));
    }
  }
  return out;
}
