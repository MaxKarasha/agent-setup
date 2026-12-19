// The command line of `check`. Two entry points share it: `agent-setup check` (cli/agent-setup.mjs) and the vendored
// bundle `dist/agent-setup-check.mjs`, which a team commits as `tools/agent-setup-check.mjs` and runs with plain
// `node` (this file is its entry). Exit codes: 0 passed, 1 the gate failed (or an unexpected failure), 2 usage or
// configuration error. Runtime imports: node:* and sibling modules only.
import { realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { factsNotice } from './claude-version.mjs';
import { CONFIG_FILE, ConfigError, loadConfig } from './config.mjs';
import { BASELINE_FILE, check, CheckError, MAX_LEVEL, WriteError, writeChecked } from './check.mjs';
import { formatGithub, formatGitlab, formatSarif, formatText } from './formats.mjs';
import { safeText } from './safe-text.mjs';
import { VERSION } from './scan.mjs';

const FORMATS = ['text', 'github', 'gitlab', 'sarif'];
/** Formats that are files for a CI system: the file name is the default of `--out`. */
const FILE_FORMATS = { gitlab: { out: 'agent-setup-codequality.json', render: formatGitlab }, sarif: { out: 'agent-setup.sarif', render: formatSarif } };

/** The help text; `name` is how the user starts the command. */
export function usage(name) {
  return `${name} ${VERSION}: the CI gate of agent-setup. It reads the repository, runs no model and fails on new findings.

Usage:
  ${name} [root] [--update-baseline] [--prune] [--min-level n] [--format text|github|gitlab|sarif] [--out file]
      root               the repository to check (default: the current directory)
      --update-baseline  record the current findings in ${BASELINE_FILE} (fingerprints only) and pass: later runs fail only on new ones
      --prune            remove from the baseline the entries whose finding is gone; never adds one
      --min-level n      also fail when the maturity level (0 to ${MAX_LEVEL}) is below n
      --format           text (default, for a terminal), github (workflow annotations), gitlab (Code Quality report), sarif (SARIF 2.1.0)
      --out file         where --format gitlab and --format sarif write their report
                         (defaults: agent-setup-codequality.json, agent-setup.sarif, in the current directory)

Findings PB003, PB008, PB010, PB015 and PB019 fail the check; the others, PB007 (broken pointer) and PB018 (over
budget) included, are warnings. Change that per finding with "checks": {"PB003": "off" | "warn" | "enforce"} in ${CONFIG_FILE}.
The check writes nothing except the baseline (with --update-baseline or --prune) and the report file of --format gitlab or sarif.
Exit codes: 0 passed, 1 failed, 2 usage or configuration error.
`;
}

class UsageError extends Error {}

function parse(args) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: {
        'update-baseline': { type: 'boolean', default: false },
        prune: { type: 'boolean', default: false },
        'min-level': { type: 'string' },
        format: { type: 'string', default: 'text' },
        out: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
      },
    });
  } catch (e) {
    throw new UsageError(e.message);
  }
}

/**
 * Runs `check` with the command-line `args` (everything after the command name). `out` is `{stdout, stderr}`; `name` is
 * the command as the user types it. Returns the exit code.
 */
export function runCheck(args, out, name = 'agent-setup check') {
  try {
    const { values, positionals } = parse(args);
    if (values.help) {
      out.stdout(usage(name));
      return 0;
    }
    if (values.version) {
      out.stdout(`${VERSION}\n`);
      return 0;
    }
    // Every argument is checked before anything is scanned or written.
    if (positionals.length > 1) throw new UsageError(`${name} takes one root, got ${positionals.length}`);
    if (!FORMATS.includes(values.format)) throw new UsageError(`--format must be one of ${FORMATS.join(', ')}, got "${safeText(values.format, { oneLine: true })}"`);
    let minLevel = null;
    if (values['min-level'] !== undefined) {
      if (!/^\d$/.test(values['min-level']) || Number(values['min-level']) > MAX_LEVEL) throw new UsageError(`--min-level must be a whole number from 0 to ${MAX_LEVEL}, got "${safeText(values['min-level'], { oneLine: true })}"`);
      minLevel = Number(values['min-level']);
    }
    const file = FILE_FORMATS[values.format];
    if (values.out !== undefined) {
      if (!file) throw new UsageError('--out applies to --format gitlab and --format sarif only');
      if (values.out === '') throw new UsageError('--out needs a file name');
    }
    const root = resolve(positionals[0] ?? '.');
    let st;
    try {
      st = statSync(root);
    } catch {
      throw new UsageError(`root ${safeText(positionals[0] ?? '.', { oneLine: true })} does not exist`);
    }
    if (!st.isDirectory()) throw new UsageError(`root ${safeText(positionals[0], { oneLine: true })} is not a directory`);

    const result = check(root, { updateBaseline: values['update-baseline'], prune: values.prune, minLevel });
    if (file) writeChecked(values.out ?? file.out, file.render(result), '--out');
    out.stdout(values.format === 'github' ? formatGithub(result) : formatText(result));
    const notice = factsNotice(loadConfig(root).factsMeasured);
    if (notice) out.stderr(notice);
    return result.exitCode;
  } catch (e) {
    if (e instanceof ConfigError) {
      out.stderr(`agent-setup: invalid ${CONFIG_FILE}: ${safeText(e.reason, { oneLine: true })}\n`);
      return 2;
    }
    if (e instanceof CheckError) {
      out.stderr(`agent-setup: ${e.message}\n`);
      return 2;
    }
    if (e instanceof UsageError) {
      out.stderr(`agent-setup: ${e.message}\nRun "${name} --help" for usage.\n`);
      return 2;
    }
    if (e instanceof WriteError) {
      out.stderr(`agent-setup: ${e.message}\n`);
      return 1;
    }
    out.stderr(`agent-setup: ${e?.stack ?? e}\n`);
    return 1;
  }
}

/** True when this file is the entry point, also through a symlink. */
function isEntry() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntry()) process.exitCode = runCheck(process.argv.slice(2), { stdout: (s) => process.stdout.write(s), stderr: (s) => process.stderr.write(s) }, 'node agent-setup-check.mjs');
