#!/usr/bin/env node
// PostToolUse hook for this repository's Claude Code sessions: after an Edit or Write of a .mjs or .js file, runs
// `node --check` on it. A syntax error is printed to stderr with exit code 2, which Claude Code shows to the model;
// anything else exits 0 silently. Wired in .claude/settings.json. node:* only.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

let input = {};
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
const file = input?.tool_input?.file_path;
if (typeof file !== 'string' || !/\.(?:mjs|js)$/.test(file) || !existsSync(file)) process.exit(0);
const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
if (res.status !== 0) {
  process.stderr.write(`node --check ${file} failed:\n${res.stderr}`);
  process.exit(2);
}
