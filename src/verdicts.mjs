// `keep` verdicts of `.agent-setup.json`: by fingerprint (one finding), or by smell and path glob (every finding of one
// scanner smell whose file or start directory matches). Runtime imports: sibling modules only.
import { DEFAULT_ENFORCE } from './catalog.mjs';
import { ignoreMatcher } from './globs.mjs';

/**
 * A predicate: is finding `f` kept by a verdict of `config`? A glob verdict never keeps a finding the team enforces
 * (`config.checks[id]`, or `DEFAULT_ENFORCE`). For a finding about a start directory (`f.startDir`), the glob also
 * matches that directory, so `packages/**` keeps the findings of every start directory under `packages/`.
 */
export function keptBy(config) {
  const keeps = (config?.verdicts ?? []).filter((v) => v && v.decision === 'keep');
  const fingerprints = new Set(keeps.filter((v) => typeof v.fingerprint === 'string').map((v) => v.fingerprint));
  const enforced = (id) => (config?.checks?.[id] ?? (DEFAULT_ENFORCE.includes(id) ? 'enforce' : 'warn')) === 'enforce';
  const globs = keeps
    .filter((v) => typeof v.smell === 'string' && v.paths !== undefined && !enforced(v.smell))
    .map((v) => ({ smell: v.smell, match: ignoreMatcher(typeof v.paths === 'string' ? [v.paths] : v.paths) }));
  const targets = (f) => [f.file, typeof f.startDir === 'string' ? (f.startDir === '' ? '.' : f.startDir) : null].filter((t) => typeof t === 'string');
  return (f) => fingerprints.has(f.fingerprint) || globs.some((g) => g.smell === f.id && targets(f).some((t) => g.match(t)));
}
