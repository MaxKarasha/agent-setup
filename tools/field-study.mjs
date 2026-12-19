#!/usr/bin/env node
// Aggregate a folder of `agent-setup scan` JSON files (one per repository) into counts and distributions.
// Usage: node tools/field-study.mjs <scans-dir> [--json]
// Prints markdown tables on stdout (or one JSON object with --json). It reads only the scan files and never
// prints a file name, a repository name, a finding message or evidence: only counts, shares and quantiles.
// Runtime imports: node:* only.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const dir = args.find((a) => !a.startsWith('--'));
if (!dir) {
  console.error('usage: field-study.mjs <scans-dir> [--json]');
  process.exit(2);
}

const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
const scans = files.map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
const n = scans.length;
if (n === 0) {
  console.error('no scan files in ' + dir);
  process.exit(2);
}

/** Nearest-rank quantile of a numeric list; null for an empty list. */
function quantile(list, q) {
  if (list.length === 0) return null;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(q * s.length) - 1)];
}
const median = (l) => (l.length === 0 ? null : (() => { const s = [...l].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; })());
const pct = (k, d = n) => (d === 0 ? 'n/a' : (100 * k / d).toFixed(1) + '%');
const rootOf = (s) => s.startDirs.find((d) => d.dir === '.' || d.dir === '') || s.startDirs[0];

// --- per finding id ---
const ids = new Map();
for (const s of scans) {
  const per = new Map();
  for (const f of s.findings) per.set(f.id, (per.get(f.id) || 0) + 1);
  for (const [id, c] of per) { if (!ids.has(id)) ids.set(id, []); ids.get(id).push(c); }
}
// Every deterministic id PB001..PB028 is listed, also with 0 repos; ids outside that range appear only when found.
for (let i = 1; i <= 28; i++) { const id = 'PB' + String(i).padStart(3, '0'); if (!ids.has(id)) ids.set(id, []); }
const findingRows = [...ids.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([id, counts]) => ({
  id, repos: counts.length, share: counts.length / n, medianAllRepos: median([...counts, ...new Array(n - counts.length).fill(0)]), medianPerAffected: median(counts), maxPerRepo: counts.length ? Math.max(...counts) : 0, total: counts.reduce((a, b) => a + b, 0),
}));
const withAny = scans.filter((s) => s.findings.length > 0).length;

// --- start directories and always-on tokens at the root ---
const startCounts = scans.map((s) => s.startDirs.length);
const nested = scans.filter((s) => s.startDirs.some((d) => d.dir !== '.' && d.dir !== ''));
const rootTokens = scans.map((s) => rootOf(s)?.total?.tokens ?? 0);
const rootTokensWithClaudeMd = scans.filter((s) => (rootOf(s)?.startup || []).some((e) => e.path === 'CLAUDE.md' || e.path === '.claude/CLAUDE.md')).map((s) => rootOf(s).total.tokens);
const overBudget = scans.filter((s) => rootOf(s)?.budget?.over).length;
const classes = {};
for (const s of scans) classes[s.profile.class] = (classes[s.profile.class] || 0) + 1;

// --- preconditions of PB027 / PB028 ---
const has = (s, id) => s.findings.some((f) => f.id === id);
// PB027 needs shared deny rules or shared hook events at the root, and a start directory below the root.
const rootGuardrails = (s) => (s.settings?.shared?.denyCount || 0) > 0 || s.hooks.some((h) => (h.startDir === '' || h.startDir === '.') && h.source === 'shared');
// PB028 needs an ancestor memory file with @imports and a start directory below the root; the scan lists the imports of the root start.
const rootImports = (s) => (rootOf(s)?.startup || []).some((e) => e.reason === 'import' && /(^|\/)(\.claude\/)?CLAUDE\.md$/.test(e.importedBy || ''));
const nestedGuard = nested.filter(rootGuardrails);
const nestedImp = nested.filter(rootImports);
// The basename of the lost import of a PB028 finding ("<file>: <import>; start directory <dir>"); only a boolean leaves this script.
const lostImportName = (f) => { const m = /: (.+?); start directory/.exec(String(f.evidence || '')); return m ? m[1].split('/').pop() : null; };
const pb028Repos = scans.filter((s) => has(s, 'PB028'));
// Subtypes of one id, counted as repositories with at least one finding of that kind. Only booleans leave this script.
const repoWith = (pred) => scans.filter((s) => s.findings.some(pred)).length;
const subtypes = {
  pb028Bridge: repoWith((f) => f.id === 'PB028' && /is a bridge to AGENTS\.md/.test(f.message)),
  pb027High: repoWith((f) => f.id === 'PB027' && f.severity === 'high'),
  pb027Low: repoWith((f) => f.id === 'PB027' && f.severity === 'low'),
  pb007High: repoWith((f) => f.id === 'PB007' && f.confidence === 'high'),
  pb007Medium: repoWith((f) => f.id === 'PB007' && f.confidence === 'medium'),
  pb007Low: repoWith((f) => f.id === 'PB007' && f.confidence === 'low'),
  pb003Medium: repoWith((f) => f.id === 'PB003' && f.severity === 'medium'),
  pb003HighOrCritical: repoWith((f) => f.id === 'PB003' && (f.severity === 'high' || f.severity === 'critical')),
};
const pb028AgentsMd = pb028Repos.filter((s) => s.findings.filter((f) => f.id === 'PB028').every((f) => lostImportName(f) === 'AGENTS.md')).length;
// PB001 on a target other than AGENTS.md ("<file>:<line>: @x → <target>, N chars, hop h"); an `@AGENTS.md` bridge imports the instruction file itself.
const importTarget = (f) => { const m = /→ (.+?), [\d,]+ chars/.exec(String(f.evidence || '')); return m ? m[1].split('/').pop() : null; };
const pb001Repos = scans.filter((s) => has(s, 'PB001'));
const pb001OtherThanAgents = pb001Repos.filter((s) => s.findings.some((f) => f.id === 'PB001' && importTarget(f) !== 'AGENTS.md')).length;
const inter = (a, b) => a.filter((x) => b.includes(x));

// --- what the sample ships ---
const shipsRootClaudeMd = scans.filter((s) => (rootOf(s)?.startup || []).some((e) => e.path === 'CLAUDE.md' || e.path === '.claude/CLAUDE.md')).length;
const memoryImports = (s) => (rootOf(s)?.startup || []).filter((e) => e.reason === 'import' && /^(\.claude\/)?CLAUDE\.md$/.test(e.importedBy || ''));
const rootWithImports = scans.filter((s) => memoryImports(s).length > 0).length;
const rootImportsAgentsMd = scans.filter((s) => memoryImports(s).some((e) => e.path === 'AGENTS.md')).length;
const sharedSettings = scans.filter((s) => s.settings?.shared?.present).length;
const withHooks = scans.filter((s) => s.hooks.length > 0).length;
const withSkills = scans.filter((s) => s.skills.length > 0).length;
const withPathRules = scans.filter((s) => s.startDirs.some((d) => d.pathRules?.length > 0)).length;

const sev = {};
for (const s of scans) for (const f of s.findings) sev[f.severity] = (sev[f.severity] || 0) + 1;
const sevRepos = {};
for (const sv of Object.keys(sev)) sevRepos[sv] = scans.filter((s) => s.findings.some((f) => f.severity === sv)).length;

const result = {
  n,
  withAnyFinding: withAny,
  findings: findingRows,
  startDirs: { median: median(startCounts), p90: quantile(startCounts, 0.9), max: Math.max(...startCounts), reposWithNested: nested.length, nestedShare: nested.length / n, nestedCountMedian: median(nested.map((s) => s.startDirs.length - 1)) },
  rootAlwaysOnTokens: { median: median(rootTokens), p90: quantile(rootTokens, 0.9), max: Math.max(...rootTokens), medianWithRootClaudeMd: median(rootTokensWithClaudeMd), p90WithRootClaudeMd: quantile(rootTokensWithClaudeMd, 0.9), overBudget },
  classes,
  nestedPreconditions: {
    nested: nested.length,
    pb027: { precondition: nestedGuard.length, hit: nestedGuard.filter((s) => has(s, 'PB027')).length, hitAmongAllNested: nested.filter((s) => has(s, 'PB027')).length },
    pb028: { precondition: nestedImp.length, hit: nestedImp.filter((s) => has(s, 'PB028')).length, hitAmongAllNested: nested.filter((s) => has(s, 'PB028')).length },
    pb028OnlyAgentsMd: pb028AgentsMd,
    either: nested.filter((s) => has(s, 'PB027') || has(s, 'PB028')).length,
    both: nested.filter((s) => has(s, 'PB027') && has(s, 'PB028')).length,
    preconditionBoth: inter(nestedGuard, nestedImp).length,
    pb027OutsideNested: scans.filter((s) => has(s, 'PB027') && !nested.includes(s)).length,
    pb028OutsideNested: scans.filter((s) => has(s, 'PB028') && !nested.includes(s)).length,
  },
  subtypes,
  pb001: { repos: pb001Repos.length, withTargetOtherThanAgentsMd: pb001OtherThanAgents },
  ships: { rootClaudeMd: shipsRootClaudeMd, rootWithImports, rootImportsAgentsMd, sharedSettings, withHooks, withSkills, withPathRules },
  severity: { findings: sev, repos: sevRepos },
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

const out = [];
const row = (...c) => out.push('| ' + c.join(' | ') + ' |');
out.push(`Scans: ${n}. Repositories with at least one deterministic finding: ${withAny} (${pct(withAny)}).`, '');
out.push('### Findings per id', '');
row('Id', 'Repos with ≥1', 'Share', 'Median per repo (all)', 'Median per affected repo', 'Max per repo', 'Findings total');
row('---', '---:', '---:', '---:', '---:', '---:', '---:');
for (const r of findingRows) row(r.id, r.repos, pct(r.repos), r.medianAllRepos, r.medianPerAffected ?? '–', r.maxPerRepo, r.total);
out.push('', '### Start directories', '');
row('Measure', 'Value');
row('---', '---:');
row('Start directories per repo, median / p90 / max', `${result.startDirs.median} / ${result.startDirs.p90} / ${result.startDirs.max}`);
row('Repos with a nested start directory (own `CLAUDE.md` below the root)', `${nested.length} (${pct(nested.length)})`);
row('Nested start directories per such repo, median', result.startDirs.nestedCountMedian);
out.push('', '### Always-on tokens at the root start (estimated)', '');
row('Population', 'Median', 'p90', 'Max');
row('---', '---:', '---:', '---:');
row('All repos', result.rootAlwaysOnTokens.median, result.rootAlwaysOnTokens.p90, result.rootAlwaysOnTokens.max);
row('Repos with a root `CLAUDE.md`', result.rootAlwaysOnTokens.medianWithRootClaudeMd, result.rootAlwaysOnTokens.p90WithRootClaudeMd, '');
out.push('', `Repos over their budget class at the root (PB018): ${overBudget} (${pct(overBudget)}).`);
out.push('', '### Complexity class', '');
row('Class', 'Repos');
row('---', '---:');
for (const c of Object.keys(classes).sort()) row(c, `${classes[c]} (${pct(classes[c])})`);
out.push('', '### Subdirectory findings among repos with nested `CLAUDE.md`', '');
const p = result.nestedPreconditions;
row('Measure', 'Repos');
row('---', '---:');
row('Repos with a nested start directory', p.nested);
row('… of which the root has shared deny rules or hooks (PB027 can fire)', p.pb027.precondition);
row('… of which PB027 fired', `${p.pb027.hit} of ${p.pb027.precondition} (${pct(p.pb027.hit, p.pb027.precondition)})`);
row('… of which a root memory file has `@imports` (PB028 can fire)', p.pb028.precondition);
row('… of which PB028 fired', `${p.pb028.hit} of ${p.pb028.precondition} (${pct(p.pb028.hit, p.pb028.precondition)})`);
row('PB027 or PB028 among all nested repos', `${p.either} of ${p.nested} (${pct(p.either, p.nested)})`);
row('PB028 repos whose every lost import is `AGENTS.md`', `${p.pb028OnlyAgentsMd} of ${pb028Repos.length}`);
row('Both PB027 and PB028', p.both);
row('PB027 / PB028 in repos without a nested start directory (should be 0)', `${p.pb027OutsideNested} / ${p.pb028OutsideNested}`);
out.push('', `PB001 (eager import): ${pb001Repos.length} repos; ${pb001OtherThanAgents} of them import a file other than \`AGENTS.md\` (the rest only bridge \`CLAUDE.md\` to \`AGENTS.md\`).`);
out.push('', '### Subtypes (repos with at least one)', '');
row('Subtype', 'Repos');
row('---', '---:');
row('PB028 where the importing file is a bridge to `AGENTS.md` (high)', `${subtypes.pb028Bridge} (${pct(subtypes.pb028Bridge)})`);
row('PB027 that loses a deny rule or a blocking hook (high)', `${subtypes.pb027High} (${pct(subtypes.pb027High)})`);
row('PB027 that loses only other hooks (low)', `${subtypes.pb027Low} (${pct(subtypes.pb027Low)})`);
row('PB007 with high confidence', `${subtypes.pb007High} (${pct(subtypes.pb007High)})`);
row('PB007 with medium confidence', `${subtypes.pb007Medium} (${pct(subtypes.pb007Medium)})`);
row('PB007 with low confidence', `${subtypes.pb007Low} (${pct(subtypes.pb007Low)})`);
row('PB003 at medium severity (200K window only)', `${subtypes.pb003Medium} (${pct(subtypes.pb003Medium)})`);
row('PB003 at high or critical severity', `${subtypes.pb003HighOrCritical} (${pct(subtypes.pb003HighOrCritical)})`);
out.push('', '### What the sample ships', '');
row('Measure', 'Repos');
row('---', '---:');
row('Root `CLAUDE.md`', `${shipsRootClaudeMd} (${pct(shipsRootClaudeMd)})`);
row('Root `CLAUDE.md` with `@imports`', `${rootWithImports} (${pct(rootWithImports)})`);
row('Root `CLAUDE.md` importing `AGENTS.md`', `${rootImportsAgentsMd} (${pct(rootImportsAgentsMd)})`);
row('Shared `.claude/settings.json`', `${sharedSettings} (${pct(sharedSettings)})`);
row('SessionStart or other hook entries', `${withHooks} (${pct(withHooks)})`);
row('Skills', `${withSkills} (${pct(withSkills)})`);
row('Path rules (`.claude/rules` with `paths`)', `${withPathRules} (${pct(withPathRules)})`);
out.push('', '### Findings by severity', '');
row('Severity', 'Findings', 'Repos with ≥1');
row('---', '---:', '---:');
for (const s of ['critical', 'high', 'medium', 'low']) if (sev[s]) row(s, sev[s], `${sevRepos[s]} (${pct(sevRepos[s])})`);
console.log(out.join('\n'));
