// Catalogued findings from the facts `collect` gathers (src/scan.mjs), plus the candidates the model judges into
// PB1xx findings. The builders live in src/findings/*.mjs, one file per concern. Runtime imports: sibling modules only.
import { DEFAULT_ENFORCE, SEVERITIES } from './catalog.mjs';
import { ignoreMatcher } from './globs.mjs';
import { fingerprint, quote } from './findings/common.mjs';
import { loadingFindings } from './findings/loading.mjs';
import { pointerFindings } from './findings/pointers.mjs';
import { knowledgeFindings } from './findings/knowledge.mjs';
import { settingsFindings } from './findings/settings.mjs';
import { subdirectoryFindings } from './findings/subdirectory.mjs';
import { personalFindings } from './findings/personal.mjs';
import { ignoredFindings } from './findings/ignored.mjs';
import { charCount } from './tokens.mjs';
import { readText } from './files.mjs';

export { fingerprint };

/** Findings about the text of an instruction file. A generated file (Ruler, rulesync) gets none: its source is elsewhere. */
export const CONTENT_SMELLS = new Set(['PB001', 'PB002', 'PB004', 'PB005', 'PB007', 'PB008', 'PB011', 'PB014', 'PB021', 'PB023', 'PB024']);

const rank = (s) => SEVERITIES.indexOf(s);

/**
 * Deterministic findings for the facts in `core` (see `collect` in src/scan.mjs). Content smells on files listed in
 * `interop.generated` are dropped; so are findings whose fingerprint has a `keep` verdict in `config.verdicts`, and
 * findings of a smell a glob verdict (`smell` + `paths`) keeps, unless the team enforces that smell.
 * Identical findings reached from several start directories appear once. Sorted by severity, id, file, line.
 */
export function deterministicFindings(core, ctx = {}) {
  const config = ctx.config ?? core.config;
  const generated = new Set(core.interop?.generated ?? []);
  const keeps = (config.verdicts ?? []).filter((v) => v && v.decision === 'keep');
  const kept = new Set(keeps.filter((v) => typeof v.fingerprint === 'string').map((v) => v.fingerprint));
  // a glob verdict never silences a finding the team enforces
  const enforced = (id) => (config.checks?.[id] ?? (DEFAULT_ENFORCE.includes(id) ? 'enforce' : 'warn')) === 'enforce';
  const byGlob = keeps.filter((v) => typeof v.smell === 'string' && v.paths !== undefined && !enforced(v.smell))
    .map((v) => ({ smell: v.smell, match: ignoreMatcher(typeof v.paths === 'string' ? [v.paths] : v.paths) }));
  const keptByGlob = (f) => typeof f.file === 'string' && byGlob.some((g) => g.smell === f.id && g.match(f.file));
  const all = [...loadingFindings(core), ...pointerFindings(core), ...knowledgeFindings(core), ...settingsFindings(core), ...subdirectoryFindings(core), ...personalFindings(core), ...ignoredFindings(core)];
  const seen = new Set();
  const out = [];
  for (const f of all) {
    if (CONTENT_SMELLS.has(f.id) && generated.has(f.file)) continue;
    if (kept.has(f.fingerprint) || keptByGlob(f)) continue;
    const key = `${f.id}|${f.file}|${f.line}|${f.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out.sort(
    (a, b) =>
      rank(a.severity) - rank(b.severity) ||
      a.id.localeCompare(b.id) ||
      String(a.file).localeCompare(String(b.file)) ||
      (a.line ?? 0) - (b.line ?? 0),
  );
}

// A pointer line says when to read its target: a trigger word, an arrow, or a table row with a "When to read" cell.
const TRIGGER = /→|->|=>|\b(?:when|whenever|before|after|if|while|during|for|on)\b|коли|якщо|перед|після|під час|для/i;
const SECTION_MIN_CHARS = 2000;
// A table header cell that says when to read the row's file: "Read it when", "When", "Trigger", "Коли читати".
const TRIGGER_HEADER = /\bwhen\b|\btrigger|\bread (?:it )?(?:when|before|if)\b|коли|тригер/i;

/** True when line `line` (1-based) of `text` is a table row whose table has a header cell that says when to read. */
function inTriggerTable(text, line) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let i = line - 1;
  if (!lines[i]?.trim().startsWith('|')) return false;
  while (i > 0 && lines[i - 1].trim().startsWith('|')) i--;
  return lines[i].split('|').some((cell) => TRIGGER_HEADER.test(cell));
}

/** Sections (`#`..`###` headings) of a text with their 1-based start line and size. */
function sections(text) {
  const out = [];
  let cur = null;
  text.split('\n').forEach((line, i) => {
    const h = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      cur = { heading: h[2], line: i + 1, chars: 0 };
      out.push(cur);
    } else if (cur) cur.chars += charCount(line) + 1;
  });
  return out;
}

/**
 * Inputs for model judgement: `{id, file, line, detail}`. PB111 from config overlap, PB108 from pointer lines in
 * always-on files that give no trigger (a row of a table whose header says when to read gives one), PB106 from large sections of always-on files. Generated files are skipped.
 */
export function candidatesOf(core) {
  const out = [];
  for (const o of core.overlap) {
    out.push({ id: 'PB111', file: o.path, line: o.line, detail: `${quote(o.ruleText)} is already set by ${o.enforcedBy}` });
  }
  const blind = new Map(); // one candidate per line
  const raw = new Map();
  const rawText = (file) => {
    if (!raw.has(file)) raw.set(file, readText(core.root, file) ?? '');
    return raw.get(file);
  };
  for (const p of core.pointers) {
    if (!core.texts.get(p.file)?.alwaysOn || p.status === 'missing') continue;
    const isRow = p.lineText.trim().startsWith('|');
    const cells = isRow ? p.lineText.split('|').filter((c) => c.trim() !== '') : [];
    if (cells.length >= 3 || TRIGGER.test(p.lineText)) continue;
    if (isRow && inTriggerTable(rawText(p.file), p.line)) continue;
    const key = `${p.file}:${p.line}`;
    if (!blind.has(key)) blind.set(key, { file: p.file, line: p.line, targets: [], text: p.lineText });
    blind.get(key).targets.push(p.target);
  }
  for (const b of blind.values()) {
    out.push({ id: 'PB108', file: b.file, line: b.line, detail: `${b.targets.join(', ')} named without saying when to read: ${quote(b.text)}` });
  }
  for (const [file, { text, alwaysOn }] of core.texts) {
    if (!alwaysOn) continue;
    for (const s of sections(text)) {
      if (s.chars >= SECTION_MIN_CHARS) out.push({ id: 'PB106', file, line: s.line, detail: `section ${quote(s.heading)} (${s.chars.toLocaleString('en-US')} chars) loads in every session` });
    }
  }
  return out;
}
