// Findings about the knowledge itself: decision history in context (PB011), decision records (PB012, PB013, PB025),
// stale framework claims (PB014), the rule registry (PB019) and an untouched `/init` file (PB021).
// Layout is never a finding by itself: every check here needs records or claims that exist.
// Runtime imports: node:* and sibling modules only.
import { execFileSync } from 'node:child_process';
import { readText } from '../files.mjs';
import { stripHtmlComments } from '../loadmodel.mjs';
import { finding, fmt, lineAt, plural, quote } from './common.mjs';

const KNOWN_STATUS = /^(?:accepted|proposed|rejected|deprecated|superseded)/;
const INIT_HEADER = /This file provides guidance to Claude Code \(claude\.ai\/code\) when working with code in this repository/;
const FOSSIL_LATER_COMMITS = 20;
const DRIFT_NAMES = { nuxt: 'Nuxt', vue: 'Vue', react: 'React', next: 'Next.js', '@angular/core': 'Angular', typescript: 'TypeScript', vite: 'Vite', '.NET': '.NET' };

function historyInStartup(core) {
  const out = [];
  const records = new Set(core.adr.records.map((r) => r.path));
  const embedded = new Set(core.adr.embedded.map((e) => e.path));
  const seen = new Set();
  for (const d of core.startDirs) {
    for (const f of d.startup) {
      if (f.status !== 'ok' || f.personal || seen.has(f.path)) continue;
      seen.add(f.path);
      const text = core.texts.get(f.path)?.text ?? readText(core.root, f.path) ?? '';
      const heading = new RegExp(core.loc.adrHeading.source, 'gm');
      const headings = [...stripHtmlComments(text).matchAll(heading)].length;
      const isRecord = records.has(f.path);
      if (!isRecord && !embedded.has(f.path) && headings < 3) continue;
      const what = isRecord ? 'is a decision record' : `holds ${plural(headings, 'ADR heading')}`;
      out.push(finding('PB011', {
        key: 'startup',
        file: f.path,
        line: null,
        message: `${f.path} ${what} and loads at every session start (${fmt(f.tokens)} estimated tokens).`,
        evidence: `${f.path}: ${f.reason === 'import' ? `imported by ${f.importedBy}` : 'startup file'}, ${fmt(f.chars)} chars`,
        tokens: f.tokens,
        severity: f.tokens >= 1000 ? 'high' : 'medium',
      }));
    }
  }
  return out;
}

function adrFindings(core) {
  const out = [];
  const adr = core.adr;
  const embedded = new Set(adr.embedded.map((e) => e.path));
  const fileRecords = adr.records.filter((r) => !embedded.has(r.path));

  if (fileRecords.length >= 3 && adr.decisionsView === null) {
    out.push(finding('PB012', {
      key: 'decisions-view',
      file: fileRecords[0].path,
      line: null,
      message: `${plural(fileRecords.length, 'decision record')} in ${adr.locations.join(', ')} and no file lists them for a reader.`,
      evidence: `no index (README.md, index.md, decisions.md or ${core.config.rulesIndex}) mentions at least half of the records`,
      confidence: 'medium',
    }));
  }

  const numbers = new Set(adr.records.map((r) => parseInt(r.id.slice(4), 10)));
  const withStatus = adr.records.filter((r) => r.status !== null).length;
  for (const r of adr.records) {
    if (r.status === null) {
      if (withStatus === 0) continue; // a repository that never writes statuses is consistent
      out.push(finding('PB013', { file: r.path, line: r.line, key: `no-status:${r.id}`, message: `${r.id} (${r.title}) has no status, while ${plural(withStatus, 'other record')} do.`, evidence: `${r.path}:${r.line}: no Status line or heading` }));
      continue;
    }
    const by = /^superseded by (\d+)/.exec(r.status);
    if (by && !numbers.has(parseInt(by[1], 10))) {
      out.push(finding('PB013', { file: r.path, line: r.line, key: `dangling:${r.id}`, message: `${r.id} is ${r.status}, but no record has that number.`, evidence: `${r.path}:${r.line}: status ${quote(r.status)}` }));
    } else if (!KNOWN_STATUS.test(r.status)) {
      out.push(finding('PB013', { file: r.path, line: r.line, key: `unknown:${r.id}`, message: `${r.id} has the status ${quote(r.status)}, which is not one of proposed, accepted, rejected, deprecated or superseded.`, evidence: `${r.path}:${r.line}: status ${quote(r.status)}`, confidence: 'medium' }));
    }
  }

  for (const r of fileRecords) {
    if (r.hasRejectedAlternatives) continue;
    out.push(finding('PB025', {
      key: r.id,
      file: r.path,
      line: r.line,
      message: `${r.id} (${r.title}) does not list the alternatives it rejected.`,
      evidence: `${r.path}: no "Alternatives", "Options considered" or "Rejected options" heading or bold label`,
      confidence: 'medium',
    }));
  }
  return out;
}

function driftFindings(core) {
  return core.drift.map((d) => {
    const name = DRIFT_NAMES[d.name] ?? d.name;
    const text = core.texts.get(d.path)?.text ?? readText(core.root, d.path) ?? '';
    return finding('PB014', {
      key: `${d.name}:${d.claimed}`,
      file: d.path,
      line: d.line,
      message: `${d.path} says ${name} ${d.claimed}, but the repository uses ${name} ${d.actual}.`,
      evidence: `${d.path}:${d.line}: ${quote(lineAt(text, d.line))}`,
    });
  });
}

/**
 * Identity of a registry issue without its line: the row id with its occurrence (a duplicated id has two rows),
 * the issue code and what it is about (the check name or the ADR).
 */
function registryKey(reg, issue) {
  if (issue.code === 'parse') return `parse:${issue.detail}`;
  const same = reg.rows.filter((r) => r.id === issue.id).map((r) => r.line).sort((a, b) => a - b);
  const subject = /check "([^"]+)"/.exec(issue.detail)?.[1] ?? /^(ADR-\d+)/.exec(issue.detail)?.[1] ?? '';
  return `${issue.id}#${same.indexOf(issue.line)}:${issue.code}:${subject}`;
}

function registryFindings(core) {
  const reg = core.registry;
  if (reg.path === null) return [];
  return reg.issues
    .filter((i) => i.code !== 'parse' || reg.rows.length > 0) // a file with no rule table is not a registry
    .map((i) =>
      finding('PB019', {
        file: reg.path,
        line: i.line,
        key: registryKey(reg, i),
        message: `${reg.path}${i.id ? ` row ${i.id}` : ''}: ${i.detail}.`,
        evidence: `${reg.path}:${i.line}: ${quote(lineAt(readText(core.root, reg.path), i.line))}`,
      }),
    );
}

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
}

function fossilFindings(core) {
  if (!core.files.git || !core.files.tracked.has('CLAUDE.md')) return [];
  const text = readText(core.root, 'CLAUDE.md') ?? '';
  if (!INIT_HEADER.test(text)) return [];
  try {
    const commits = git(core.root, ['log', '--format=%H', '--', 'CLAUDE.md']).split('\n').filter(Boolean);
    if (commits.length !== 1) return [];
    const later = Number(git(core.root, ['rev-list', '--count', `${commits[0]}..HEAD`]));
    if (!(later >= FOSSIL_LATER_COMMITS)) return [];
    const line = text.split('\n').findIndex((l) => INIT_HEADER.test(l)) + 1;
    return [
      finding('PB021', {
        key: 'init',
        file: 'CLAUDE.md',
        line,
        message: `CLAUDE.md still carries the /init header, has one commit in its history, and ${fmt(later)} commits came after it.`,
        evidence: `CLAUDE.md:${line}: ${quote(lineAt(text, line))}; git log shows 1 commit for the file`,
        confidence: 'medium',
      }),
    ];
  } catch {
    return [];
  }
}

export function knowledgeFindings(core) {
  return [...historyInStartup(core), ...adrFindings(core), ...driftFindings(core), ...registryFindings(core), ...fossilFindings(core)];
}
