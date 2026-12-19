// Config overlap: prose rules in instruction files that a formatter or compiler setting already enforces
// ("No semicolons" next to `.prettierrc` with `semi: false`). Candidates only: keyword matches the model
// confirms or drops later. Runtime imports: node:* and sibling modules only.
import { posix } from 'node:path';
import { readText } from './files.mjs';
import { proseLinesOf } from './pointers.mjs';

const dirOf = (rel) => (rel.includes('/') ? posix.dirname(rel) : '');
const joinPath = (dir, name) => (dir === '' ? name : `${dir}/${name}`);

function chainOf(dir) {
  const out = [];
  for (let d = dir; ; d = dirOf(d)) {
    out.push(d);
    if (d === '') return out;
  }
}

// Prettier looks for one config per directory in this order (package.json only counts when it has a "prettier" object).
const PRETTIER_FILES = [
  'package.json', '.prettierrc', '.prettierrc.json', '.prettierrc.yaml', '.prettierrc.yml', '.prettierrc.json5',
  '.prettierrc.toml', '.prettierrc.js', '.prettierrc.cjs', '.prettierrc.mjs', '.prettierrc.ts', '.prettierrc.cts', '.prettierrc.mts',
  'prettier.config.js', 'prettier.config.cjs', 'prettier.config.mjs', 'prettier.config.ts', 'prettier.config.cts', 'prettier.config.mts',
];
const PRETTIER_KEYS = ['semi', 'singleQuote', 'tabWidth', 'trailingComma', 'printWidth'];
const EDITORCONFIG_KEYS = ['indent_size', 'max_line_length'];
const TSCONFIG_FILES = ['tsconfig.json', 'tsconfig.base.json'];
const CSPROJ_FILES = /(?:\.csproj|^Directory\.Build\.props)$/;

const TOPICS = [
  { re: /\bindent\w*|\b(?:\d+|two|four)[-\s]?(?:space|tab)s?\b|\buse\s+(?:spaces|tabs)\b|\b(?:spaces|tabs)\s+(?:for|instead|over|not)\b|відступ/i, keys: [['editorconfig', 'indent_size'], ['prettier', 'tabWidth']] },
  { re: /\bsemi-?colons?\b|крапк\w*\s+з\s+комою/i, keys: [['prettier', 'semi']] },
  { re: /\b(?:single|double)[-\s]quotes?\b|\bquote\s+style\b|лапк/i, keys: [['prettier', 'singleQuote']] },
  { re: (line) => /\bstrict\b/i.test(line) && /\b(?:typescript|tsconfig|ts)\b|strict mode/i.test(line), keys: [['tsconfig', 'strict']] },
  { re: /\btrailing[-\s]commas?\b/i, keys: [['prettier', 'trailingComma']] },
  { re: /\bline[-\s]?(?:length|width)\b|\b\d+\s*(?:chars|characters|columns?)\s*(?:per|a|\/)\s*line\b|\bmax[-\s]line\b|довжин\w+\s+рядка/i, keys: [['editorconfig', 'max_line_length'], ['prettier', 'printWidth']] },
  { re: /\bnullab/i, keys: [['csproj', 'Nullable']] },
];

/** `true`, `false`, numbers and quoted strings as the value they are; anything else as written. */
function literal(raw) {
  const v = raw.replace(/\s*(?:\/\/|#).*$/, '').trim().replace(/,$/, '');
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(v)) return Number(v);
  const q = /^(['"`])(.*)\1$/.exec(v);
  return q ? q[2] : v;
}

const show = (v) => (typeof v === 'string' ? JSON.stringify(v) : String(v));

/** `key: value` / `key = value` lines (YAML, TOML, .prettierrc without JSON). */
function fromLines(text, keys) {
  const out = {};
  for (const k of keys) {
    const m = new RegExp(`^\\s*"?${k}"?\\s*[:=]\\s*(.+)$`, 'm').exec(text);
    if (m) out[k] = literal(m[1]);
  }
  return out;
}

/** Keys as written in a JS/TS object literal, e.g. `export default { semi: false }`. */
function fromObjectLiteral(text, keys) {
  const out = {};
  for (const k of keys) {
    const m = new RegExp(`(?:^|[\\s{,])['"]?${k}['"]?\\s*:\\s*([^,}\\n]+)`).exec(text);
    if (m) out[k] = literal(m[1]);
  }
  return out;
}

function fromJson(obj, keys) {
  const out = {};
  for (const k of keys) if (obj && typeof obj === 'object' && ['boolean', 'number', 'string'].includes(typeof obj[k])) out[k] = obj[k];
  return out;
}

/** Overlap candidates. `texts` is a Map of path → text or {text, lineMap}. Sorted by path, line. */
export function configOverlap(root, files, texts) {
  const cache = new Map();
  const memo = (key, make) => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key);
  };
  const has = (rel) => files.all.has(rel);

  /** [{path, values}] of the config files of `kind` in `dir`, in the order the tool prefers them. */
  const prettierAt = (dir) =>
    memo(`prettier:${dir}`, () => {
      for (const name of PRETTIER_FILES) {
        const rel = joinPath(dir, name);
        if (!has(rel)) continue;
        const text = readText(root, rel);
        if (text === null) continue;
        let values;
        if (name === 'package.json') {
          let obj = null;
          try {
            obj = JSON.parse(text).prettier;
          } catch {
            // not JSON: no prettier key to read
          }
          if (!obj || typeof obj !== 'object') continue;
          values = fromJson(obj, PRETTIER_KEYS);
        } else if (/\.(?:[cm]?[jt]s)$/.test(name)) {
          values = fromObjectLiteral(text, PRETTIER_KEYS);
        } else if (/(?:ya?ml|toml)$/.test(name)) {
          values = fromLines(text, PRETTIER_KEYS);
        } else {
          try {
            values = fromJson(JSON.parse(text), PRETTIER_KEYS);
          } catch {
            values = fromLines(text, PRETTIER_KEYS);
          }
        }
        return { path: rel, values };
      }
      return null;
    });

  const editorconfigAt = (dir) =>
    memo(`ec:${dir}`, () => {
      const rel = joinPath(dir, '.editorconfig');
      const text = has(rel) ? readText(root, rel) : null;
      if (text === null) return null;
      const values = {};
      for (const k of EDITORCONFIG_KEYS) {
        const m = new RegExp(`^\\s*${k}\\s*=\\s*(\\S+)`, 'mi').exec(text);
        if (m && !/^(?:off|unset)$/i.test(m[1])) values[k] = literal(m[1]);
      }
      return { path: rel, values };
    });

  const tsconfigAt = (dir) =>
    memo(`ts:${dir}`, () =>
      TSCONFIG_FILES.filter((n) => has(joinPath(dir, n))).map((n) => {
        const rel = joinPath(dir, n);
        const text = (readText(root, rel) ?? '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        const m = /"strict"\s*:\s*(true|false)/.exec(text);
        return { path: rel, values: m ? { strict: m[1] === 'true' } : {} };
      }),
    );

  const nullableCandidates = (dir) =>
    memo(`cs:${dir}`, () => {
      const dirs = chainOf(dir);
      const below = [...files.all].filter((f) => (dir === '' || f.startsWith(`${dir}/`)) && !dirs.includes(dirOf(f))).sort();
      const inChain = [...files.all].filter((f) => dirs.includes(dirOf(f)) && CSPROJ_FILES.test(f.split('/').pop()));
      const order = [
        ...dirs.flatMap((d) => inChain.filter((f) => dirOf(f) === d).sort()),
        ...below.filter((f) => CSPROJ_FILES.test(f.split('/').pop())),
      ];
      for (const rel of order) {
        const m = /<Nullable>\s*([^<\s]+)\s*<\/Nullable>/i.exec(readText(root, rel) ?? '');
        if (m) return { path: rel, values: { Nullable: m[1] } };
      }
      return null;
    });

  /** The nearest config of `kind` at or above `dir` that sets `key`, as text for the finding. */
  const resolve = (dir, kind, key) => {
    if (kind === 'csproj') {
      const c = nullableCandidates(dir);
      return c ? `${c.path} ${key} = ${c.values[key]}` : null;
    }
    for (const d of chainOf(dir)) {
      if (kind === 'prettier') {
        // one config file per directory: the first prettier finds decides, whether or not it sets this key
        const c = prettierAt(d);
        if (c) return key in c.values ? `${c.path} ${key} = ${show(c.values[key])}` : null;
        continue;
      }
      const cands = kind === 'editorconfig' ? [editorconfigAt(d)] : tsconfigAt(d);
      for (const c of cands) if (c && key in c.values) return `${c.path} ${key} = ${show(c.values[key])}`;
    }
    return null;
  };

  const out = [];
  for (const { path, line, text } of proseLinesOf(texts)) {
    const ruleText = text.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim();
    if (ruleText === '') continue;
    for (const topic of TOPICS) {
      if (!(typeof topic.re === 'function' ? topic.re(text) : topic.re.test(text))) continue;
      const by = topic.keys.map(([kind, key]) => resolve(dirOf(path), kind, key)).filter(Boolean);
      if (by.length) out.push({ path, line, ruleText, enforcedBy: by.join('; ') });
    }
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line));
}
