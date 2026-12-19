import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAgentsMdBridge } from '../src/findings/loading.mjs';
import { scan } from '../src/scan.mjs';
import { makeRepo, tempDir } from './helpers.mjs';

const HOME = tempDir('agent-setup-home-');
const run = (files) => scan(makeRepo(files), { home: HOME });
const pb001 = (r) => r.findings.filter((f) => f.id === 'PB001');
const BIG = `# Rules\n\n${'Keep functions small and name things after what they do. '.repeat(120)}\n`; // over 1,000 tokens

test('isAgentsMdBridge: the AGENTS.md next to a CLAUDE.md or .claude/CLAUDE.md, nothing else', () => {
  assert.equal(isAgentsMdBridge('CLAUDE.md', 'AGENTS.md'), true);
  assert.equal(isAgentsMdBridge('svc/CLAUDE.md', 'svc/AGENTS.md'), true);
  assert.equal(isAgentsMdBridge('.claude/CLAUDE.md', 'AGENTS.md'), true, 'the area of .claude/CLAUDE.md is its parent');
  assert.equal(isAgentsMdBridge('svc/.claude/CLAUDE.md', 'svc/AGENTS.md'), true);
  assert.equal(isAgentsMdBridge('CLAUDE.md', 'docs/AGENTS.md'), false);
  assert.equal(isAgentsMdBridge('svc/CLAUDE.md', 'AGENTS.md'), false, 'the root AGENTS.md is not the one next to svc/CLAUDE.md');
  assert.equal(isAgentsMdBridge('AGENTS.md', 'docs/AGENTS.md'), false, 'only a CLAUDE.md bridges');
  assert.equal(isAgentsMdBridge('CLAUDE.md', 'docs/guide.md'), false);
});

test('PB001: @AGENTS.md from the CLAUDE.md next to it is the documented bridge, not an eager import', () => {
  assert.deepEqual(pb001(run({ 'CLAUDE.md': '@AGENTS.md\n', 'AGENTS.md': BIG })), []);
  assert.deepEqual(pb001(run({ '.claude/CLAUDE.md': '@../AGENTS.md\n', 'AGENTS.md': BIG })), [], '.claude/CLAUDE.md bridges to the AGENTS.md of the repository root');
  assert.deepEqual(pb001(run({ 'CLAUDE.md': '# Root\n', 'svc/CLAUDE.md': '@AGENTS.md\n', 'svc/AGENTS.md': BIG })), []);
});

test('PB001 still fires for other imports, including from the bridged AGENTS.md', () => {
  const other = pb001(run({ 'CLAUDE.md': '@docs/guide.md\n', 'docs/guide.md': BIG }));
  assert.equal(other.length, 1);
  assert.equal(other[0].severity, 'high');
  const farAway = pb001(run({ 'CLAUDE.md': '@docs/AGENTS.md\n', 'docs/AGENTS.md': BIG }));
  assert.equal(farAway.length, 1, 'an AGENTS.md in another directory is just a large document');
  const chained = pb001(run({ 'CLAUDE.md': '@AGENTS.md\n', 'AGENTS.md': '# Rules\n\n@docs/history.md\n', 'docs/history.md': BIG }));
  assert.equal(chained.length, 1, 'the bridge is exempt, what AGENTS.md pulls in is not');
  assert.equal(chained[0].file, 'AGENTS.md');
});
