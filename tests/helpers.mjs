import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Skip reason for tests that rebuild dist/ with esbuild (a devDependency), or false when it is installed. */
export const ESBUILD_SKIP = (() => {
  try {
    createRequire(import.meta.url).resolve('esbuild');
    return false;
  } catch {
    return 'esbuild is not installed: run npm ci';
  }
})();

const made = [];
process.once('exit', () => {
  // best effort: on Windows a child process (a hook from a timeout test) may still hold a directory, and a leftover
  // temp dir must never fail the suite
  for (const dir of made) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // ignored
    }
  }
});

/** Temp dir that is removed when the test process exits. */
export function tempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}

/** Copy tests/fixtures/<name> to a fresh temp dir (no git). */
export function materializeNoGit(name) {
  const dir = tempDir(`agent-setup-${name}-`);
  cpSync(join(ROOT, 'tests', 'fixtures', name), dir, { recursive: true });
  return dir;
}

/** `git init` and stage everything in `dir`. */
export function gitInit(dir) {
  const opts = { cwd: dir, stdio: 'ignore' };
  execFileSync('git', ['init', '-q'], opts);
  execFileSync('git', ['add', '-A'], opts);
}

/** Copy tests/fixtures/<name> to a fresh temp dir, `git init` and stage everything. */
export function materialize(name) {
  const dir = materializeNoGit(name);
  gitInit(dir);
  return dir;
}

/** Temp dir holding `files` ({relPath: text}); git-initialised and staged unless `git` is false. */
export function makeRepo(files, { git = true } = {}) {
  const dir = tempDir('agent-setup-repo-');
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  if (git) gitInit(dir);
  return dir;
}

/** The `bloated` fixture plus `web/huge.bin` (5 MiB), which is generated here and never committed. */
export function materializeBloated() {
  const dir = materializeNoGit('bloated');
  writeFileSync(join(dir, 'web', 'huge.bin'), Buffer.alloc(5 * 1024 * 1024, 0x61));
  gitInit(dir);
  return dir;
}

/**
 * A strict parser for the YAML subset the CI snippets use: block mappings and sequences by indentation (sequences may
 * sit at their key's indentation), `- key: value` items, `|` block scalars, flow sequences `[a, b]`, quoted and plain
 * scalars, full-line and trailing ` #` comments. Anything else (tabs, a line at an unexpected indentation, a line that
 * is neither `key: value` nor `- item`) throws, so a snippet that does not parse fails its test.
 */
export function parseYamlSubset(text) {
  if (text.includes('\t')) throw new Error('tab in YAML');
  const stripComment = (l) => {
    let q = null;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (q) {
        if (c === q) q = null;
      } else if (c === '"' || c === "'") q = c;
      else if (c === '#' && (i === 0 || l[i - 1] === ' ')) return l.slice(0, i).trimEnd();
    }
    return l.trimEnd();
  };
  const raw = text.split('\n');
  const lines = [];
  for (let i = 0; i < raw.length; i++) {
    const l = raw[i];
    const block = /:\s*\|[-+]?\s*$/.test(stripComment(l));
    const s = stripComment(l);
    if (s.trim() !== '') lines.push({ indent: s.length - s.trimStart().length, text: s.trim(), raw: l });
    if (block) {
      const base = l.length - l.trimStart().length;
      const body = [];
      while (i + 1 < raw.length && (raw[i + 1].trim() === '' || raw[i + 1].length - raw[i + 1].trimStart().length > base)) body.push(raw[++i]);
      const cut = Math.min(...body.filter((x) => x.trim() !== '').map((x) => x.length - x.trimStart().length));
      lines[lines.length - 1].block = body.map((x) => x.slice(cut)).join('\n').replace(/\s+$/, '');
    }
  }
  const scalar = (v) => {
    if (/^".*"$/.test(v) || /^'.*'$/.test(v)) return v.slice(1, -1);
    if (/^\[.*\]$/.test(v)) return v.slice(1, -1).split(',').map((x) => scalar(x.trim())).filter((x) => x !== '');
    if (/^-?\d+$/.test(v)) return Number(v);
    if (v === 'true' || v === 'false') return v === 'true';
    if (/^[|>]/.test(v) || /^[{&*!%@`]/.test(v)) throw new Error(`unsupported scalar: ${v}`);
    return v;
  };
  const KEY = /^("[^"]+"|'[^']+'|[^\s:][^:]*?):(?:\s+(.*))?$/;
  function parse(i, indent) {
    if (lines[i].text.startsWith('- ') || lines[i].text === '-') return parseSeq(i, indent);
    return parseMap(i, indent);
  }
  function value(line, rest, i, indent) {
    if (line.block !== undefined) return [line.block, i + 1];
    if (rest !== undefined && rest !== '') return [scalar(rest), i + 1];
    const next = lines[i + 1];
    if (next && next.indent > indent) return parse(i + 1, next.indent);
    if (next && next.indent === indent && next.text.startsWith('- ')) return parseSeq(i + 1, indent);
    return [null, i + 1];
  }
  function parseMap(i, indent) {
    const out = {};
    while (i < lines.length && lines[i].indent === indent && !lines[i].text.startsWith('- ')) {
      const m = KEY.exec(lines[i].text);
      if (!m) throw new Error(`not a key: ${lines[i].raw}`);
      const key = scalar(m[1]);
      if (key in out) throw new Error(`duplicate key ${key}`);
      [out[key], i] = value(lines[i], m[2], i, indent);
    }
    if (i < lines.length && lines[i].indent > indent) throw new Error(`bad indentation: ${lines[i].raw}`);
    return [out, i];
  }
  function parseSeq(i, indent) {
    const out = [];
    while (i < lines.length && lines[i].indent === indent && lines[i].text.startsWith('- ')) {
      const rest = lines[i].text.slice(2).trim();
      if (KEY.test(rest) && !/^["'].*["']$/.test(rest)) {
        lines[i] = { ...lines[i], indent: indent + 2, text: rest };
        let item;
        [item, i] = parseMap(i, indent + 2);
        out.push(item);
      } else {
        out.push(scalar(rest));
        i++;
      }
    }
    if (i < lines.length && lines[i].indent > indent) throw new Error(`bad indentation: ${lines[i].raw}`);
    return [out, i];
  }
  if (lines.length === 0) return null;
  const [doc, end] = parse(0, lines[0].indent);
  if (end !== lines.length) throw new Error(`unparsed from: ${lines[end].raw}`);
  return doc;
}
