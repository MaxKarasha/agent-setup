// `explain`: what loads, in order, with the reason, size and source of each entry. For a directory: a session started
// there (its startup set), then what its first touches add. For a file: what touching it adds to a session started in
// `startDir` (nested CLAUDE.md chain with their imports, matching path rules). Runtime imports: node:* and sibling modules only.
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { loadConfig } from './config.mjs';
import { globToRegExp } from './globs.mjs';
import { locales } from './locales/index.mjs';
import { lazyAreas, pathRules, startupSet } from './loadmodel.mjs';
import { dirOf } from './paths.mjs';
import { listSkills } from './skills.mjs';
import { inventory, normDir, showDir } from './scan.mjs';

const STARTUP_VIA = { ancestor: 'session start', rule: 'session start (rule without paths)', personal: 'session start (personal)' };

function entryOf(f, via) {
  return { path: f.path, reason: f.reason, chars: f.chars, tokens: f.tokens, status: f.status, via };
}

const viaImport = (f) => `@import in ${f.importedBy} (hop ${f.hop})`;

/** Root-relative POSIX form of `target`: an absolute path is taken relative to `root`, anything else as root-relative. */
function relTarget(root, target) {
  const t = String(target ?? '').replace(/\\/g, '/');
  if (!isAbsolute(t)) return normDir(t);
  return normDir(relative(resolve(root), t).split(sep).join('/'));
}

function isDirectory(root, rel, files) {
  if (rel === '') return true;
  try {
    return statSync(join(root, rel)).isDirectory();
  } catch {
    // not on disk: a directory if some known file sits below it
    return [...files.all].some((f) => f.startsWith(`${rel}/`));
  }
}

/** Whether a path rule (`.claude/rules` of directory `base`) matches `file`. */
function ruleMatches(rule, file) {
  const base = rule.path.slice(0, rule.path.indexOf('.claude/rules/')).replace(/\/$/, '');
  if (base !== '' && !file.startsWith(`${base}/`)) return false;
  const local = base === '' ? file : file.slice(base.length + 1);
  return rule.globs.some((g) => globToRegExp(g).test(local));
}

/**
 * `{startDir, target, kind, entries: {order, path, reason, chars, tokens, status, via}[], label}`. `reason` is
 * `ancestor` (a CLAUDE.md of the start directory or above), `rule`, `import`, `personal`, `nested` (a CLAUDE.md
 * below the start directory, loaded on first touch), `path-rule` or `skill-listing`; `chars` and `tokens` are what
 * the model receives (tokens estimated). Options: `startDir` (for a file target; default the root), `home`.
 */
export function explain(root, target, { startDir = '', home = homedir() } = {}) {
  const config = loadConfig(root);
  const files = inventory(root, config);
  const ctx = { config, files, loc: locales(config.locales), listSkills, home };
  const rel = relTarget(root, target);
  const entries = [];

  if (isDirectory(root, rel, files)) {
    const rules = pathRules(root, rel, ctx);
    const broken = new Set(rules.filter((r) => r.parseError).map((r) => r.path));
    for (const f of startupSet(root, rel, ctx)) {
      const via = f.reason === 'import' ? viaImport(f) : broken.has(f.path) ? 'session start (its frontmatter does not parse, so paths are ignored)' : (STARTUP_VIA[f.reason] ?? 'session start');
      entries.push(entryOf(f, via));
    }
    for (const a of lazyAreas(root, rel, ctx)) {
      for (const f of a.files) {
        const e = entryOf(f, f.reason === 'import' ? `${viaImport(f)}, on first touch of ${a.dir}/` : `first Read/Write/Edit in ${a.dir}/`);
        if (f.reason === 'ancestor') e.reason = 'nested';
        entries.push(e);
      }
    }
    for (const r of rules) {
      if (r.parseError) continue; // already in the startup set
      entries.push({ path: r.path, reason: 'path-rule', chars: r.chars, tokens: r.tokens, status: 'ok', via: `Read/Write/Edit of ${r.globs.join(', ')} (${r.matchCount} tracked files match)` });
    }
    return { startDir: showDir(rel), target: showDir(rel), kind: 'dir', entries: entries.map((e, i) => ({ order: i + 1, ...e })), label: 'estimated' };
  }

  const start = normDir(startDir);
  const fileDir = dirOf(rel);
  for (const a of lazyAreas(root, start, ctx)) {
    if (!(fileDir === a.dir || fileDir.startsWith(`${a.dir}/`))) continue;
    for (const f of a.files) {
      const e = entryOf(f, f.reason === 'import' ? viaImport(f) : `touching ${rel} (inside ${a.dir}/)`);
      if (f.reason === 'ancestor') e.reason = 'nested';
      entries.push(e);
    }
  }
  for (const r of pathRules(root, start, ctx)) {
    if (r.parseError || !ruleMatches(r, rel)) continue;
    entries.push({ path: r.path, reason: 'path-rule', chars: r.chars, tokens: r.tokens, status: 'ok', via: `paths ${r.globs.join(', ')} match ${rel}` });
  }
  return { startDir: showDir(start), target: rel, kind: 'file', entries: entries.map((e, i) => ({ order: i + 1, ...e })), label: 'estimated' };
}
