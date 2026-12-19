import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOG } from '../src/catalog.mjs';
import { modeOf } from '../src/check.mjs';
import { scan } from '../src/scan.mjs';
import { makeRepo, materialize, tempDir } from './helpers.mjs';

const HOME = tempDir('agent-setup-home-');
const run = (root, opts = {}) => scan(root, { home: HOME, ...opts });
const byId = (r, id) => r.findings.filter((f) => f.id === id);
const hooks = (events) => Object.fromEntries(events.map((e) => [e, [{ hooks: [{ type: 'command', command: 'echo x' }] }]]));
const settings = (deny, events) => JSON.stringify({ permissions: { deny }, hooks: hooks(events) });

test('catalog: PB027 high and PB028 medium, deterministic, both warn by default', () => {
  const c = Object.fromEntries(CATALOG.map((x) => [x.id, x]));
  assert.deepEqual([c.PB027.name, c.PB027.severity, c.PB027.kind], ['guardrail-lost-in-subdirectory', 'high', 'det']);
  assert.deepEqual([c.PB028.name, c.PB028.severity, c.PB028.kind], ['ancestor-import-lost', 'medium', 'det']);
  assert.ok(c.PB027.effort && c.PB028.effort);
  assert.equal(modeOf({}, 'PB027'), 'warn');
  assert.equal(modeOf({}, 'PB028'), 'warn');
});

test('subdir-traps: PB027 for services/api (2 deny, 1 hook event), none for services/web; local hook not counted', () => {
  const r = run(materialize('subdir-traps'));
  const pb027 = byId(r, 'PB027');
  assert.equal(pb027.length, 1);
  const f = pb027[0];
  assert.equal(f.severity, 'high');
  assert.equal(f.file, '.claude/settings.json');
  assert.match(f.message, /Sessions started in services\/api run without 2 deny rules and 1 blocking hook event that \.claude\/settings\.json defines/);
  assert.match(f.message, /measured on Claude Code 2\.1\.353 for an InstructionsLoaded hook and a Read deny rule; other rule types untested/);
  assert.match(f.evidence, /2 deny rules, 1 hook event \(PreToolUse\)/);
  assert.match(f.evidence, /services\/api\/\.claude\/settings\.json absent/);
  assert.doesNotMatch(f.evidence + f.message, /echo|terraform|PostToolUse/, 'no hook command, no local event');
  assert.ok(f.line !== null);
  assert.ok(!r.findings.some((x) => x.id === 'PB027' && /services\/web/.test(x.message)));
});

test('subdir-traps: PB028 for the root CLAUDE.md in api and in web, key = file|start dir', () => {
  const r = run(materialize('subdir-traps'));
  const pb028 = byId(r, 'PB028');
  assert.deepEqual(pb028.map((f) => f.message.match(/started in (\S+)/)[1]).sort(), ['services/api', 'services/web']);
  for (const f of pb028) {
    assert.equal(f.file, 'CLAUDE.md');
    assert.equal(f.severity, 'medium');
    assert.equal(f.line, 5);
    assert.match(f.evidence, /^CLAUDE\.md: docs\/conventions\.md; start directory services\//);
  }
  assert.equal(new Set(pb028.map((f) => f.fingerprint)).size, 2, 'one fingerprint per start directory');
});

test('PB028 is silent when facts.ancestorImportsLoad is true', () => {
  const root = materialize('subdir-traps');
  writeFileSync(join(root, '.agent-setup.json'), JSON.stringify({ facts: { ancestorImportsLoad: true } }));
  const r = run(root);
  assert.equal(byId(r, 'PB028').length, 0);
  assert.equal(byId(r, 'PB027').length, 1, 'PB027 does not depend on that fact');
});

test('PB027: a partial copy still loses what it lacks; configured startDirs count; root-only repository has none', () => {
  const root = makeRepo({
    'CLAUDE.md': '# Root\n',
    '.claude/settings.json': settings(['Read(./a/**)', 'Read(./b/**)'], ['PreToolUse', 'PostToolUse']),
    'pkg/CLAUDE.md': '# Pkg\n',
    'pkg/.claude/settings.json': settings(['Read(./a/**)'], ['PreToolUse']),
    'tools/x.txt': 'x\n',
    '.agent-setup.json': JSON.stringify({ startDirs: ['', 'pkg', 'tools'] }),
  });
  const pb027 = byId(run(root), 'PB027');
  assert.equal(pb027.length, 2);
  const pkg = pb027.find((f) => /started in pkg /.test(f.message));
  assert.match(pkg.message, /without 1 deny rule and 1 other hook event/);
  assert.match(pkg.evidence, /lost in pkg: 1 deny, 0 blocking hook events, 1 other hook event \(PostToolUse\)/);
  assert.match(pb027.find((f) => /started in tools /.test(f.message)).message, /without 2 deny rules, 1 blocking hook event and 1 other hook event/);
  assert.equal(byId(run(makeRepo({ 'CLAUDE.md': '# Root\n', '.claude/settings.json': settings(['Read(./a)'], ['PreToolUse']) })), 'PB027').length, 0);
});

test('PB027 and PB022 do not report the same hook gap', () => {
  const files = { 'CLAUDE.md': '# Root\n', '.prettierrc': '{}', 'web/CLAUDE.md': '# Web\n' };
  const withRootHook = run(makeRepo({ ...files, '.claude/settings.json': settings([], ['PostToolUse']) }));
  assert.equal(byId(withRootHook, 'PB027').length, 1, 'the lost root hook is PB027');
  assert.equal(byId(withRootHook, 'PB022').length, 0, 'and not PB022 again');
  const noRootHook = run(makeRepo(files));
  assert.equal(byId(noRootHook, 'PB027').length, 0);
  assert.equal(byId(noRootHook, 'PB022').length, 1, 'with no root hook the gap is PB022 alone');
});

test('PB028: nested ancestors, .claude/CLAUDE.md, import cap at 5, missing and personal targets ignored', () => {
  const imports = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((n) => `@../../docs/${n}.md`).join('\n');
  const files = {
    'CLAUDE.md': `# Root\n<!-- @docs/hidden.md -->\n@docs/gone.md\n@~/personal.md\n`,
    'services/.claude/CLAUDE.md': `# Services\n\n${imports}\n`,
    'services/api/CLAUDE.md': '# Api\n',
    'docs/hidden.md': 'h\n',
  };
  for (const n of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) files[`docs/${n}.md`] = `${n}\n`;
  const pb028 = byId(run(makeRepo(files)), 'PB028');
  assert.equal(pb028.length, 1, 'root imports are a comment, a missing file and a personal file: nothing lost');
  assert.equal(pb028[0].file, 'services/.claude/CLAUDE.md');
  assert.match(pb028[0].message, /imports 7 files/);
  assert.match(pb028[0].evidence, /docs\/a\.md, docs\/b\.md, docs\/c\.md, docs\/d\.md, docs\/e\.md and 2 more; start directory services\/api$/);
});

test('PB027 confidence: high for a Read deny rule or an InstructionsLoaded hook, medium for other kinds', () => {
  const repo = (deny, events) => makeRepo({ 'CLAUDE.md': '# Root\n', '.claude/settings.json': settings(deny, events), 'pkg/CLAUDE.md': '# Pkg\n' });
  assert.equal(byId(run(repo(['Read(./s/**)'], [])), 'PB027')[0].confidence, 'high');
  assert.equal(byId(run(repo([], ['InstructionsLoaded'])), 'PB027')[0].confidence, 'high');
  assert.equal(byId(run(repo(['Bash(rm:*)'], ['PreToolUse'])), 'PB027')[0].confidence, 'medium');
  assert.equal(byId(run(repo(['Bash(rm:*)', 'Read(./s/**)'], [])), 'PB027')[0].confidence, 'high', 'one measured kind in the lost set is enough');
});

test('PB027 says "does not parse" when the start directory settings exist but are invalid JSON', () => {
  const root = makeRepo({
    'CLAUDE.md': '# Root\n',
    '.claude/settings.json': settings(['Read(./s/**)'], []),
    'pkg/CLAUDE.md': '# Pkg\n',
    'pkg/.claude/settings.json': '{ "permissions": ',
  });
  const f = byId(run(root), 'PB027')[0];
  assert.match(f.evidence, /pkg\/\.claude\/settings\.json does not parse/);
  assert.doesNotMatch(f.evidence, /absent/);
});

test('PB028 drops imports the start directory imports itself (directly or through its imports); nothing left, no finding', () => {
  const files = {
    'CLAUDE.md': '# Root\n\n@docs/a.md\n@docs/b.md\n@docs/c.md\n',
    'pkg/CLAUDE.md': '# Pkg\n\n@../docs/a.md\n@notes.md\n',
    'pkg/notes.md': 'see @../docs/b.md\n',
    'docs/a.md': 'a\n',
    'docs/b.md': 'b\n',
    'docs/c.md': 'c\n',
  };
  const f = byId(run(makeRepo(files)), 'PB028');
  assert.equal(f.length, 1);
  assert.match(f[0].message, /imports 1 file,/);
  assert.match(f[0].evidence, /^CLAUDE\.md: docs\/c\.md;/);
  const none = byId(run(makeRepo({ ...files, 'CLAUDE.md': '# Root\n\n@docs/a.md\n' })), 'PB028');
  assert.deepEqual(none, []);
});

test('PB028 ignores an absolute import: it points outside the repository', () => {
  const r = run(makeRepo({ 'CLAUDE.md': '# Root\n\n@/etc/hosts\n@C:/Windows/win.ini\n', 'pkg/CLAUDE.md': '# Pkg\n' }));
  assert.deepEqual(byId(r, 'PB028'), []);
});

test('PB027: sharedDenyApplyBelowRoot drops the deny half, sharedSettingsApplyBelowRoot the hook half, both silence it', () => {
  const at = (facts) => {
    const root = materialize('subdir-traps');
    writeFileSync(join(root, '.agent-setup.json'), JSON.stringify({ facts }));
    return run(root);
  };
  const hooksApply = byId(at({ sharedSettingsApplyBelowRoot: true }), 'PB027');
  assert.equal(hooksApply.length, 1);
  assert.match(hooksApply[0].message, /run without 2 deny rules that/);
  assert.match(hooksApply[0].evidence, /not counted, measured as applying below the root: hooks \(facts\.sharedSettingsApplyBelowRoot\)/);
  const denyApplies = byId(at({ sharedDenyApplyBelowRoot: true }), 'PB027');
  assert.equal(denyApplies.length, 1);
  assert.match(denyApplies[0].message, /run without 1 blocking hook event that/);
  assert.match(denyApplies[0].evidence, /^\.claude\/settings\.json: 2 deny rules, 1 hook event/, 'the evidence still counts what the root defines');
  const both = at({ sharedSettingsApplyBelowRoot: true, sharedDenyApplyBelowRoot: true });
  assert.equal(byId(both, 'PB027').length, 0);
  assert.equal(byId(both, 'PB028').length, 2, 'PB028 does not depend on those facts');
  assert.equal(both.facts.sharedDenyApplyBelowRoot, true);
});

test('PB027: only blocking events and deny rules are guardrails; a tracker alone is a low finding about hooks', () => {
  const repo = (deny, events) => makeRepo({ 'CLAUDE.md': '# Root\n', '.claude/settings.json': settings(deny, events), 'pkg/CLAUDE.md': '# Pkg\n' });
  for (const event of ['PreToolUse', 'UserPromptSubmit', 'Stop', 'PermissionRequest']) {
    const f = byId(run(repo([], [event])), 'PB027')[0];
    assert.equal(f.severity, 'high', event);
    assert.match(f.message, /run without 1 blocking hook event that/);
  }
  for (const event of ['PostToolUse', 'SessionStart', 'Notification', 'SubagentStart']) {
    const f = byId(run(repo([], [event])), 'PB027')[0];
    assert.equal(f.severity, 'low', event);
    assert.match(f.message, /run without 1 other hook event that/);
    assert.match(f.message, /a lost hook, not a lost guardrail/);
    assert.doesNotMatch(f.message.replace('a lost hook, not a lost guardrail', ''), /guardrail/);
  }
  const mixed = byId(run(repo([], ['PostToolUse', 'PreToolUse'])), 'PB027')[0];
  assert.equal(mixed.severity, 'high', 'one blocking event among the lost ones is enough');
  assert.match(mixed.message, /1 blocking hook event and 1 other hook event/);
  assert.equal(byId(run(repo(['Bash(rm:*)'], ['PostToolUse'])), 'PB027')[0].severity, 'high', 'a deny rule is a guardrail');
});

test('PB028: a CLAUDE.md that only bridges to its AGENTS.md is high and says the root instructions are lost', () => {
  const r = run(makeRepo({ 'CLAUDE.md': '@AGENTS.md\n', 'AGENTS.md': '# Rules\n\nNever push to main.\n', 'pkg/CLAUDE.md': '# Pkg\n' }));
  const f = byId(r, 'PB028');
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'high');
  assert.equal(f[0].message, 'CLAUDE.md is a bridge to AGENTS.md; sessions started in pkg get none of the root instructions (measured: AGENTS.md is not loaded for a session started below the importing file).');
  assert.match(f[0].evidence, /^CLAUDE\.md: AGENTS\.md; start directory pkg; the file holds 0 characters besides the imports$/);
});

test('PB028: a bridge with a little text still counts; a file with real content, or an import of another file, stays medium', () => {
  const pkg = { 'pkg/CLAUDE.md': '# Pkg\n' };
  const small = byId(run(makeRepo({ 'CLAUDE.md': '# Claude\n\nSee below.\n\n@AGENTS.md\n', 'AGENTS.md': 'x\n', ...pkg })), 'PB028')[0];
  assert.equal(small.severity, 'high');
  const long = `# Claude\n\n${'Use the repository conventions and ask before large changes. '.repeat(6)}\n\n@AGENTS.md\n`;
  const withText = byId(run(makeRepo({ 'CLAUDE.md': long, 'AGENTS.md': 'x\n', ...pkg })), 'PB028')[0];
  assert.equal(withText.severity, 'medium');
  assert.match(withText.message, /imports 1 file,/);
  const other = byId(run(makeRepo({ 'CLAUDE.md': '@docs/conventions.md\n', 'docs/conventions.md': 'x\n', ...pkg })), 'PB028')[0];
  assert.equal(other.severity, 'medium', 'a bridge to a file other than AGENTS.md is the ordinary case');
  const nestedBridge = byId(run(makeRepo({ 'CLAUDE.md': '# Root\n', 'svc/CLAUDE.md': '@AGENTS.md\n', 'svc/AGENTS.md': 'x\n', 'svc/api/CLAUDE.md': '# Api\n' })), 'PB028')[0];
  assert.match(nestedBridge.message, /^svc\/CLAUDE\.md is a bridge to AGENTS\.md; sessions started in svc\/api get none of the instructions of svc /);
});

test('PB028: no finding when the start directory imports the root AGENTS.md itself', () => {
  const r = run(makeRepo({ 'CLAUDE.md': '@AGENTS.md\n', 'AGENTS.md': 'x\n', 'pkg/CLAUDE.md': '@../AGENTS.md\n' }));
  assert.deepEqual(byId(r, 'PB028'), []);
});

test('PB028: the bridge label only when AGENTS.md is the only import; otherwise "also imports"', () => {
  const pkg = { 'pkg/CLAUDE.md': '# Pkg\n' };
  const only = byId(run(makeRepo({ 'CLAUDE.md': '@AGENTS.md\n', 'AGENTS.md': 'x\n', ...pkg })), 'PB028')[0];
  assert.match(only.message, /^CLAUDE\.md is a bridge to AGENTS\.md;/);
  const more = byId(run(makeRepo({ 'CLAUDE.md': '@AGENTS.md\n@docs/big.md\n', 'AGENTS.md': 'x\n', 'docs/big.md': 'y\n', ...pkg })), 'PB028')[0];
  assert.doesNotMatch(more.message, /is a bridge/);
  assert.match(more.message, /^CLAUDE\.md imports AGENTS\.md and also 1 other file, and has almost no text of its own;/);
  assert.equal(more.severity, 'high');
});
