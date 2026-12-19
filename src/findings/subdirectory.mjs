// Findings about what a session started in a subdirectory does not get from the repository root, both measured on
// Claude Code 2.1.353 (docs/research/2026-12-19-loading-facts.md): guardrails of the shared root settings (PB027) and
// `@imports` of an ancestor CLAUDE.md (PB028). Start directories come from the load model (`core.startDirs`).
// Hook commands are never quoted, only event names. Runtime imports: node:* and sibling modules only.
import { posix } from 'node:path';
import { readText } from '../files.mjs';
import { chainOf, joinPath, showDir } from '../paths.mjs';
import { extractImports, MAX_HOPS, stripHtmlCommentsMapped } from '../loadmodel.mjs';
import { finding, lineOf, plural } from './common.mjs';

const MEMORY_FILES = ['CLAUDE.md', '.claude/CLAUDE.md'];
const MAX_LISTED = 5;

/** Start directories below the repository root. */
const below = (core) => core.startDirs.map((d) => d.dir).filter((d) => d !== '');

// --- PB027 -----------------------------------------------------------------------------

const denyOf = (shared) => (Array.isArray(shared?.permissions?.deny) ? [...new Set(shared.permissions.deny.filter((r) => typeof r === 'string'))] : []);
const sharedEvents = (core, dir) => new Set(core.hooks.filter((h) => h.startDir === dir && h.source === 'shared').map((h) => h.event));

/**
 * One finding per start directory below the root whose own shared settings repeat fewer of the root's shared deny
 * rules and hook events than the root defines. The root's `settings.local.json` is not a source: measured as applying
 * to subdirectory sessions in a git repository. Hook commands are not quoted. Two facts, each re-measured by
 * `agent-setup verify`, drop one half: `sharedDenyApplyBelowRoot` the deny rules, `sharedSettingsApplyBelowRoot` the hooks.
 */
function guardrailFindings(core) {
  const root = core.settings.find((s) => s.dir === '');
  if (!root) return [];
  const { facts } = core.config;
  const allDeny = denyOf(root.shared);
  const allEvents = [...sharedEvents(core, '')].sort();
  const rootDeny = facts.sharedDenyApplyBelowRoot ? [] : allDeny;
  const rootEvents = facts.sharedSettingsApplyBelowRoot ? [] : allEvents;
  const uncounted = [facts.sharedDenyApplyBelowRoot && allDeny.length ? 'deny rules (facts.sharedDenyApplyBelowRoot)' : null, facts.sharedSettingsApplyBelowRoot && allEvents.length ? 'hooks (facts.sharedSettingsApplyBelowRoot)' : null].filter(Boolean);
  if (rootDeny.length === 0 && rootEvents.length === 0) return [];
  const out = [];
  for (const dir of below(core)) {
    const own = core.settings.find((s) => s.dir === dir);
    const ownDeny = new Set(denyOf(own?.shared));
    const ownEvents = sharedEvents(core, dir);
    const lostDeny = rootDeny.filter((r) => !ownDeny.has(r));
    const lostEvents = rootEvents.filter((e) => !ownEvents.has(e));
    if (lostDeny.length === 0 && lostEvents.length === 0) continue;
    const lost = [lostDeny.length ? plural(lostDeny.length, 'deny rule') : null, lostEvents.length ? plural(lostEvents.length, 'hook event') : null].filter(Boolean);
    const state = own?.sharedError ? 'does not parse' : own?.shared === null || own === undefined ? 'absent' : 'does not repeat them';
    // measured kinds: a Read deny rule and an InstructionsLoaded hook; other rule types and events are untested
    const measured = lostDeny.some((r) => r.startsWith('Read(')) || lostEvents.includes('InstructionsLoaded');
    out.push(finding('PB027', {
      file: root.sharedPath,
      line: lineOf(root.sharedText, lostDeny.length ? /"deny"\s*:/ : /"hooks"\s*:/),
      key: dir,
      confidence: measured ? 'high' : 'medium',
      message: `Sessions started in ${dir} run without ${lost.join(' and ')} that ${root.sharedPath} defines: Claude Code reads the shared .claude/settings.json from the start directory only. Basis: measured on Claude Code 2.1.353 for an InstructionsLoaded hook and a Read deny rule; other rule types untested.`,
      evidence: `${root.sharedPath}: ${plural(allDeny.length, 'deny rule')}, ${plural(allEvents.length, 'hook event')}${allEvents.length ? ` (${allEvents.join(', ')})` : ''}; ${own?.sharedPath ?? joinPath(dir, '.claude/settings.json')} ${state}; lost in ${showDir(dir)}: ${lostDeny.length} deny, ${lostEvents.length} hook ${lostEvents.length === 1 ? 'event' : 'events'}${lostEvents.length ? ` (${lostEvents.join(', ')})` : ''}${uncounted.length ? `; not counted, measured as applying below the root: ${uncounted.join(', ')}` : ''}`,
    }));
  }
  return out;
}

// --- PB028 -----------------------------------------------------------------------------

/** Repo-relative path an `@import` of `file` points to, or null for a personal or external target. */
function repoTarget(file, target) {
  if (target.startsWith('~/') || target.startsWith('/') || /^[A-Za-z]:[\\/]/.test(target)) return null;
  const rel = posix.join(posix.dirname(file), target);
  return rel === '..' || rel.startsWith('../') ? null : rel;
}

/** The imports of a memory file that point to existing repository files: [{path, line}], in file order. */
function importsOf(core, file) {
  const text = readText(core.root, file);
  if (text === null) return { text: null, imports: [] };
  const { text: injected, lineMap } = stripHtmlCommentsMapped(text);
  const seen = new Set();
  const imports = [];
  for (const { target, line } of extractImports(injected)) {
    const path = repoTarget(file, target);
    if (path === null || seen.has(path) || (!core.files.all.has(path) && readText(core.root, path) === null)) continue;
    seen.add(path);
    imports.push({ path, line: lineMap[line - 1] ?? line });
  }
  return { text, imports };
}

/** Files a session started in `dir` loads through its own memory files: their `@imports`, followed up to MAX_HOPS hops. */
function ownImports(core, dir, cache) {
  const have = new Set();
  let level = MEMORY_FILES.map((n) => joinPath(dir, n));
  for (let hop = 0; hop < MAX_HOPS && level.length > 0; hop++) {
    const next = [];
    for (const file of level) {
      if (!cache.has(file)) cache.set(file, importsOf(core, file));
      for (const { path } of cache.get(file).imports) if (!have.has(path)) { have.add(path); next.push(path); }
    }
    level = next;
  }
  return have;
}

/**
 * One finding per (importing file, start directory below it): the `@imports` of a CLAUDE.md at the root or in an
 * ancestor directory did not load for a session started below it (measured, 5 runs). With `facts.ancestorImportsLoad`
 * the load model says they do, and there is nothing to report.
 */
function ancestorImportFindings(core) {
  if (core.config.facts.ancestorImportsLoad) return [];
  const cache = new Map();
  const out = [];
  for (const dir of below(core)) {
    const own = ownImports(core, dir, cache);
    for (const ancestor of chainOf(dir).slice(0, -1)) {
      for (const name of MEMORY_FILES) {
        const file = joinPath(ancestor, name);
        if (!cache.has(file)) cache.set(file, importsOf(core, file));
        const { text, imports: all } = cache.get(file);
        const imports = all.filter((i) => !own.has(i.path)); // what the start directory imports itself still arrives
        if (imports.length === 0) continue;
        const listed = imports.slice(0, MAX_LISTED).map((i) => i.path);
        const more = imports.length > MAX_LISTED ? ` and ${imports.length - MAX_LISTED} more` : '';
        out.push(finding('PB028', {
          file,
          line: imports[0].line ?? lineOf(text, /@/),
          key: `${file}|${dir}`,
          message: `${file} imports ${plural(imports.length, 'file')}, but sessions started in ${dir} do not receive them: Claude Code did not load the imports of an ancestor CLAUDE.md for a session started below it (measured on 2.1.353, 5 runs).`,
          evidence: `${file}: ${listed.join(', ')}${more}; start directory ${dir}`,
        }));
      }
    }
  }
  return out;
}

export function subdirectoryFindings(core) {
  return [...guardrailFindings(core), ...ancestorImportFindings(core)];
}
