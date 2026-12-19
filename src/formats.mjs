// Output formats of `check`: text for a terminal, GitHub workflow annotations, GitLab Code Quality JSON and SARIF 2.1.0.
// Every string that comes from the repository or from the scan result passes through `safeText` (secrets redacted,
// control characters removed) before it is placed in the output. Runtime imports: sibling modules only.
import { CATALOG } from './catalog.mjs';
import { PACKAGE } from './package.mjs';
import { safeText } from './safe-text.mjs';

const oneLine = (s) => safeText(s, { oneLine: true });
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const withLine = (f) => (f.line ? `${oneLine(f.file)}:${f.line}` : oneLine(f.file));

export const SARIF_LEVEL = { critical: 'error', high: 'error', medium: 'warning', low: 'note' };
export const GITLAB_SEVERITY = { critical: 'blocker', high: 'major', medium: 'minor', low: 'info' };

/** The lines that close the text and GitHub output: counts, level, baseline. */
function summaryLines(r) {
  const out = [`agent-setup check: ${plural(r.errors.length, 'error')}, ${plural(r.warnings.length, 'warning')}, ${r.baselined} baselined.`];
  if (r.errors.length + r.warnings.length === 0) out.push('No new findings.');
  out.push(r.level === null ? 'Maturity level: not computed.' : `Maturity level: ${r.level} of 5.`);
  if (r.levelFailure) out.push(r.levelFailure.message);
  if (r.baseline) {
    const note = [`${r.baseline.file}: ${plural(r.baseline.entries, 'entry', 'entries')}${r.baseline.written ? ', written' : ''}`];
    if (r.pruned > 0) note.push(`${plural(r.pruned, 'entry', 'entries')} removed (stale or switched off)`);
    out.push(`Baseline ${note.join(', ')}.`);
  }
  if (r.stale > 0) out.push(`${plural(r.stale, 'baseline entry', 'baseline entries')} no longer ${r.stale === 1 ? 'matches' : 'match'} a finding: run again with --prune to remove ${r.stale === 1 ? 'it' : 'them'}.`);
  if (r.git === false) out.push('Note: this directory is not a git work tree (or git is not available), so findings that depend on which files git tracks, such as PB008 and PB018, count every file on disk.');
  if (r.errors.length > 0) out.push('To accept today\'s findings and fail only on new ones, run the same command with --update-baseline and commit the baseline file.');
  return out;
}

/** Plain text for a terminal or a CI log. */
export function formatText(r) {
  const lines = [];
  const rows = [...r.errors.map((f) => ['error', f]), ...r.warnings.map((f) => ['warning', f])];
  for (const [kind, f] of rows) {
    lines.push(`${kind.padEnd(7)} ${f.id}  ${String(f.severity).padEnd(8)}  ${f.file ? withLine(f) : '(repository)'}`);
    lines.push(`        ${oneLine(f.message)}`);
  }
  if (rows.length > 0) lines.push('');
  lines.push(...summaryLines(r));
  return `${lines.join('\n')}\n`;
}

// GitHub workflow commands: `%`, CR and LF are escaped in the message, and `:` and `,` in the properties as well.
const escapeData = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escapeProperty = (s) => escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

/** `::error file=…,line=…::PB0xx message` per finding (`::warning` for warnings), then the summary as plain lines. */
export function formatGithub(r) {
  const command = (kind, f) => {
    const props = [];
    if (f.file) props.push(`file=${escapeProperty(oneLine(f.file))}`);
    if (f.file && f.line) props.push(`line=${escapeProperty(String(f.line))}`);
    return `::${kind}${props.length ? ` ${props.join(',')}` : ''}::${escapeData(oneLine(`${f.id} ${f.message}`))}`;
  };
  const lines = [...r.errors.map((f) => command('error', f)), ...r.warnings.map((f) => command('warning', f))];
  if (r.levelFailure) lines.push(`::error::${escapeData(oneLine(r.levelFailure.message))}`);
  lines.push(...summaryLines(r));
  return `${lines.join('\n')}\n`;
}

/** GitLab Code Quality report: a JSON array of `{description, check_name, fingerprint, severity, location}`. */
export function formatGitlab(r) {
  const items = [...r.errors, ...r.warnings].map((f) => ({
    description: oneLine(`${f.id} ${f.message}`),
    check_name: f.id,
    fingerprint: f.fingerprint,
    severity: GITLAB_SEVERITY[f.severity] ?? 'minor',
    location: { path: f.file ? oneLine(f.file) : '.', lines: { begin: f.line ?? 1 } },
  }));
  return `${JSON.stringify(items, null, 2)}\n`;
}

/** SARIF 2.1.0: one rule per catalog id, one result per finding with the fingerprint as `partialFingerprints.agentSetup`. */
export function formatSarif(r) {
  const rules = CATALOG.map((c) => ({
    id: c.id,
    shortDescription: { text: c.name },
    fullDescription: { text: safeText(c.summary) },
    help: { text: safeText(c.fix) },
    defaultConfiguration: { level: SARIF_LEVEL[c.severity] ?? 'warning' },
  }));
  const index = new Map(rules.map((rule, i) => [rule.id, i]));
  const uri = (file) => oneLine(file).split('/').map(encodeURIComponent).join('/');
  const results = [...r.errors, ...r.warnings].map((f) => {
    const res = { ruleId: f.id };
    if (index.has(f.id)) res.ruleIndex = index.get(f.id);
    res.level = SARIF_LEVEL[f.severity] ?? 'warning';
    res.message = { text: oneLine(f.message) };
    if (f.file) {
      const physicalLocation = { artifactLocation: { uri: uri(f.file), uriBaseId: '%SRCROOT%' } };
      if (f.line) physicalLocation.region = { startLine: f.line };
      res.locations = [{ physicalLocation }];
    }
    res.partialFingerprints = { agentSetup: f.fingerprint };
    return res;
  });
  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{ tool: { driver: { name: PACKAGE.name, version: PACKAGE.version, informationUri: PACKAGE.homepage, rules } }, results }],
  };
  return `${JSON.stringify(sarif, null, 2)}\n`;
}
