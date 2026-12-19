// The command line of `verify`: asks before it runs anything, runs the probe sessions of src/verify.mjs in a scratch
// folder of the user cache, prints the table and, with `--write`, records the observed facts in `.agent-setup.json`
// (its only write into a repository). Exit codes: 0 every probe matches, 1 a probe differs or is unclear, 2 usage,
// input or session error. Runtime imports: node:* and sibling modules only.
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { askClaudeVersion } from './claude-version.mjs';
import { CONFIG_FILE, ConfigError, loadConfig } from './config.mjs';
import { safeText } from './safe-text.mjs';
import { compare, DEFAULT_MODEL, exitCodeOf, formatTable, MAX_TURNS, mergeConfig, observe, observedFacts, runSessions, scratchDir, SESSIONS, spawnClaude, tempRoots, VerifyError, writeFixture } from './verify.mjs';

export const VERIFY_USAGE = `Usage: agent-setup verify [--model ${DEFAULT_MODEL}] [--yes] [--write] [--keep] [--root dir]
  Re-measure the loading facts the scanner relies on, on your installed Claude Code: writes a small synthetic git
  repository to the user cache (~/.cache/agent-setup/verify/<time>/, never the system temp dir), runs ${SESSIONS.length} headless
  "claude -p" sessions on it with hooks that log what loads, and prints the table: probe, fact, expected by the
  scanner (.agent-setup.json facts or the defaults), observed, match.
  Needs the claude CLI on PATH, logged in: the sessions run on your account (a few cents on haiku). It never runs in
  CI by itself; without --yes it asks first, and refuses when not in a terminal.
  --model m   model for the sessions (default: ${DEFAULT_MODEL})
  --yes       run without asking
  --write     store the observed facts and {claudeVersion, model, date} in ${CONFIG_FILE} of --root (other keys kept);
              the only write into a repository, and only when every probe gave a clear result
  --keep      keep the scratch folder (logs per session) instead of deleting it
  --root dir  the repository whose ${CONFIG_FILE} gives the expected facts and receives --write (default: .)
  Exit codes: 0 every probe matches, 1 a probe differs or is unclear, 2 usage, input or session error.
`;

class UsageError extends Error {}

function parse(args) {
  try {
    return parseArgs({
      args,
      allowPositionals: false,
      strict: true,
      options: {
        model: { type: 'string', default: DEFAULT_MODEL },
        yes: { type: 'boolean', default: false },
        write: { type: 'boolean', default: false },
        keep: { type: 'boolean', default: false },
        root: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (e) {
    throw new UsageError(e.message);
  }
}

async function askOnTerminal(question) {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

const DEFAULT_DEPS = {
  runner: spawnClaude,
  version: askClaudeVersion,
  isTTY: () => Boolean(process.stdin.isTTY),
  ask: askOnTerminal,
  env: process.env,
  now: () => new Date(),
  roots: null,
  cwd: () => process.cwd(),
  git: undefined,
};

const plan = (dir, model, claudeVersion) => `agent-setup verify re-measures how Claude Code ${claudeVersion} loads instructions. It will:
  - write a small synthetic git repository (no file of yours) to ${safeText(dir, { oneLine: true })}
  - run ${SESSIONS.length} headless sessions there: claude -p --model ${safeText(model, { oneLine: true })} --max-turns ${MAX_TURNS}, on your Claude Code login
  - cost: a few cents (estimated). Sent to the model: the probe prompts and the synthetic files, plus your own
    ~/.claude/CLAUDE.md, as in any session; nothing from this repository. Sessions are not saved to your history.
  - delete the folder afterwards (--keep keeps it)
`;

/** Runs `verify` with the command-line `args`. `deps` replaces the runner, the version call, the terminal and the clock in tests. */
export async function runVerify(args, out, deps = {}) {
  const d = { ...DEFAULT_DEPS, ...deps };
  try {
    const values = parse(args).values;
    if (values.help) {
      out.stdout(VERIFY_USAGE);
      return 0;
    }
    if (values.model.trim() === '') throw new UsageError('--model needs a model name');
    if (values.root === '') throw new UsageError('--root needs a directory');
    const root = resolve(d.cwd(), values.root ?? '.');
    let st;
    try {
      st = statSync(root);
    } catch {
      throw new UsageError(`root ${safeText(values.root ?? '.', { oneLine: true })} does not exist`);
    }
    if (!st.isDirectory()) throw new UsageError(`root ${safeText(values.root, { oneLine: true })} is not a directory`);
    const config = loadConfig(root);

    const claudeVersion = d.version();
    if (claudeVersion === null) throw new VerifyError('the claude CLI was not found on PATH ("claude --version" failed). Install Claude Code and log in, then run agent-setup verify again; nothing was run');
    const dir = scratchDir({ env: d.env, now: d.now(), roots: d.roots ?? tempRoots(d.env) });

    out.stderr(plan(dir, values.model, claudeVersion));
    if (!values.yes) {
      if (!d.isTTY()) throw new VerifyError('not a terminal, so verify cannot ask: pass --yes to run the sessions; nothing was run');
      const answer = await d.ask('Run the sessions? [y/N] ');
      if (!/^\s*y(es)?\s*$/i.test(answer ?? '')) {
        out.stderr('agent-setup: cancelled; nothing was run.\n');
        return 2;
      }
    }

    let sessions;
    let repo;
    mkdirSync(dir, { recursive: true });
    try {
      const fixture = writeFixture(dir, d.git ? { git: d.git } : {});
      repo = fixture.repo;
      let n = 0;
      sessions = await runSessions(dir, fixture, {
        runner: d.runner,
        model: values.model,
        env: d.env,
        onSession: (s) => out.stderr(`agent-setup: session ${++n}/${SESSIONS.length} (${s.name})\n`),
      });
    } finally {
      if (values.keep) out.stderr(`agent-setup: kept the scratch folder ${safeText(dir, { oneLine: true })}\n`);
      else rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }

    const observed = observe(sessions, repo);
    const rows = compare(observed, config.facts);
    const costs = sessions.map((s) => s.cost).filter((c) => c !== null);
    const models = [...new Set(sessions.flatMap((s) => s.models))];
    const model = models.length === 1 ? models[0] : values.model;
    const cost = costs.length ? `, cost $${costs.reduce((a, b) => a + b, 0).toFixed(4)} (measured: reported by Claude Code)` : '';
    out.stdout(`Claude Code ${claudeVersion}, model ${safeText(model, { oneLine: true })}, ${sessions.length} sessions${cost}\n${formatTable(rows)}`);
    const code = exitCodeOf(rows);
    out.stdout(code === 0 ? 'All probes match the facts the scanner uses.\n' : code === 1 ? 'Some probes differ from the facts the scanner uses, or are unclear (see the notes).\n' : 'A session failed; its probes are not measured.\n');

    if (values.write) {
      if (rows.some((r) => r.observed === null)) {
        out.stderr(`agent-setup: nothing written to ${CONFIG_FILE}: ${rows.filter((r) => r.observed === null).length} probes gave no clear result.\n`);
      } else {
        const file = join(root, CONFIG_FILE);
        let text = null;
        try {
          text = readFileSync(file, 'utf8');
        } catch (e) {
          if (e.code !== 'ENOENT') throw new VerifyError(`cannot read ${CONFIG_FILE} (${e.code ?? 'error'}); nothing was written`);
        }
        const facts = observedFacts(rows, observed);
        const date = d.now().toISOString().slice(0, 10);
        try {
          writeFileSync(file, mergeConfig(text, facts, { claudeVersion, model, date }));
        } catch (e) {
          if (e instanceof VerifyError) throw e;
          throw new VerifyError(`cannot write ${CONFIG_FILE} (${e.code ?? 'error'}); nothing was written`);
        }
        out.stdout(`Wrote ${Object.keys(facts).length} facts and factsMeasured (Claude Code ${claudeVersion}, ${safeText(model, { oneLine: true })}, ${date}) to ${CONFIG_FILE}.\n`);
      }
    }
    return code;
  } catch (e) {
    if (e instanceof VerifyError) {
      out.stderr(`agent-setup: ${e.message}\n`);
      return 2;
    }
    if (e instanceof ConfigError) {
      out.stderr(`agent-setup: invalid ${CONFIG_FILE}: ${safeText(e.reason, { oneLine: true })}\n`);
      return 2;
    }
    if (e instanceof UsageError) {
      out.stderr(`agent-setup: ${e.message}\nRun "agent-setup verify --help" for usage.\n`);
      return 2;
    }
    throw e;
  }
}
