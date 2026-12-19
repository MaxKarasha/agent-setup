#!/usr/bin/env node
// PostToolUse hook for this repository's Claude Code sessions: after an Edit or Write of a .mjs file, or of a .js file
// in a package with "type": "module", runs `node --check` on it. A syntax error is printed to stderr with exit code 2,
// which Claude Code shows to the model; anything else exits 0 silently. A .js file outside an ES module package is
// skipped: Node 20 would read it as CommonJS and report ES module syntax as an error. Wired in .claude/settings.json.
// node:* only.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** "type" of the nearest package.json above `file`, or null. */
function packageType(file) {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const pkg = join(dir, 'package.json');
    if (existsSync(pkg)) {
      try {
        return JSON.parse(readFileSync(pkg, 'utf8')).type ?? null;
      } catch {
        return null;
      }
    }
    if (dirname(dir) === dir) return null;
  }
}

let input = {};
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
const file = input?.tool_input?.file_path;
if (typeof file !== 'string' || !existsSync(file)) process.exit(0);
const checked = file.endsWith('.mjs') || (file.endsWith('.js') && packageType(file) === 'module');
if (!checked) process.exit(0);
const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
if (res.status !== 0) {
  process.stderr.write(`node --check ${file} failed:\n${res.stderr}`);
  process.exit(2);
}
