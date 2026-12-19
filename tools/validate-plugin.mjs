#!/usr/bin/env node
// Validates the Claude Code plugin layout and manifests. Runtime imports: node:* only.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const BINARY_EXTENSIONS = new Set(['.png', '.jpg', '.gif', '.ico', '.zip']);
const SKIP_DIRS = new Set(['.git', 'node_modules', '.private', '.project-brain', '.superpowers']);
const DESCRIPTION_MAX = 400;
const README_MIN_WORDS = 40;

function readJson(root, rel, errors) {
  try {
    return JSON.parse(readFileSync(join(root, rel), 'utf8'));
  } catch (e) {
    errors.push(`${rel}: cannot parse (${e.code === 'ENOENT' ? 'missing' : e.message})`);
    return null;
  }
}

/** Minimal frontmatter reader: top-level `key: value` lines between the first two `---` lines. */
function parseFrontmatter(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0] !== '---') return null;
  const end = lines.indexOf('---', 1);
  if (end === -1) return null;
  const data = {};
  for (const line of lines.slice(1, end)) {
    const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (m) data[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return data;
}

function* walk(root, dir = root) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    const rel = relative(root, abs).split(sep).join('/');
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || rel === 'tests/fixtures') continue;
      yield* walk(root, abs);
    } else {
      yield rel;
    }
  }
}

export function validatePlugin(root) {
  const errors = [];

  const plugin = readJson(root, '.claude-plugin/plugin.json', errors);
  const market = readJson(root, '.claude-plugin/marketplace.json', errors);
  const pkg = readJson(root, 'package.json', errors);

  const versions = {
    'plugin.json': plugin?.version,
    'marketplace.json': market?.plugins?.[0]?.version,
    'package.json': pkg?.version,
  };
  if (plugin && market && pkg) {
    if (new Set(Object.values(versions)).size !== 1) {
      const detail = Object.entries(versions).map(([k, v]) => `${k}=${v}`).join(', ');
      errors.push(`version drift: ${detail}`);
    }
  }

  const skillsDir = join(root, 'skills');
  if (existsSync(skillsDir)) {
    for (const name of readdirSync(skillsDir).sort()) {
      const rel = `skills/${name}/SKILL.md`;
      const file = join(root, rel);
      if (!existsSync(file)) continue;
      const fm = parseFrontmatter(readFileSync(file, 'utf8'));
      if (!fm) {
        errors.push(`${rel}: missing frontmatter`);
        continue;
      }
      if (!fm.name) errors.push(`${rel}: name is required`);
      if (!fm.description) errors.push(`${rel}: description is required`);
      else if ([...fm.description].length > DESCRIPTION_MAX) {
        errors.push(`${rel}: description must be at most ${DESCRIPTION_MAX} characters`);
      }
      if (fm['disable-model-invocation'] !== 'true') {
        errors.push(`${rel}: disable-model-invocation must be true`);
      }
    }
  }

  if (existsSync(join(root, 'agents'))) {
    errors.push('agents/ is not allowed (idle context cost)');
  }

  for (const rel of walk(root)) {
    const dot = rel.lastIndexOf('.');
    if (dot !== -1 && BINARY_EXTENSIONS.has(rel.slice(dot).toLowerCase())) {
      errors.push(`binary file not allowed: ${rel}`);
    }
  }

  const readme = join(root, 'README.md');
  const words = existsSync(readme) ? readFileSync(readme, 'utf8').split(/\s+/).filter(Boolean).length : 0;
  if (words < README_MIN_WORDS) errors.push(`README must have at least ${README_MIN_WORDS} words`);

  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const errors = validatePlugin(root);
  if (errors.length) {
    for (const e of errors) console.error(e);
    process.exit(1);
  }
  console.log('plugin ok');
}
