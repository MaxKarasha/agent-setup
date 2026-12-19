#!/usr/bin/env node
// Sets one version in package.json, package-lock.json, .claude-plugin/plugin.json and .claude-plugin/marketplace.json,
// then rebuilds dist/agent-setup-check.mjs so its banner and inlined version follow.
// Usage: node tools/bump-version.mjs <version>   set the version and rebuild
//        node tools/bump-version.mjs --check     exit 1 when the manifests or the dist banner disagree
// Only the "version" values change; the rest of each file keeps its formatting.
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle, DIST, ROOT } from './build.mjs';

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const BANNER = /^\/\/ agent-setup-check v(\S+?)\. /;

/** Each file, how to read its version, and how many "version" keys to rewrite (the lockfile holds two). */
const MANIFESTS = [
  { rel: 'package.json', read: (j) => j.version, keys: 1 },
  { rel: 'package-lock.json', read: (j) => j.version, keys: 2 },
  { rel: '.claude-plugin/plugin.json', read: (j) => j.version, keys: 1 },
  { rel: '.claude-plugin/marketplace.json', read: (j) => j.plugins?.[0]?.version, keys: 1 },
];

/** Version per source: one entry per manifest plus `dist` (the bundle banner). Missing files read as undefined. */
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
    out.dist = BANNER.exec(readFileSync(join(root, 'dist', 'agent-setup-check.mjs'), 'utf8'))?.[1];
  } catch {
    out.dist = undefined;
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
  for (const [file, next] of updated) writeFileSync(file, next);
  await bundle(join(root, 'dist', 'agent-setup-check.mjs'));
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
    console.log(`version set to ${arg}; rebuilt ${DIST.slice(ROOT.length + 1)}`);
  } else {
    console.error('usage: node tools/bump-version.mjs <version> | --check');
    process.exit(2);
  }
}
