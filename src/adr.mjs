// Architecture decision records, wherever a repository keeps them: one file per record in a decisions
// directory, or headed sections inside a larger document. Any common layout is healthy; this module only
// finds the records and reads their status. Runtime imports: node:* and sibling modules only.
import { basename, posix } from 'node:path';
import { readText } from './files.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { charCount } from './tokens.mjs';

const CANDIDATE_DIRS = ['docs/adr', 'doc/adr', 'docs/decisions', 'docs/architecture/decisions', 'adr'];
export const INDEX_NAMES = ['readme.md', 'index.md', 'decisions.md'];
const EMBEDDED_MIN = 3;
const INDEX_SHARE = 0.5;

const REJECTED_ALTERNATIVES = /alternatives|options considered|considered options|rejected options|other options|альтернатив|розглянуті варіанти|варіанти/i;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const STATUS_LINE = /^\s*(?:[-*>]\s+)?(?:status|статус)\s*:\s*(.+?)\s*$/i;
const STATUS_HEADING = /^#{1,6}\s*(?:status|статус)\s*:?\s*$/i;
const EMPHASIS = /\*\*|__/g;
// A bold label: the line starts with it (after a list marker) and it is followed by a colon or ends the line.
const BOLD_LABEL = /^\s*(?:[-*+]\s+)?(?:\*\*|__)(.+?)(?:\*\*|__)(.*)$/;

const normDir = (d) =>
  String(d ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/\/+$/, '');

const adrId = (digits) => `ADR-${String(parseInt(digits, 10)).padStart(4, '0')}`;

/** Lines outside fenced blocks: [{n: 1-based line number in the file, text}]. `offset` shifts the numbers (frontmatter). */
function proseLines(text, offset = 0) {
  const out = [];
  let fence = null;
  text.split('\n').forEach((line, i) => {
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len && line.slice(f[0].length).trim() === '') fence = null;
      return;
    }
    if (f && !(f[1][0] === '`' && line.slice(f[0].length).includes('`'))) {
      fence = { char: f[1][0], len: f[1].length };
      return;
    }
    out.push({ n: i + 1 + offset, text: line });
  });
  return out;
}

/** Status as written, or null: a `Status: x` / `**Status:** x` line, or the first lines under a `## Status` heading. */
function rawStatus(lines) {
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].text.replace(EMPHASIS, '');
    const m = STATUS_LINE.exec(text);
    if (m) return m[1];
    if (STATUS_HEADING.test(text)) {
      const under = [];
      for (let j = i + 1; j < lines.length && !HEADING.test(lines[j].text); j++) {
        const t = lines[j].text.replace(EMPHASIS, '').trim();
        if (t !== '') under.push(t);
      }
      // adr-tools keeps "Superseded by …" as a line of its own below the status
      return under.find((t) => /^(superseded|замінен|заміщен)/iu.test(t)) ?? under[0] ?? null;
    }
  }
  return null;
}

/** Lower-case English status for logic; the rest of a "superseded by" status is reduced to the record number. */
export function normaliseStatus(raw) {
  if (raw === null) return null;
  const s = raw.toLowerCase().replace(/[`*_]/g, '').trim();
  // "Accepted, superseded by 0005" is superseded: the later state wins, so this is checked before `accepted`.
  if (/^(rejected|відхилен\p{L}*)/u.test(s)) return 'rejected';
  if (/^(deprecated|застарі\p{L}*|скасован\p{L}*)/u.test(s)) return 'deprecated';
  if (/^(proposed|запропонован\p{L}*)/u.test(s)) return 'proposed';
  // A status that is exactly "superseded" / "replaced" (optionally "by …"), or says "superseded by <ADR number or link>"
  // after another word. "not superseded" and "replaced the legacy cache" stay as they are.
  const LINK = '(?:adr[-\\s]?|\\[\\s*(?:adr[-\\s]?)?)?(\\d+)';
  const by = new RegExp(`\\b(?:superseded|replaced)\\s+by\\s+${LINK}|(?:замінен\\p{L}*|заміщен\\p{L}*)\\s+(?:на\\s+|ким\\s+)?${LINK}`, 'u').exec(s);
  if (by) return `superseded by ${by[1] ?? by[2]}`;
  if (/^(?:superseded|replaced|замінен\p{L}*|заміщен\p{L}*)(?:\s+by\b.*)?$/u.test(s)) return 'superseded';
  if (/^(accepted|approved|прийнят\p{L}*|затверджен\p{L}*)/u.test(s)) return 'accepted';
  return s;
}

export const isInactiveStatus = (status) => typeof status === 'string' && /^(rejected|deprecated|superseded)/.test(status);

function hasRejectedAlternatives(lines) {
  return lines.some(({ text }) => {
    const h = HEADING.exec(text);
    if (h && REJECTED_ALTERNATIVES.test(h[2])) return true;
    const b = BOLD_LABEL.exec(text);
    if (b === null) return false;
    const rest = b[2].trim();
    return (rest === '' || rest.startsWith(':') || b[1].trimEnd().endsWith(':')) && REJECTED_ALTERNATIVES.test(b[1]);
  });
}

const cleanTitle = (s) =>
  s
    .replace(/^[\s:.)\-–—]+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .trim();

/** One record from a whole file, or null when no record number can be read from the file name or the title. */
function recordFromFile(root, path, adrHeading) {
  const text = readText(root, path);
  if (text === null) return null;
  const fm = parseFrontmatter(text);
  const offset = fm.data === null ? 0 : text.split('\n').length - fm.body.split('\n').length;
  const lines = proseLines(fm.data === null ? text : fm.body, offset);
  const heading = lines.map((l) => ({ n: l.n, h: /^#\s+(.*?)\s*#*\s*$/.exec(l.text) })).find((x) => x.h);
  const name = basename(path, '.md');
  if (/template/i.test(name)) return null;

  const isDated = /^\d{4}-\d{2}-\d{2}/.test(name);
  const titleNumber = /^(\d+)[.)]\s/.exec(heading?.h[1] ?? '')?.[1];
  let digits = titleNumber ?? (isDated ? undefined : /^(?:adr[-_ ]?)?(\d{1,4})(?:[-_ .]|$)/i.exec(name)?.[1]);
  let title = heading ? heading.h[1] : name.replace(/^(?:adr[-_ ]?)?\d+[-_ ]*/i, '').replace(/[-_]+/g, ' ');
  const inTitle = adrHeading.exec(heading ? `# ${heading.h[1]}` : '');
  if (inTitle) {
    digits ??= inTitle[1];
    title = inTitle[2];
  }
  if (digits === undefined) return null;

  const raw = fm.data !== null && typeof fm.data.status === 'string' ? fm.data.status : rawStatus(lines);
  return {
    record: {
      id: adrId(digits),
      title: cleanTitle(title),
      status: normaliseStatus(raw),
      path,
      line: heading ? heading.n : 1,
      hasRejectedAlternatives: hasRejectedAlternatives(lines),
    },
    raw,
  };
}

/** Records written as `### ADR-007 Title` sections: [{record, raw}] in document order. */
function recordsFromDocument(path, text, adrHeading) {
  const lines = proseLines(text);
  const starts = [];
  lines.forEach((l, idx) => {
    const m = adrHeading.exec(l.text);
    if (m) starts.push({ idx, level: /^#+/.exec(l.text)[0].length, digits: m[1], title: m[2] });
  });
  return starts.map((s) => {
    let end = lines.length;
    for (let j = s.idx + 1; j < lines.length; j++) {
      const h = HEADING.exec(lines[j].text);
      if (h && h[1].length <= s.level) {
        end = j;
        break;
      }
    }
    const section = lines.slice(s.idx + 1, end);
    const raw = rawStatus(section);
    return {
      record: {
        id: adrId(s.digits),
        title: cleanTitle(s.title),
        status: normaliseStatus(raw),
        path,
        line: lines[s.idx].n,
        hasRejectedAlternatives: hasRejectedAlternatives(section),
      },
      raw,
    };
  });
}

/** True when `text` mentions the record by id (ADR-0007, ADR 7) or, for a one-file record, by file name. */
function mentions(text, record, byFile) {
  const n = parseInt(record.id.slice(4), 10);
  if (new RegExp(`\\bADR[-\\s]?0*${n}\\b`, 'i').test(text)) return true;
  return byFile && text.includes(basename(record.path));
}

/**
 * ADRs of the repository.
 * - `locations`: directories that hold at least one record (candidates: docs/adr, doc/adr, docs/decisions,
 *   docs/architecture/decisions, adr, the `.adr-dir` target, `config.adrDirs`).
 * - `records`: one per record, from a file in a location or from a section of a larger document.
 *   `status` is lower-case English (`accepted`, `rejected`, `deprecated`, `proposed`, `superseded by 0003`, …) or null.
 * - `embedded`: documents outside the locations with at least 3 ADR headings.
 * - `statusVocab`: the distinct status texts as written.
 * - `decisionsView`: the file that lists the decisions for a reader, or null.
 */
export function detectAdrs(root, files, config, loc) {
  const adrHeading = new RegExp(loc.adrHeading.source); // single-line, no flags: stateless
  const dirs = [];
  const addDir = (d) => {
    const n = normDir(d);
    if (n !== '' && n !== '.' && !dirs.includes(n)) dirs.push(n);
  };
  CANDIDATE_DIRS.forEach(addDir);
  const adrDirFile = readText(root, '.adr-dir');
  if (adrDirFile !== null) addDir(adrDirFile.split('\n')[0]);
  (config.adrDirs ?? []).forEach(addDir);

  const all = [...files.all].sort();
  const claimed = new Set();
  const locations = [];
  const found = [];
  const dirOf = new Map(); // record path → location
  for (const dir of dirs) {
    let any = false;
    for (const path of all) {
      if (claimed.has(path) || !path.startsWith(`${dir}/`) || !path.endsWith('.md')) continue;
      const r = recordFromFile(root, path, adrHeading);
      if (r === null) continue;
      claimed.add(path);
      found.push(r);
      dirOf.set(path, dir);
      any = true;
    }
    if (any) locations.push(dir);
  }

  const embedded = [];
  for (const path of [...(files.git ? files.tracked : files.all)].sort()) {
    if (!path.endsWith('.md') || dirs.some((d) => path.startsWith(`${d}/`))) continue;
    const text = readText(root, path);
    if (text === null || !text.includes('ADR')) continue;
    const here = recordsFromDocument(path, text, adrHeading);
    if (here.length < EMBEDDED_MIN) continue;
    embedded.push({ path, count: here.length, chars: charCount(text) });
    found.push(...here);
  }

  const records = found.map((f) => f.record);
  const statusVocab = [...new Set(found.map((f) => f.raw).filter((r) => r !== null).map((r) => r.trim()))];
  return { locations, records, embedded, statusVocab, decisionsView: findDecisionsView(root, all, config, records, locations, dirOf) };
}

function findDecisionsView(root, all, config, records, locations, dirOf) {
  if (records.length === 0) return null;
  const rules = normDir(config.rulesIndex);
  if (rules !== '' && all.includes(rules)) {
    const text = readText(root, rules) ?? '';
    if (records.some((r) => mentions(text, r, dirOf.has(r.path)))) return rules;
  }
  for (const dir of locations) {
    const mine = records.filter((r) => dirOf.get(r.path) === dir);
    for (const path of all) {
      if (posix.dirname(path) !== dir || !INDEX_NAMES.includes(basename(path).toLowerCase())) continue;
      const text = readText(root, path) ?? '';
      const listed = mine.filter((r) => mentions(text, r, true)).length;
      if (mine.length > 0 && listed / mine.length >= INDEX_SHARE) return path;
    }
  }
  return null;
}
