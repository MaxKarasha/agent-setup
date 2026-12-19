#!/usr/bin/env node
// agent-setup command line. `scan`, `explain`, `check` and `version` read the repository and never write into it, except the
// `--out` and `--html` files the user names, and the baseline of `check --update-baseline` or `--prune`. With `--html` one compact history file (the trend of the report) goes to
// the user's cache (`$AGENT_SETUP_CACHE_DIR`, `$XDG_CACHE_HOME/agent-setup`, `~/.cache/agent-setup`, or
// `%LOCALAPPDATA%\agent-setup`), never into the repository. With no command it runs `scan . --html agent-setup-report.html`.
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
  const result = scan(root, {
    runHooks: values['run-hooks'],
    startDirs: values.start ?? null,
    area: values.area ?? null,
    home: values.home ? resolve(values.home) : homedir(),
    exclude: [values.out, values.html].map((f) => insideRoot(root, f)).filter(Boolean),
  });
  const json = `${JSON.stringify(result, null, 2)}\n`;
  if (values.html !== undefined) {
    const summary = writeReport(root, result, values.html, out);
    if (values.out) writeFile(values.out, json, '--out');
    out.stdout(summary);
    return 0;
  }
  if (!values.out) {
    out.stdout(json);
    return 0;
  }
  writeFile(values.out, json, '--out');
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

/** Writes `text` to `path`; a file system refusal becomes a WriteError that names `flag` and the reason. */
function writeFile(path, text, flag) {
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
      ENOENT: 'a parent directory is missing',
      ENAMETOOLONG: 'file name too long',
      ENOSPC: 'no space left',
    }[e.code];
    if (!why) throw e;
    throw new WriteError(`cannot write the ${flag} file ${path} (${why}). Run it in a directory you can write to, or name another file: agent-setup scan . ${flag} <file>`);
  }
}

/** Writes the HTML report to `htmlPath` and one history file to the user cache; returns the terminal summary. */
function writeReport(root, result, htmlPath, out) {
  const cost = loadConfig(root).cost;
  const prices = loadPricing();
  const history = readHistory(root);
  writeFile(htmlPath, renderHtml(result, { cost, prices, root, history }), '--html');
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
  const r = explain(root, positionals[0], { startDir: values.start ?? '', home: values.home ? resolve(values.home) : homedir() });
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
    lines.push(`  ${String(e.order).padStart(2)}  ${e.reason.padEnd(13)} ${fmt(e.tokens).padStart(8)} tok  ${e.path.padEnd(w)}  ${e.status === 'ok' ? '' : `[${e.status}] `}${e.via}`);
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

/** No command: `scan . --html agent-setup-report.html` plus the terminal summary. */
function cmdDefault(out) {
  return cmdScan(['.', '--html', REPORT_FILE], out);
}

export function main(argv, out = { stdout: (s) => process.stdout.write(s), stderr: (s) => process.stderr.write(s) }) {
  const [command, ...args] = argv;
  try {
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
  } catch (e) {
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

if (isEntry()) process.exitCode = main(process.argv.slice(2));
