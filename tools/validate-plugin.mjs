#!/usr/bin/env node
// Validates the Claude Code plugin layout and manifests. Runtime imports: node:* only.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listFiles, readText } from '../src/files.mjs';
import { parseFrontmatter } from '../src/frontmatter.mjs';

const BINARY_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp', '.pdf', '.zip']);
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
    for (const entry of readdirSync(skillsDir, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) {
      if (!entry.isDirectory()) continue;
      const rel = `skills/${entry.name}/SKILL.md`;
      const text = readText(root, rel);
      if (text === null) {
        errors.push(`skills/${entry.name}: SKILL.md missing`);
        continue;
      }
      const { data: fm, error } = parseFrontmatter(text);
      if (error) {
        errors.push(`${rel}: invalid frontmatter (${error})`);
        continue;
      }
      if (!fm) {
        errors.push(`${rel}: missing frontmatter`);
        continue;
      }
      if (!fm.name) errors.push(`${rel}: name is required`);
      if (!fm.description) errors.push(`${rel}: description is required`);
      else if ([...String(fm.description)].length > DESCRIPTION_MAX) {
        errors.push(`${rel}: description must be at most ${DESCRIPTION_MAX} characters`);
      }
      if (fm['disable-model-invocation'] !== true) {
        errors.push(`${rel}: disable-model-invocation must be true`);
      }
    }
  }

  if (existsSync(join(root, 'agents'))) {
    errors.push('agents/ is not allowed (idle context cost)');
  }

  // What ships is what git tracks; outside a git repo every walked file counts.
  const inventory = listFiles(root);
  const shipped = [...(inventory.git ? inventory.tracked : inventory.all)].sort();
  for (const rel of shipped) {
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    if (name === '.DS_Store') errors.push(`.DS_Store file not allowed: ${rel}`);
    if (rel.startsWith('tests/fixtures/')) continue; // synthetic test data, never packaged
    const dot = name.lastIndexOf('.');
    if (dot !== -1 && BINARY_EXTENSIONS.has(name.slice(dot).toLowerCase())) {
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
