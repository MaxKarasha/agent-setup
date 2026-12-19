// `explain`: what loads, in order, with the reason, size and source of each entry. For a directory: a session started
// there (its startup set), then what its first touches add. For a file: what touching it adds to a session started in
// `startDir` (nested CLAUDE.md chain with their imports, matching path rules). A lazily loaded file over the truncation
// limit of the configured window is shown as delivered (status `truncated`). Runtime imports: node:* and sibling modules only.
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { loadConfig } from './config.mjs';
import { globToRegExp } from './globs.mjs';
import { locales } from './locales/index.mjs';
import { readText } from './files.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { lazyAreas, pathRules, startupSet, stripHtmlCommentsMapped, truncation } from './loadmodel.mjs';
import { charCount, estimateTokens } from './tokens.mjs';
import { dirOf } from './paths.mjs';
import { listSkills } from './skills.mjs';
import { inventory, normDir, showDir } from './scan.mjs';

const STARTUP_VIA = { ancestor: 'session start', rule: 'session start (rule without paths)', personal: 'session start (personal)' };

function entryOf(f, via, phase) {
  const e = { path: f.path, reason: f.reason, chars: f.chars, tokens: f.tokens, status: f.status, via, phase };
  if (f.skipReason !== undefined) e.skipReason = f.skipReason;
  return e;
}

/**
 * What the model receives of a lazily loaded file at the configured window's limit: `{chars, tokens, fullChars,
 * cutLine, window}` with `cutLine` the last delivered line of the file on disk, or null when the file is not cut.
 * A path rule is measured without its frontmatter, as Claude Code delivers it.
 */
function delivered(root, path, config, rule) {
  const disk = readText(root, path);
  if (disk === null) return null;
  let body = disk;
  let offset = 0;
  if (rule) {
    const fm = parseFrontmatter(disk);
    if (!fm.error) {
      body = fm.body;
      offset = disk.split('\n').length - fm.body.split('\n').length;
    }
  }
  const { text, lineMap } = stripHtmlCommentsMapped(body);
  const t = truncation(text, config.truncationLimit);
  if (!t) return null;
  const fullChars = charCount(text);
  const chars = fullChars - t.lostChars;
  return {
    chars,
    tokens: estimateTokens([...text].slice(0, chars).join('')),
    fullChars,
    cutLine: (lineMap[t.cutLine - 1] ?? t.cutLine) + offset,
    window: config.contextWindow <= 200000 ? '200K' : '1M',
  };
}

/** A lazily loaded entry, cut to what the model receives when it is over the limit. */
function lazyEntry(root, config, e, rule = false) {
  if (e.status !== 'ok' || e.chars <= config.truncationLimit) return e;
  const d = delivered(root, e.path, config, rule);
  if (d === null) return e;
  return { ...e, chars: d.chars, tokens: d.tokens, status: 'truncated', fullChars: d.fullChars, cutLine: d.cutLine, via: `${e.via}; cut after line ${d.cutLine} of ${d.fullChars.toLocaleString('en-US')} chars (${d.window} window)` };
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
 * `{startDir, target, kind, entries: {order, path, reason, chars, tokens, status, skipReason?, via, phase}[], label}`.
 * `phase` is `start` (loads at session start) or `touch` (loads on the first Read/Write/Edit that triggers it).
 * `status` is a LoadedFile status or `truncated` (then `chars`/`tokens` are what is delivered, `fullChars` the whole
 * file and `cutLine` the last delivered line on disk). `reason` is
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
      entries.push(entryOf(f, via, 'start'));
    }
    for (const a of lazyAreas(root, rel, ctx)) {
      for (const f of a.files) {
        const e = entryOf(f, f.reason === 'import' ? `${viaImport(f)}, on first touch of ${a.dir}/` : `first Read/Write/Edit in ${a.dir}/`, 'touch');
        if (f.reason === 'ancestor') e.reason = 'nested';
        entries.push(f.reason === 'skill-listing' ? e : lazyEntry(root, config, e));
      }
    }
    for (const r of rules) {
      if (r.parseError) continue; // already in the startup set
      entries.push(lazyEntry(root, config, { path: r.path, reason: 'path-rule', chars: r.chars, tokens: r.tokens, status: 'ok', via: `Read/Write/Edit of ${r.globs.join(', ')} (${r.matchCount} tracked files match)`, phase: 'touch' }, true));
    }
    return { startDir: showDir(rel), target: showDir(rel), kind: 'dir', entries: entries.map((e, i) => ({ order: i + 1, ...e })), label: 'estimated' };
  }

  const start = normDir(startDir);
  const fileDir = dirOf(rel);
  for (const a of lazyAreas(root, start, ctx)) {
    if (!(fileDir === a.dir || fileDir.startsWith(`${a.dir}/`))) continue;
    for (const f of a.files) {
      const e = entryOf(f, f.reason === 'import' ? viaImport(f) : `touching ${rel} (inside ${a.dir}/)`, 'touch');
      if (f.reason === 'ancestor') e.reason = 'nested';
      entries.push(f.reason === 'skill-listing' ? e : lazyEntry(root, config, e));
    }
  }
  for (const r of pathRules(root, start, ctx)) {
    if (r.parseError || !ruleMatches(r, rel)) continue;
    entries.push(lazyEntry(root, config, { path: r.path, reason: 'path-rule', chars: r.chars, tokens: r.tokens, status: 'ok', via: `paths ${r.globs.join(', ')} match ${rel}`, phase: 'touch' }, true));
  }
  return { startDir: showDir(start), target: rel, kind: 'file', entries: entries.map((e, i) => ({ order: i + 1, ...e })), label: 'estimated' };
}
