// PB029 personal-only knowledge: one finding per item `personalKnowledge` (src/personal-knowledge.mjs) reports.
// Every string here is a name, a count, a line or a repository identifier; personal text never reaches a finding.
// Runtime imports: sibling modules only.
import { finding, fmt, plural } from './common.mjs';

const list = (xs) => xs.map((x) => `\`${x}\``).join(', ');

export function personalFindings(core) {
  const out = [];
  for (const it of core.personalKnowledge?.items ?? []) {
    switch (it.kind) {
      case 'memory': {
        const shared = it.total - it.byType.user;
        const stale = it.stale?.count ?? 0;
        if (shared === 0) break;
        const parts = ['project', 'feedback', 'reference', 'other'].filter((t) => it.byType[t] > 0).map((t) => `${t} ${it.byType[t]}`);
        out.push(finding('PB029', {
          file: it.path,
          key: 'memory',
          severity: 'medium',
          message: `${plural(shared, 'note')} about this repository live only in your auto memory (${parts.join(', ')}); teammates' sessions never see them${stale ? `; ${fmt(stale)} of them ${stale === 1 ? 'names' : 'name'} paths the repository no longer has` : ''}.`,
          evidence: `${it.path}: ${fmt(it.total)} notes, ${fmt(it.chars)} characters; by type ${Object.entries(it.byType).filter(([, n]) => n > 0).map(([t, n]) => `${t} ${n}`).join(', ')}${it.classes ? `; classes: team ${it.classes.team}, security ${it.classes.security}, personal ${it.classes.personal}` : ''}${stale ? `; stale: ${it.stale.names.join(', ')}${stale > it.stale.names.length ? ` and ${stale - it.stale.names.length} more` : ''}` : ''}`,
        }));
        break;
      }
      case 'skill':
        out.push(finding('PB029', {
          file: it.path,
          key: `skill|${it.name}`,
          message: `Your personal skill \`${it.name}\` names this repository (${list(it.matched)}), but it lives in ~/.claude/skills: only you can run it here.`,
          evidence: `matched: ${it.matched.join(', ')}`,
        }));
        break;
      case 'rule-paths':
        out.push(finding('PB029', {
          file: it.path,
          key: `rule-paths|${it.path}`,
          message: `Your personal rule ${it.path} loads in this repository through its paths (${list(it.globs)} match ${list(it.matched)}); teammates' sessions do not get it.`,
          evidence: `paths: ${it.globs.join(', ')}; first match: ${it.matched[0]}`,
        }));
        break;
      case 'rule':
        out.push(finding('PB029', {
          file: it.path,
          key: `rule|${it.path}`,
          message: `Your personal rule ${it.path} names this repository (${list(it.matched)}) and loads in every session of yours, but in nobody else's.`,
          evidence: `matched: ${it.matched.join(', ')}`,
        }));
        break;
      case 'claude-md':
        out.push(finding('PB029', {
          file: it.path,
          line: it.line,
          key: `claude-md|${it.section}`, // the section's first line, hashed into the fingerprint only
          severity: 'low',
          message: `The section at line ${it.line} of ~/.claude/CLAUDE.md names this repository (${list(it.matched)}): only your sessions get it.`,
          evidence: `matched: ${it.matched.join(', ')}`,
        }));
        break;
      case 'untracked':
        out.push(finding('PB029', {
          file: it.path,
          key: `untracked|${it.path}`,
          message: `${plural(it.count, 'file')} under ${it.path} exist on this machine but git does not track them (${list(it.matched)}); a clone does not have them.`,
          evidence: `untracked: ${it.matched.join(', ')}${it.count > it.matched.length ? ` and ${it.count - it.matched.length} more` : ''}`,
        }));
        break;
      case 'local-hooks':
        out.push(finding('PB029', {
          file: it.path,
          key: `local-hooks|${it.matched.join(',')}`,
          severity: 'low',
          message: `Hook events ${list(it.matched)} are only in ${it.path}, which git does not share; teammates' sessions run without them.`,
          evidence: `local-only hook events: ${it.matched.join(', ')}`,
        }));
        break;
      case 'mcp':
        out.push(finding('PB029', {
          file: it.matched[0],
          key: `mcp|${it.name}`,
          message: `${it.matched[0]} names the MCP server \`${it.name}\`, which only your ~/.claude.json configures (user or local scope) and .mcp.json does not; teammates' sessions do not have it.`,
          evidence: `server ${it.name}: in ~/.claude.json, not in .mcp.json`,
        }));
        break;
      default:
        break;
    }
  }
  return out;
}
