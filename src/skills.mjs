// Skills of a directory: what each one costs in the always-visible skill listing.
// Runtime imports: node:* and sibling modules only.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readText } from './files.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { charCount, estimateTokens } from './tokens.mjs';

const SKILLS_DIR = '.claude/skills';

function normDir(dir) {
  const d = String(dir ?? '')
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/\/+$/, '');
  return d === '.' ? '' : d;
}

const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** First paragraph of a skill body: Claude Code uses it when `description` is missing. */
function firstParagraph(body) {
  return (body.trim().split(/\n\s*\n/)[0] ?? '').trim();
}

/**
 * Skills of `<dir>/.claude/skills/<name>/SKILL.md`, sorted by folder name. Paths are POSIX, relative to `root`.
 * - `modelInvocable`: false only with `disable-model-invocation: true`. Such a skill costs nothing at idle.
 * - `descChars`: characters of the listing entry the model sees, `description` plus `when_to_use`
 *   (a missing `description` falls back to the first paragraph of the body).
 * - `tokens` (estimated): `name` + description + `when_to_use`, only for a model-invocable skill, else 0.
 * - `parseError`: why the frontmatter did not parse, else null. Such a skill counts as model-invocable
 *   (the conservative reading) and is costed by its folder name alone.
 * Compatible with `ctx.listSkills` of `lazyAreas`.
 */
export function listSkills(root, dir) {
  const base = normDir(dir);
  const skillsRel = base ? `${base}/${SKILLS_DIR}` : SKILLS_DIR;
  let names;
  try {
    names = readdirSync(join(root, skillsRel)).sort();
  } catch {
    return [];
  }
  const out = [];
  for (const folder of names) {
    const path = `${skillsRel}/${folder}/SKILL.md`;
    try {
      if (!statSync(join(root, path)).isFile()) continue;
    } catch {
      continue;
    }
    const raw = readText(root, path);
    if (raw === null) continue;
    const fm = parseFrontmatter(raw);
    if (fm.error) {
      out.push({ name: folder, path, modelInvocable: true, descChars: 0, tokens: estimateTokens(folder), parseError: fm.error });
      continue;
    }
    const data = fm.data ?? {};
    const name = text(data.name) || folder;
    const description = text(data.description) || firstParagraph(fm.body);
    const whenToUse = text(data['when_to_use']);
    const modelInvocable = data['disable-model-invocation'] !== true;
    out.push({
      name,
      path,
      modelInvocable,
      descChars: charCount(description) + charCount(whenToUse),
      tokens: modelInvocable ? estimateTokens([name, description, whenToUse].filter(Boolean).join(' ')) : 0,
      parseError: null,
    });
  }
  return out;
}
