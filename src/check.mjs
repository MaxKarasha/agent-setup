// `check`: the LLM-free gate a team runs in CI. It scans the repository, keeps the findings that are not off, drops the
// ones recorded in the baseline, and fails when an enforced finding is new or the maturity level is below `minLevel`.
//
// Modes per finding id: `config.checks[id]`, else `enforce` for the ids in DEFAULT_ENFORCE (they lose instructions or
// leak secrets, and have been checked for precision) and `warn` for the rest; `off` drops the id. PB018 (over budget)
// warns by default: the budgets are heuristics and the estimate's error is not measured. PB007 (broken pointer) warns
// too: a field study of 60 public repositories found 8 real findings in 32 (25%), too many false positives for a check
// that fails a merge request (docs/research/2026-12-19-field-study.md). Verdicts of kind `keep` in `.agent-setup.json` are dropped by
// the scan itself, before this gate sees the findings.
//
// The baseline `.agent-setup-baseline.json` is `{version: 1, generatedBy, fingerprints: string[]}`: fingerprints only,
// no paths and no messages. A fingerprint holds no line number, so a finding that moves down a file stays baselined.
// The only writes are the baseline, and only on `updateBaseline` or `prune`. Runtime imports: node:* and sibling modules only.
import { lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DEFAULT_ENFORCE } from './catalog.mjs';
import { loadConfig } from './config.mjs';
import { readText } from './files.mjs';
import { maturity } from './maturity.mjs';
import { safeText } from './safe-text.mjs';
import { scan, VERSION } from './scan.mjs';

export const BASELINE_FILE = '.agent-setup-baseline.json';
export const BASELINE_VERSION = 1;
/** Findings that fail the build unless the configuration or the baseline says otherwise (defined with the catalog). */
export { DEFAULT_ENFORCE };
/**
 * Findings about files only this machine has (PB029 personal files, PB030 files git ignores): `scan` and the report
 * show them, `check` never does.
 */
export const MACHINE_ONLY = new Set(['PB029', 'PB030']);
export const MAX_LEVEL = 5;

/** A problem with the options or with a file the user keeps (the baseline): the caller's mistake, not a failed check. */
export class CheckError extends Error {}
/** A file the user asked for cannot be written; the message names the flag and the reason. */
export class WriteError extends Error {}

/** `enforce`, `warn` or `off` for a finding id. */
export const modeOf = (checks, id) => checks?.[id] ?? (DEFAULT_ENFORCE.includes(id) ? 'enforce' : 'warn');

/**
 * Does `level` meet `minLevel`? A level that could not be computed (null) never passes a gate, and the message says
 * why. No `minLevel` is no gate.
 */
export function gate(level, minLevel, reason = null) {
  if (minLevel === null || minLevel === undefined) return { ok: true, message: null };
  if (level === null) return { ok: false, message: `Maturity level could not be computed (${reason ?? 'unknown reason'}), so the required level ${minLevel} is not met.` };
  if (level < minLevel) return { ok: false, message: `Maturity level ${level} is below the required ${minLevel}.` };
  return { ok: true, message: null };
}

/** The baseline of `root`: `{present, fingerprints: Set}`. Throws a CheckError when the file cannot be used. */
function readBaseline(root) {
  let st;
  try {
    st = lstatSync(join(root, BASELINE_FILE));
  } catch (e) {
    if (e.code === 'ENOENT') return { present: false, fingerprints: new Set() };
    // an unreadable baseline is not "no baseline": the gate would silently pass every finding it should hold back
    throw new CheckError(`${BASELINE_FILE} cannot be read (${e.code ?? 'unknown error'}). Fix the permissions of the repository directory.`);
  }
  // a link could point at any file of the machine, and a parse error would quote it
  if (st.isSymbolicLink()) throw new CheckError(`${BASELINE_FILE} is a symbolic link; replace it with a regular file.`);
  const text = readText(root, BASELINE_FILE);
  if (text === null) throw new CheckError(`${BASELINE_FILE} cannot be read: it must be a JSON file smaller than 4 MiB.`);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new CheckError(`${BASELINE_FILE} is not valid JSON. Regenerate it with --update-baseline.`);
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new CheckError(`${BASELINE_FILE} must be a JSON object {"version": ${BASELINE_VERSION}, "fingerprints": [...]}.`);
  if (data.version !== BASELINE_VERSION) throw new CheckError(`${BASELINE_FILE} has version ${safeText(JSON.stringify(data.version), { oneLine: true })}; this agent-setup reads version ${BASELINE_VERSION}. Regenerate it with --update-baseline.`);
  if (!Array.isArray(data.fingerprints) || data.fingerprints.some((f) => typeof f !== 'string')) throw new CheckError(`${BASELINE_FILE}: fingerprints must be an array of strings.`);
  return { present: true, fingerprints: new Set(data.fingerprints) };
}

const WRITE_REASONS = {
  EACCES: 'permission denied',
  EPERM: 'permission denied',
  EROFS: 'read-only file system',
  EISDIR: 'it is a directory',
  ENOTDIR: 'a parent is not a directory',
  ENOENT: 'a parent directory is missing',
  ENAMETOOLONG: 'file name too long',
  ENOSPC: 'no space left',
};

/** Writes `text` to `path` (parent directories are created); a refusal of the file system becomes a WriteError naming `flag`. */
export function writeChecked(path, text, flag) {
  const file = resolve(path);
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  } catch (e) {
    const why = WRITE_REASONS[e.code];
    if (!why) throw e;
    throw new WriteError(`cannot write the ${flag} file ${safeText(path, { oneLine: true })} (${why}). Run it in a directory you can write to, or name another file.`);
  }
}

/** Writes the baseline unless it would not change; refuses to write through a symbolic link. */
function writeBaseline(root, fingerprints, flag) {
  const abs = join(root, BASELINE_FILE);
  try {
    if (lstatSync(abs).isSymbolicLink()) throw new WriteError(`${BASELINE_FILE} is a symbolic link; ${flag} will not write through it. Replace it with a regular file.`);
  } catch (e) {
    if (e instanceof WriteError) throw e;
  }
  const text = `${JSON.stringify({ version: BASELINE_VERSION, generatedBy: `agent-setup ${VERSION}`, fingerprints }, null, 2)}\n`;
  if (readText(root, BASELINE_FILE) === text) return false;
  writeChecked(abs, text, flag);
  return true;
}

/**
 * Runs the check on `root`.
 * - `updateBaseline`: the baseline becomes the current findings that are not off (the file is created if it is missing).
 * - `prune`: entries whose finding is gone are removed from an existing baseline; nothing is added.
 * - `minLevel`: a whole number 0..5; a lower maturity level fails the check.
 * - `home`: replaces the user's home directory for the personal layer (tests).
 *
 * Returns `{errors, warnings, baselined, pruned, stale, level, minLevel, levelFailure, baseline, git, exitCode}`: `errors` and
 * `warnings` hold the findings that are new (not in the baseline); `baselined` counts those the baseline holds back;
 * `pruned` the entries removed from the baseline file; `stale` the entries that match no finding any more; `baseline` is
 * null when there is no baseline file and none was written, else `{file, entries, written}`; `git` is false when the
 * directory is not a git work tree (findings that depend on which files git tracks then use every file on disk); `exitCode` is 1 when an
 * enforced finding is new or the level is too low. Throws a CheckError for bad options or an unusable baseline, a
 * WriteError when the baseline cannot be written, a ConfigError for an invalid `.agent-setup.json`.
 */
export function check(root, { updateBaseline = false, prune = false, minLevel = null, home } = {}) {
  if (minLevel !== null && !(Number.isInteger(minLevel) && minLevel >= 0 && minLevel <= MAX_LEVEL)) {
    throw new CheckError(`--min-level must be a whole number from 0 to ${MAX_LEVEL}.`);
  }
  const baseline = readBaseline(root);
  const scanned = scan(root, home === undefined ? { machineOnly: false } : { home, machineOnly: false });
  // Findings that depend on the machine the check runs on never gate or enter a baseline.
  const result = { ...scanned, findings: scanned.findings.filter((f) => !MACHINE_ONLY.has(f.id)) };
  const { checks } = loadConfig(root);
  const modeById = (id) => modeOf(checks, id);
  const active = result.findings.filter((f) => modeById(f.id) !== 'off');

  const present = new Set(result.findings.map((f) => f.fingerprint));
  const stale = [...baseline.fingerprints].filter((fp) => !present.has(fp));
  let held = baseline.fingerprints; // the fingerprints that hold findings back in this run
  let written = false;
  let entries = baseline.fingerprints.size;
  let pruned = 0;
  if (updateBaseline) {
    held = new Set(active.map((f) => f.fingerprint));
    entries = held.size;
    written = writeBaseline(root, [...held].sort(), '--update-baseline');
    pruned = [...baseline.fingerprints].filter((fp) => !held.has(fp)).length; // gone findings and findings now `off`
  } else if (prune && baseline.present) {
    held = new Set([...baseline.fingerprints].filter((fp) => present.has(fp)));
    entries = held.size;
    written = writeBaseline(root, [...held].sort(), '--prune');
    pruned = stale.length;
  }

  const fresh = active.filter((f) => !held.has(f.fingerprint));
  const errors = fresh.filter((f) => modeById(f.id) === 'enforce');
  const warnings = fresh.filter((f) => modeById(f.id) === 'warn');

  const m = maturity(result, { root });
  const g = gate(m.level, minLevel, m.reason);
  return {
    errors,
    warnings,
    baselined: active.length - fresh.length,
    pruned,
    stale: updateBaseline || prune ? 0 : stale.length,
    level: m.level,
    minLevel,
    levelFailure: g.ok ? null : { minLevel, level: m.level, message: g.message },
    baseline: baseline.present || written ? { file: BASELINE_FILE, entries, written } : null,
    git: result.facts.git,
    exitCode: errors.length > 0 || !g.ok ? 1 : 0,
  };
}
