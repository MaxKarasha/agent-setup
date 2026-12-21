#!/usr/bin/env node
// agent-setup command line. `scan`, `explain`, `check`, `sessions` and `version` read the repository and never write into it, except the
// `--out` and `--html` files the user names, and the baseline of `check --update-baseline` or `--prune`. With `--html` one compact history file (the trend of the report) goes to
// the user's cache (`$AGENT_SETUP_CACHE_DIR`, `$XDG_CACHE_HOME/agent-setup`, `~/.cache/agent-setup`, or
// `%LOCALAPPDATA%\agent-setup`), never into the repository. With no command it runs `scan . --html agent-setup-report.html`.
// `backup` and `revert` write only under `.agent-setup/` and, on a revert, the files they restore.
// Exit codes: 0 done, 1 unexpected failure (or a failed `check`, or a report with errors), 2 usage, configuration or input file error.
// Runtime imports: node:* and ../src only.
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { CONFIG_FILE, ConfigError, loadConfig } from '../src/config.mjs';
import { loadPricing } from '../src/cost.mjs';
import { appendHistory, historyRecord, readHistory, renderHtml, stripControls } from '../src/html-report.mjs';
import { renderSummary } from '../src/summary.mjs';
import { REPORT_FILE, scan, VERSION } from '../src/scan.mjs';
import { explain } from '../src/explain.mjs';
import { isScanResult, validateReport } from '../src/report.mjs';
import { runCheck } from '../src/check-cli.mjs';
import { SEVERITIES } from '../src/catalog.mjs';
import { fmt } from '../src/findings/common.mjs';
import { formatSummary, HOOK_COPY, measureStatus, MeasureError, startMeasure, stopMeasure, STATE_FILE, WORK_DIR } from '../src/measure.mjs';
import { calibrate, CalibrateError, DEFAULT_MODEL, NO_FILES, NO_KEY, pickSamples } from '../src/calibrate.mjs';
import { factsNotice } from '../src/claude-version.mjs';
import { runVerify } from '../src/verify-cli.mjs';
import { safeText } from '../src/safe-text.mjs';
import { DEFAULT_MAX_SESSIONS, extractSessions } from '../src/sessions.mjs';
import { backup, BACKUP_DIR, BackupError, recordApplied, revert } from '../src/backup.mjs';

const USAGE = `agent-setup ${VERSION}: audit how a repository's Claude Code instructions load into context.

Usage:
  agent-setup
      Same as "agent-setup scan . --html agent-setup-report.html": a one-page HTML report and a short summary.
  agent-setup scan [root] [--out file] [--html file] [--run-hooks] [--start dir]... [--area dir]
      Scan a repository (default: the current directory) and print the JSON result, or write it to --out.
      --html file  write the executive HTML report and print a summary instead of the JSON; one history
                   file for the report's trend goes to the user cache (~/.cache/agent-setup), not the repo
      --run-hooks  run the SessionStart hooks of .claude/settings.json to measure their output
                   (this executes commands from the repository: pass it only if you trust them)
      --start dir  start directory to model (repeatable); default: the root and every directory with a CLAUDE.md
                   outside a template folder (templates/, scaffold/ … whose CLAUDE.md imports a missing file)
      --area dir   scan one area only: its start directory and the findings inside it
      --home dir   read the personal layer (~/.claude) from dir instead of the home directory
  agent-setup explain <dir|file> [--root dir] [--start dir] [--json] [--home dir]
      What loads for a session started in <dir>, or what touching <file> adds to a session started in --start
      (default: the root). <dir|file> is relative to --root (default: the current directory).
  agent-setup check [root] [--update-baseline] [--prune] [--min-level n] [--format text|github|gitlab|sarif] [--out file]
      The CI gate: exit 1 on a new enforced finding (or a maturity level below n), no model involved.
      Run "agent-setup check --help" for the flags; ci/ holds copy-paste snippets for GitHub Actions and GitLab CI.
  agent-setup validate-report <report.json> [--scan <scan.json>]
      Check an audit report (.agent-setup/report.json): every finding has evidence, a conclusion, a proposal, an effect,
      a cost, alternatives including "do nothing", and a confidence. With --scan, every scan finding must be covered.
      One error per line on stdout; exit 0 valid, 1 errors, 2 a file is missing or not JSON.
  agent-setup measure start|stop|status [root]
      Measure what real sessions load: "start" adds an InstructionsLoaded hook to .claude/settings.local.json and logs every
      loaded instruction file to .agent-setup/loads.jsonl (add .agent-setup/ to .gitignore); work in new sessions, then
      "stop" removes exactly that hook and prints the summary. These are the only writes into the repository, and only
      on an explicit start or stop. Loads are measured; token numbers are estimated.
  agent-setup calibrate [root]
      Compare the estimate with the token count of the Anthropic API on the repository's CLAUDE.md, AGENTS.md and
      .claude/rules files. Needs ANTHROPIC_API_KEY; sends the text of those files to the API (known token formats and
      values of keys such as password, secret, token, api_key, private_key are masked; other secrets may not be) and
      prints the ratio (model: $AGENT_SETUP_MODEL, default ${DEFAULT_MODEL}).
  agent-setup verify [--model haiku] [--yes] [--write] [--keep] [--root dir]
      Re-measure the loading facts the scanner relies on, on your installed Claude Code: a few headless "claude -p"
      sessions on a synthetic repository in the user cache (a few cents on haiku, on your login; it asks first, needs
      --yes outside a terminal or in CI). For a scheduled CI job with an API key: ci/github-actions-verify.yml,
      ci/gitlab-ci-verify.yml. Prints probe, expected, observed, match; exit 0 all match, 1 a difference, 2 an error
      or cancelled. --write stores the observed facts and the version in .agent-setup.json. See "verify --help".
  agent-setup sessions [root] [--since YYYY-MM-DD] [--max ${DEFAULT_MAX_SESSIONS}] [--out file] [--home dir]
      What agents actually did in this repository: the Bash commands and the Edit/Write/MultiEdit changes recorded in your
      local Claude Code transcripts (~/.claude/projects), for sessions started at the root or below it, with the number
      of sessions per start directory. Prints JSON, or writes it to --out. Never prints prose or tool
      results; known token formats and values of keys such as password, secret, token, api_key, private_key are
      masked; other secrets may not be. --since keeps sessions modified on or after that day; --max keeps the newest
      sessions.
  agent-setup backup <file>... [--root dir]
      Before an apply: copy the named files (paths relative to --root, default: the current directory) to
      .agent-setup/backups/<id>/ with a manifest of SHA-256 hashes, and print the id. A file that does not exist yet is
      recorded as such. Writes only under .agent-setup/ (add it to .gitignore; this tool does not edit it).
  agent-setup backup --applied <id> [--root dir]
      After the apply: record the hashes of the files as they are now, so a revert can tell a hand edit from the apply.
  agent-setup revert <id> [--root dir] [--force]
      Restore the files of backup <id>; a file created by the apply is deleted. A file changed by hand since the apply is
      skipped and reported (exit 1); --force restores everything, also when the apply was not recorded, and reverts
      an id that was already reverted.
  agent-setup paths
      Print, as JSON, where this installed copy keeps the files a team copies into its repository: the single-file CI
      check (dist/agent-setup-check.mjs), the CI snippets in ci/ and the JSON schemas. Writes nothing.
  agent-setup version
      Print the version.

All token numbers are estimated.`;

class UsageError extends Error {}
/** A file the user named cannot be used as input (missing, unreadable, not JSON). */
class InputError extends Error {}
/** A file the user asked for cannot be written (no permission, read-only disk …). */
class WriteError extends Error {}

// Entries whose text reaches the model (a truncated entry counts with what is delivered).
const DELIVERED = new Set(['ok', 'personal', 'external', 'truncated']);

function parse(args, options) {
  try {
    return parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (e) {
    throw new UsageError(e.message);
  }
}

function requireDir(path, what) {
  let st;
  try {
    st = statSync(path);
  } catch {
    throw new UsageError(`${what} ${path} does not exist`);
  }
  if (!st.isDirectory()) throw new UsageError(`${what} ${path} is not a directory`);
}

/**
 * `value` (a directory or file named relative to `root`) checked to lie inside the root: a UsageError names `flag` when it
 * does not. An absolute path inside the root becomes a POSIX path relative to it; a relative one is returned as given.
 */
function insideRootArg(root, value, flag) {
  const rel = relative(root, resolve(root, value));
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new UsageError(`${flag} ${stripControls(value)} lies outside the root`);
  return isAbsolute(value) ? rel.split(sep).join('/') || '.' : value;
}

function cmdScan(args, out) {
  const { values, positionals } = parse(args, {
    out: { type: 'string' },
    html: { type: 'string' },
    'run-hooks': { type: 'boolean', default: false },
    start: { type: 'string', multiple: true },
    area: { type: 'string' },
    home: { type: 'string' },
  });
  // Every argument is checked before anything is scanned or written.
  if (positionals.length > 1) throw new UsageError(`scan takes one root, got ${positionals.length}`);
  for (const flag of ['out', 'html']) if (values[flag] === '') throw new UsageError(`--${flag} needs a file name`);
  if (values.out !== undefined && values.html !== undefined && resolve(values.out) === resolve(values.html)) {
    throw new UsageError('--out and --html name the same file');
  }
  const root = resolve(positionals[0] ?? '.');
  requireDir(root, 'root');
  const startDirs = values.start?.map((d) => insideRootArg(root, d, '--start')) ?? null;
  const area = values.area === undefined ? null : insideRootArg(root, values.area, '--area');
  const result = scan(root, {
    runHooks: values['run-hooks'],
    startDirs,
    area,
    home: values.home ? resolve(values.home) : homedir(),
    exclude: [values.out, values.html].map((f) => insideRoot(root, f)).filter(Boolean),
  });
  const notice = factsNotice(result.factsMeasured);
  if (notice) out.stderr(notice);
  const json = `${JSON.stringify(result, null, 2)}\n`;
  if (values.html !== undefined) {
    const summary = writeReport(root, result, values.html, out);
    if (values.out) writeFile(values.out, json, '--out', 'agent-setup scan [root] --out <file>');
    out.stdout(summary);
    return 0;
  }
  if (!values.out) {
    out.stdout(json);
    return 0;
  }
  writeFile(values.out, json, '--out', 'agent-setup scan [root] --out <file>');
  const counts = SEVERITIES.map((s) => [s, result.findings.filter((f) => f.severity === s).length]).filter(([, n]) => n > 0);
  const detail = counts.length ? ` (${counts.map(([s, n]) => `${n} ${s}`).join(', ')})` : '';
  out.stdout(`agent-setup: wrote ${values.out}: ${result.findings.length} findings${detail}, class ${result.profile.class}\n`);
  return 0;
}

/** `file` as a POSIX path relative to `root` when it lies inside it, else null. */
function insideRoot(root, file) {
  if (file === undefined) return null;
  const rel = relative(root, resolve(file));
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? null : rel.split(sep).join('/');
}

/** Writes `text` to `path`; a file system refusal becomes a WriteError that names `flag`, the reason and the `usage` to retry with. */
function writeFile(path, text, flag, usage) {
  const file = resolve(path);
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  } catch (e) {
    const why = {
      EACCES: 'permission denied',
      EPERM: 'permission denied',
      EROFS: 'read-only file system',
      EISDIR: 'it is a directory',
      ENOTDIR: 'a parent is not a directory',
      EEXIST: 'a parent is not a directory', // mkdir of a parent that exists as a file
      ENOENT: 'a parent directory is missing',
      ENAMETOOLONG: 'file name too long',
      ENOSPC: 'no space left',
    }[e.code];
    if (!why) throw e;
    throw new WriteError(`cannot write the ${flag} file ${stripControls(path)} (${why}). Run it in a directory you can write to, or name another file: ${usage}`);
  }
}

/** Writes the HTML report to `htmlPath` and one history file to the user cache; returns the terminal summary. */
function writeReport(root, result, htmlPath, out) {
  const cost = loadConfig(root).cost;
  const prices = loadPricing();
  const history = readHistory(root);
  writeFile(htmlPath, renderHtml(result, { cost, prices, root, history }), '--html', 'agent-setup scan [root] --html <file>');
  try {
    appendHistory(root, historyRecord(result, { root }));
  } catch (e) {
    out.stderr(`agent-setup: the report is written, but its history was not saved (${e.code ?? e.message}); the trend skips this run.\n`);
  }
  return renderSummary(result, cost, { prices, root, htmlPath });
}

function cmdExplain(args, out) {
  const { values, positionals } = parse(args, {
    root: { type: 'string' },
    start: { type: 'string' },
    json: { type: 'boolean', default: false },
    home: { type: 'string' },
  });
  if (positionals.length !== 1) throw new UsageError('explain takes exactly one <dir|file>');
  const root = resolve(values.root ?? '.');
  requireDir(root, 'root');
  const target = insideRootArg(root, positionals[0], 'explain target');
  const startDir = values.start === undefined ? '' : insideRootArg(root, values.start, '--start');
  const r = explain(root, target, { startDir, home: values.home ? resolve(values.home) : homedir() });
  if (values.json) {
    out.stdout(`${JSON.stringify(r, null, 2)}\n`);
    return 0;
  }
  const lines = [
    r.kind === 'dir'
      ? `A session started in ${r.startDir} loads, in order:`
      : `Touching ${r.target} in a session started in ${r.startDir} adds:`,
  ];
  if (r.entries.length === 0) lines.push('  (nothing)');
  const w = Math.max(4, ...r.entries.map((e) => e.path.length));
  for (const e of r.entries) {
    lines.push(`  ${String(e.order).padStart(2)}  ${e.reason.padEnd(13)} ${fmt(e.tokens).padStart(8)} tok  ${e.path.padEnd(w)}  ${e.status === 'ok' ? '' : `[${e.status}${e.skipReason ? `: ${e.skipReason}` : ''}] `}${e.via}`);
  }
  const sum = (phase) => r.entries.filter((e) => e.phase === phase && DELIVERED.has(e.status)).reduce((n, e) => n + e.tokens, 0);
  if (r.kind === 'dir') {
    lines.push(`At session start: ${fmt(sum('start'))} tokens. On first touch of areas and rules, up to: ${fmt(sum('touch'))} tokens more (all estimated).`);
  } else {
    lines.push(`Added by touching it: ${fmt(sum('touch'))} tokens (estimated).`);
  }
  // paths come from the repository: a file name must not drive the terminal
  out.stdout(`${lines.map((l) => stripControls(l)).join('\n')}\n`);
  return 0;
}

/** Largest report or scan file `validate-report` reads: a hand-edited report is small, and a scan of a very large repository is not. */
const MAX_REPORT_BYTES = 4 * 1024 * 1024;
const MAX_SCAN_BYTES = 32 * 1024 * 1024;

/** Reads `path` as JSON; the error names the file and the reason, never the content. */
function readJson(path, what, maxBytes) {
  const name = stripControls(path);
  let text;
  try {
    const st = statSync(path);
    if (st.isDirectory()) throw Object.assign(new Error('directory'), { code: 'EISDIR' });
    if (!st.isFile()) throw Object.assign(new Error('not a file'), { code: 'NOTFILE' });
    if (st.size > maxBytes) throw Object.assign(new Error('too large'), { code: 'TOOBIG' });
    text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
  } catch (e) {
    const why = {
      ENOENT: 'it does not exist',
      EISDIR: 'it is a directory',
      NOTFILE: 'it is not a regular file',
      TOOBIG: `it is larger than ${maxBytes / (1024 * 1024)} MiB`,
      EACCES: 'permission denied',
      EPERM: 'permission denied',
    }[e.code] ?? e.code ?? 'unreadable';
    throw new InputError(`cannot read the ${what} ${name} (${why})`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new InputError(`the ${what} ${name} is not valid JSON`);
  }
}

function cmdValidateReport(args, out) {
  const { values, positionals } = parse(args, { scan: { type: 'string' } });
  if (positionals.length !== 1) throw new UsageError('validate-report takes exactly one <report.json>');
  if (values.scan === '') throw new UsageError('--scan needs a file name');
  const report = readJson(positionals[0], 'report', MAX_REPORT_BYTES);
  let scanResult = null;
  if (values.scan !== undefined) {
    scanResult = readJson(values.scan, 'scan file', MAX_SCAN_BYTES);
    if (!isScanResult(scanResult)) throw new InputError(`the scan file ${stripControls(values.scan)} is not a scan result (no findings list); create it with "agent-setup scan --out <file>"`);
  }
  const errors = validateReport(report, scanResult);
  if (errors.length > 0) {
    out.stdout(`${errors.join('\n')}\n`);
    return 1;
  }
  const n = report.findings.length;
  out.stdout(`agent-setup: ${stripControls(positionals[0])} is valid (${n} ${n === 1 ? 'finding' : 'findings'}${scanResult ? `, all ${scanResult.findings.length} scan findings covered` : ''}).\n`);
  return 0;
}

function cmdMeasure(args, out) {
  const { positionals } = parse(args, {});
  const [action, ...rest] = positionals;
  if (!['start', 'stop', 'status'].includes(action)) throw new UsageError('measure takes start, stop or status');
  if (rest.length > 1) throw new UsageError(`measure ${action} takes one root, got ${rest.length}`);
  const root = resolve(rest[0] ?? '.');
  requireDir(root, 'root');
  if (action === 'start') {
    const { settingsPath, command } = startMeasure(root, { pluginRoot: resolve(dirname(fileURLToPath(import.meta.url)), '..') });
    out.stdout(
      `agent-setup: measuring. Added the InstructionsLoaded hook to ${relativeTo(root, settingsPath)}:\n  ${safeText(command, { oneLine: true })}\n` +
        `Loads are logged to ${WORK_DIR}/loads.jsonl and the change is recorded in ${STATE_FILE}.\n` +
        `Add ${WORK_DIR}/ to .gitignore (this tool does not edit it).\n` +
        `In a git repository, sessions started in a subdirectory are logged too: Claude Code reads the root's .claude/settings.local.json for them (measured on 2.1.353). Outside git this is untested: start Claude Code in this directory. Work normally in new sessions, then run "agent-setup measure stop" (also before uninstalling the plugin).\n`,
    );
    return 0;
  }
  if (action === 'status') {
    const { on, lines } = measureStatus(root);
    out.stdout(`measuring: ${on ? 'on' : 'off'}, ${lines} ${lines === 1 ? 'load' : 'loads'} logged\n`);
    return 0;
  }
  const summary = stopMeasure(root);
  const head = !summary.wasOn
    ? 'agent-setup: measuring was not on; nothing to remove.'
    : summary.keptHookCopy
      ? `agent-setup: stopped measuring. The InstructionsLoaded entry was there before "measure start", so it stays, and ${HOOK_COPY}, which it runs, stays too; remove both by hand to stop logging.`
      : 'agent-setup: stopped measuring; the hook is removed.';
  out.stdout(`${head}\n${formatSummary(summary)}`);
  return 0;
}

const relativeTo = (root, file) => relative(root, file).split(sep).join('/');

async function cmdCalibrate(args, out) {
  const { positionals } = parse(args, {});
  if (positionals.length > 1) throw new UsageError(`calibrate takes one root, got ${positionals.length}`);
  const root = resolve(positionals[0] ?? '.');
  requireDir(root, 'root');
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new CalibrateError(NO_KEY, 'input');
  const samples = pickSamples(root);
  if (samples.length === 0) throw new CalibrateError(NO_FILES, 'input');
  const model = process.env.AGENT_SETUP_MODEL || DEFAULT_MODEL;
  out.stderr(`agent-setup: sending the text of ${samples.length} instruction ${samples.length === 1 ? 'file' : 'files'} to the Anthropic API for counting (known token formats and values of keys such as password, secret, token, api_key, private_key masked; other secrets may not be), model ${safeText(model, { oneLine: true })}.\n`);
  const r = await calibrate(samples, { apiKey, model });
  const w = Math.max(4, ...r.samples.map((s) => safeText(s.path, { oneLine: true }).length));
  const lines = ['file'.padEnd(w) + '  estimated   counted'];
  for (const s of r.samples) lines.push(`${safeText(s.path, { oneLine: true }).padEnd(w)}  ${String(s.estimated).padStart(9)}  ${String(s.counted).padStart(8)}`);
  lines.push(`calibration ratio ${r.ratio.toFixed(2)}: the API counted ${r.ratio.toFixed(2)}× the estimate (counted values are calibrated, the estimate stays estimated).`);
  out.stdout(`${lines.join('\n')}\n`);
  return 0;
}

function cmdSessions(args, out) {
  const { values, positionals } = parse(args, {
    since: { type: 'string' },
    max: { type: 'string' },
    out: { type: 'string' },
    home: { type: 'string' },
  });
  if (positionals.length > 1) throw new UsageError(`sessions takes one root, got ${positionals.length}`);
  if (values.out === '') throw new UsageError('--out needs a file name');
  let since;
  if (values.since !== undefined) {
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(values.since);
    const d = day ? new Date(Date.UTC(+day[1], +day[2] - 1, +day[3])) : null;
    if (!d || d.getUTCFullYear() !== +day[1] || d.getUTCMonth() !== +day[2] - 1 || d.getUTCDate() !== +day[3]) {
      throw new UsageError(`--since needs a date as YYYY-MM-DD, got "${stripControls(values.since)}"`);
    }
    since = values.since;
  }
  if (values.max !== undefined && !/^[1-9]\d{0,5}$/.test(values.max)) throw new UsageError(`--max needs a positive whole number, got "${stripControls(values.max)}"`);
  const root = resolve(positionals[0] ?? '.');
  requireDir(root, 'root');
  const result = extractSessions(root, {
    since,
    max: values.max === undefined ? DEFAULT_MAX_SESSIONS : Number(values.max),
    home: values.home ? resolve(values.home) : homedir(),
  });
  const json = `${JSON.stringify(result, null, 2)}\n`;
  if (!values.out) {
    out.stdout(json);
    return 0;
  }
  writeFile(values.out, json, '--out', 'agent-setup sessions [root] --out <file>');
  out.stdout(`agent-setup: wrote ${safeText(values.out, { oneLine: true })}: ${result.events.length} events from ${result.sessions} ${result.sessions === 1 ? 'session' : 'sessions'}\n`);
  return 0;
}

function cmdBackup(args, out) {
  const { values, positionals } = parse(args, { root: { type: 'string' }, applied: { type: 'string' } });
  const root = resolve(values.root ?? '.');
  requireDir(root, 'root');
  if (values.applied !== undefined) {
    if (positionals.length > 0) throw new UsageError('backup --applied takes an id and no files');
    const applied = recordApplied(root, values.applied);
    out.stdout(`agent-setup: recorded the state of ${applied.length} ${applied.length === 1 ? 'file' : 'files'} after the apply (backup ${values.applied}).\n`);
    return 0;
  }
  if (positionals.length === 0) throw new UsageError('backup takes at least one <file>');
  const { id, entries } = backup(root, positionals);
  out.stdout(`${id}\n`);
  out.stderr(`agent-setup: backed up ${entries.length} ${entries.length === 1 ? 'file' : 'files'} to ${BACKUP_DIR}/${id}/. Add .agent-setup/ to .gitignore (this tool does not edit it).\n`);
  return 0;
}

function cmdRevert(args, out) {
  const { values, positionals } = parse(args, { root: { type: 'string' }, force: { type: 'boolean', default: false } });
  if (positionals.length !== 1) throw new UsageError('revert takes exactly one <id>');
  const root = resolve(values.root ?? '.');
  requireDir(root, 'root');
  const { restored, skipped, alreadyReverted } = revert(root, positionals[0], { force: values.force });
  if (alreadyReverted) {
    out.stdout(`agent-setup: backup ${stripControls(positionals[0])} is already reverted; nothing to do (--force restores it again).\n`);
    return 0;
  }
  const lines = [...restored.map((p) => `restored ${p}`), ...skipped.map((s) => `skipped ${s.path}: ${s.reason}`)];
  // paths come from the repository: a file name must not drive the terminal
  out.stdout(`${lines.map((l) => stripControls(l)).join('\n')}\n`);
  if (skipped.length > 0) out.stderr(`agent-setup: ${skipped.length} ${skipped.length === 1 ? 'file was' : 'files were'} left as they are; use --force to restore ${skipped.length === 1 ? 'it' : 'them'} anyway.\n`);
  return skipped.length > 0 ? 1 : 0;
}

/** No command: `scan . --html agent-setup-report.html` plus the terminal summary. */
function cmdDefault(out) {
  return cmdScan(['.', '--html', REPORT_FILE], out);
}

/** Runs `argv`. Returns the exit code, or a promise of it for the commands that wait (`calibrate`, `verify`). */
export function main(argv, out = { stdout: (s) => process.stdout.write(s), stderr: (s) => process.stderr.write(s) }) {
  try {
    const code = dispatch(argv, out);
    return code instanceof Promise ? code.catch((e) => fail(e, out)) : code;
  } catch (e) {
    return fail(e, out);
  }
}

function dispatch(argv, out) {
  const [command, ...args] = argv;
  switch (command) {
    case undefined:
      return cmdDefault(out);
    case 'scan':
      return cmdScan(args, out);
    case 'explain':
      return cmdExplain(args, out);
    case 'check':
      return runCheck(args, out);
    case 'validate-report':
      return cmdValidateReport(args, out);
    case 'measure':
      return cmdMeasure(args, out);
    case 'calibrate':
      return cmdCalibrate(args, out);
    case 'sessions':
      return cmdSessions(args, out);
    case 'verify':
      return runVerify(args, out);
    case 'backup':
      return cmdBackup(args, out);
    case 'revert':
      return cmdRevert(args, out);
    case 'paths':
      return cmdPaths(out);
    case 'version':
    case '--version':
    case '-v':
      out.stdout(`${VERSION}\n`);
      return 0;
    case 'help':
    case '--help':
    case '-h':
      out.stdout(`${USAGE}\n`);
      return 0;
    default:
      throw new UsageError(`unknown command "${command}"`);
  }
}

/** Absolute paths of the shipped files a skill copies into a repository; they live in the package, not the plugin. */
export function packagePaths() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  return {
    root,
    check: resolve(root, 'dist', 'agent-setup-check.mjs'),
    ci: {
      github: resolve(root, 'ci', 'github-actions.yml'),
      gitlab: resolve(root, 'ci', 'gitlab-ci.yml'),
      githubVerify: resolve(root, 'ci', 'github-actions-verify.yml'),
      gitlabVerify: resolve(root, 'ci', 'gitlab-ci-verify.yml'),
    },
    schema: { scan: resolve(root, 'schema', 'scan.schema.json'), report: resolve(root, 'schema', 'report.schema.json') },
  };
}

function cmdPaths(out) {
  out.stdout(`${JSON.stringify(packagePaths(), null, 2)}\n`);
  return 0;
}

/** The message and exit code of an error that ended a command. */
function fail(e, out) {
  if (e instanceof CalibrateError) {
    out.stderr(`agent-setup: ${e.message}\n`);
    return e.kind === 'input' ? 2 : 1;
  }
  if (e instanceof MeasureError || e instanceof BackupError) {
    out.stderr(`agent-setup: ${e.message}\n`);
    return 2;
  }
  if (e instanceof ConfigError) {
    out.stderr(`agent-setup: invalid ${CONFIG_FILE}: ${e.reason}\n`);
    return 2;
  }
  if (e instanceof InputError) {
    out.stderr(`agent-setup: ${e.message}\n`);
    return 2;
  }
  if (e instanceof WriteError) {
    out.stderr(`agent-setup: ${e.message}\n`);
    return 1;
  }
  if (e instanceof UsageError) {
    out.stderr(`agent-setup: ${e.message}\nRun "agent-setup --help" for usage.\n`);
    return 2;
  }
  out.stderr(`agent-setup: ${e?.stack ?? e}\n`);
  return 1;
}

/** True when this file is the entry point, also through the symlink npm puts in node_modules/.bin. */
function isEntry() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntry()) process.exitCode = await main(process.argv.slice(2));
