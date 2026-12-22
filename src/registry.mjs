// The optional rule registry (`docs/rules/INDEX.md`): a Markdown table of rules with their source ADR and the
// check that enforces each one. This module parses the table and checks that the references hold.
// Runtime imports: node:* and sibling modules only.
import { readText } from './files.mjs';
import { hooksOf, readSettings } from './settings.mjs';
import { isInactiveStatus } from './adr.mjs';

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const SEPARATOR = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const COLUMNS = [
  ['id', /^(?:rule\s*)?(?:id|#|№)$/],
  ['rule', /rule|правило/],
  ['scope', /scope|applies to|область|охоплення|стосується|застосов/],
  ['tier', /tier|рівень/],
  ['enforcedBy', /enforce|check|перевірка|забезпеч/],
  ['source', /source|adr|джерело/],
  ['status', /^(?:status|статус)$/],
];
// Words people write in an "Enforced by" cell when no tool enforces the rule: not check names.
const PROSE_WORD = /^(?:manual|ci|tests?|code[- ]?review|ревʼю|рев'ю|рев’ю|людина|вручну)$/iu;
// `review` and `human` are valid even in backticks; the prose words only as bare cell text (a backticked `test` is a script name).
const ALWAYS_VALID = /^(?:review|human)$/i;
const EMPTY_CHECK = /^(?:-+|—|–|n\/a)$/i;

/** Cells of one table row; `\|` is a literal pipe. */
function cellsOf(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());
}

/**
 * Rows of the first table that has an ID column: {id, rule, scope, tier, enforcedBy, source, line}, `line` 1-based.
 * Columns are found by header name (any order). A row with the wrong number of cells is still returned and reported;
 * `idColumn` names the ID column of another index (a decision index calls it "ADR"); its rows also carry `status`.
 * A row without an id is reported and dropped. `errors` is {line, detail}[].
 */
export function parseRulesIndex(text, { idColumn = null } = {}) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  const rows = [];
  const errors = [];
  let fence = null;
  let found = false;
  for (let i = 0; i < lines.length; i++) {
    const f = FENCE.exec(lines[i]);
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len) fence = null;
      continue;
    }
    if (f) {
      fence = { char: f[1][0], len: f[1].length };
      continue;
    }
    if (!lines[i].includes('|') || !SEPARATOR.test(lines[i + 1] ?? '')) continue;
    const header = cellsOf(lines[i]).map((h) => h.toLowerCase().replace(/[*_`]/g, ''));
    const at = {};
    const own = idColumn === null ? -1 : header.findIndex((h) => idColumn.test(h.trim()));
    if (own !== -1) at.id = own;
    header.forEach((h, idx) => {
      if (idx === own) return;
      const col = COLUMNS.find(([name, re]) => at[name] === undefined && re.test(h));
      if (col) at[col[0]] = idx;
    });
    if (at.id === undefined) continue;
    found = true;
    let j = i + 2;
    for (; j < lines.length && lines[j].trim() !== '' && lines[j].includes('|'); j++) {
      const cells = cellsOf(lines[j]);
      const line = j + 1;
      if (cells.length !== header.length) errors.push({ line, detail: `expected ${header.length} columns, found ${cells.length}` });
      const cell = (name) => (at[name] === undefined ? '' : (cells[at[name]] ?? ''));
      const id = cell('id');
      if (id === '') {
        errors.push({ line, detail: 'row has no id' });
        continue;
      }
      rows.push({ id, rule: cell('rule'), scope: cell('scope'), tier: cell('tier'), enforcedBy: cell('enforcedBy'), source: cell('source'), ...(idColumn === null ? {} : { status: cell('status') }), line });
    }
    break;
  }
  if (!found) errors.push({ line: 1, detail: 'no table with an ID column found' });
  return { rows, errors };
}

// --- check names ---------------------------------------------------------------

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Check names written in an "Enforced by" cell: backticked tokens, else single words split on , ; + and "and" (minus prose words such as `manual`). */
export function checkNames(cell) {
  const quoted = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  const bare = quoted.length === 0;
  const raw = bare ? cell.split(/\s*(?:,|;|\+)\s*|\s+and\s+/i).filter((t) => !/\s/.test(t.trim())) : quoted;
  return raw
    .map((t) =>
      t
        .trim()
        .replace(/^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?/, '')
        .replace(/\s+--.*$/, '')
        .replace(/^\.\//, ''),
    )
    .filter((t) => t !== '' && !EMPTY_CHECK.test(t) && !(bare && PROSE_WORD.test(t)));
}

/** `.github/workflows/*`, `.gitlab-ci*` and `gitlab-ci/**` at the repository root. */
export function isCiFile(p) {
  const first = p.split('/')[0];
  return p.startsWith('.github/workflows/') || first.startsWith('.gitlab-ci') || (first === 'gitlab-ci' && p.includes('/'));
}

/** Where checks can live: package.json script names, and the text of scripts, CI files and shared hook commands. */
function checkSources(root, files) {
  const scriptNames = new Set();
  const text = [];
  const pkg = readText(root, 'package.json');
  if (pkg !== null) {
    try {
      const scripts = JSON.parse(pkg)?.scripts;
      if (scripts !== null && typeof scripts === 'object') {
        for (const [name, cmd] of Object.entries(scripts)) {
          scriptNames.add(name);
          if (typeof cmd === 'string') text.push(cmd);
        }
      }
    } catch {
      // an unparsable package.json offers no scripts
    }
  }
  for (const p of [...files.all].sort()) {
    if (!isCiFile(p)) continue;
    const t = readText(root, p);
    if (t !== null) text.push(t);
  }
  for (const h of hooksOf(readSettings(root, '').shared)) text.push(h.command);
  return { scriptNames, text: text.join('\n') };
}

/** A whole token: not part of a longer word, and not `lint` inside `lint:styles` or `x-lint`. */
const tokenRe = (name) => new RegExp(`(?<![\\w:.-])${escapeRe(name)}(?![\\w:-])`);

/**
 * Problems in a parsed registry: {code, id, line, detail}[] in file order.
 * - dup-id: an id used by an earlier row;
 * - missing-adr: a source `ADR-NNNN` that has no record (not reported when no ADRs were found at all);
 * - inactive-adr: a source ADR that is rejected, deprecated or superseded;
 * - missing-check: a named check that is not a package.json script, in a CI file, in a shared hook command or a file.
 *   `review` and `human` are always valid; free text with spaces is not read as a check name.
 */
export function validateRegistry(rows, { root, files, adr }) {
  const issues = [];
  const byNumber = new Map();
  for (const r of adr.records) {
    const n = parseInt(r.id.slice(4), 10);
    if (!byNumber.has(n)) byNumber.set(n, r);
  }
  const sources = checkSources(root, files);
  const firstLine = new Map();
  const isFound = (name) => sources.scriptNames.has(name) || files.all.has(name) || tokenRe(name).test(sources.text);

  for (const row of rows) {
    if (firstLine.has(row.id)) issues.push({ code: 'dup-id', id: row.id, line: row.line, detail: `${row.id} is already defined on line ${firstLine.get(row.id)}` });
    else firstLine.set(row.id, row.line);

    const seen = new Set();
    for (const m of row.source.matchAll(/\bADR[-\s]?(\d+)\b/gi)) {
      const n = parseInt(m[1], 10);
      if (seen.has(n)) continue;
      seen.add(n);
      const record = byNumber.get(n);
      const label = `ADR-${String(n).padStart(4, '0')}`;
      if (!record) {
        // no records at all: the ADRs may live somewhere that was not detected, so a missing reference proves nothing
        if (adr.records.length > 0) issues.push({ code: 'missing-adr', id: row.id, line: row.line, detail: `${label} has no record` });
      } else if (isInactiveStatus(record.status)) issues.push({ code: 'inactive-adr', id: row.id, line: row.line, detail: `${record.id} is ${record.status}` });
    }

    for (const name of checkNames(row.enforcedBy)) {
      if (ALWAYS_VALID.test(name) || isFound(name)) continue;
      issues.push({ code: 'missing-check', id: row.id, line: row.line, detail: `check "${name}" is not a package.json script, a CI step, a hook command or a file` });
    }
  }
  return issues;
}
