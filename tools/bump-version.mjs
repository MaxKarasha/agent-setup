#!/usr/bin/env node
// Sets one version in package.json, package-lock.json, plugin/.claude-plugin/plugin.json, .claude-plugin/marketplace.json
// and the npm pin the skills run (`<package>@<version>` in plugin/**/*.md) and the CI snippets run
// (`<package>@<major>.<minor>` in ci/*.yml), then rebuilds dist/agent-setup-check.mjs so
// its banner and inlined version follow.
// Usage: node tools/bump-version.mjs <version>   set the version and rebuild
//        node tools/bump-version.mjs --check     exit 1 when the manifests or the dist banner disagree
// Only the "version" values change; the rest of each file keeps its formatting.
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// build.mjs imports esbuild, a devDependency: it is loaded only to rebuild, so --check works without `npm ci`.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST_REL = 'dist/agent-setup-check.mjs';

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const BANNER = /^\/\/ agent-setup-check v(\S+?)\. /;

/** Each file, how to read its version, and how many "version" keys to rewrite (the lockfile holds two). */
const MANIFESTS = [
  { rel: 'package.json', read: (j) => j.version, keys: 1 },
  { rel: 'package-lock.json', read: (j) => (j.version === j.packages?.['']?.version ? j.version : `${j.version}/${j.packages?.['']?.version}`), keys: 2 },
  { rel: 'plugin/.claude-plugin/plugin.json', read: (j) => j.version, keys: 1 },
  { rel: '.claude-plugin/marketplace.json', read: (j) => j.plugins?.[0]?.version, keys: 1 },
];

const PLUGIN_REL = 'plugin';

/** Markdown files under plugin/ (skills and the plugin README), absolute paths; none when the folder is absent. */
function skillFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.md')) out.push(p);
    }
  };
  if (existsSync(join(root, PLUGIN_REL))) walk(join(root, PLUGIN_REL));
  return out.sort();
}

const CI_REL = 'ci';

/** CI snippets (ci/*.yml), absolute paths; none when the folder is absent. */
function ciFiles(root) {
  const dir = join(root, CI_REL);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => /\.ya?ml$/.test(n)).sort().map((n) => join(dir, n));
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const pinRe = (name) => new RegExp(`(${escapeRe(name)}@)(\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?)`, 'g');
const minorPinRe = (name) => new RegExp(`(${escapeRe(name)}@)(\\d+\\.\\d+)(?![\\d.])`, 'g');
const packageName = (root) => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name;

/** Version per source: one entry per manifest plus `dist` (the bundle banner) and `skills` (the npm pin in
 * plugin/, present only when that folder is). Missing files read as undefined. */
export function readVersions(root = ROOT) {
  const out = {};
  for (const { rel, read } of MANIFESTS) {
    try {
      out[rel.split('/').pop()] = read(JSON.parse(readFileSync(join(root, rel), 'utf8')));
    } catch {
      out[rel.split('/').pop()] = undefined;
    }
  }
  try {
    out.dist = BANNER.exec(readFileSync(join(root, DIST_REL), 'utf8'))?.[1];
  } catch {
    out.dist = undefined;
  }
  const files = skillFiles(root);
  if (files.length) {
    const name = packageName(root);
    const pins = new Set(files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(pinRe(name))].map((m) => m[2])));
    out.skills = pins.size === 1 ? [...pins][0] : pins.size ? [...pins].sort().join('/') : undefined;
  }
  return out;
}

/** Rewrites the version in every manifest (formatting kept), then rebuilds the bundle. */
export async function bumpVersion(version, root = ROOT) {
  if (!SEMVER.test(version)) throw new Error(`not a semver version: ${version}`);
  const updated = [];
  for (const { rel, read, keys } of MANIFESTS) {
    const file = join(root, rel);
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue; // package-lock.json may be absent
    }
    let left = keys;
    const next = text.replace(/("version"\s*:\s*)"[^"]*"/g, (m, head) => (left-- > 0 ? `${head}"${version}"` : m));
    if (read(JSON.parse(next)) !== version) throw new Error(`${rel}: version not where expected`);
    updated.push([file, next]);
  }
  const name = packageName(root);
  for (const file of skillFiles(root)) {
    const text = readFileSync(file, 'utf8');
    const next = text.replace(pinRe(name), (m, head) => `${head}${version}`);
    if (next !== text) updated.push([file, next]);
  }
  // a prerelease leaves the CI snippets alone: the range `<major>.<minor>` never matches a prerelease
  const minor = version.includes('-') ? null : version.split('.').slice(0, 2).join('.');
  for (const file of minor === null ? [] : ciFiles(root)) {
    const text = readFileSync(file, 'utf8');
    const next = text.replace(minorPinRe(name), (m, head) => `${head}${minor}`);
    if (next !== text) updated.push([file, next]);
  }
  for (const [file, next] of updated) writeFileSync(file, next);
  const { bundle } = await import('./build.mjs');
  await bundle(join(root, DIST_REL));
}

// realpath: Node resolves symlinks in the main module's URL (macOS temp dirs live under /private/var)
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  const arg = process.argv[2];
  if (arg === '--check') {
    const versions = readVersions();
    const present = Object.entries(versions).filter(([k, v]) => !(k === 'package-lock.json' && v === undefined));
    const detail = present.map(([k, v]) => `${k}=${v}`).join(', ');
    if (new Set(present.map(([, v]) => v)).size !== 1 || present.some(([, v]) => v === undefined)) {
      console.error(`version drift: ${detail}`);
      process.exit(1);
    }
    console.log(`version ${present[0][1]} everywhere (${present.map(([k]) => k).join(', ')})`);
  } else if (arg && SEMVER.test(arg)) {
    await bumpVersion(arg);
    console.log(`version set to ${arg}; rebuilt ${DIST_REL}`);
  } else {
    console.error('usage: node tools/bump-version.mjs <version> | --check');
    process.exit(2);
  }
}
