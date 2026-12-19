// Frontmatter parser for the YAML subset Claude Code skills, rules and agents use.
// Supported: plain / quoted scalars, booleans, numbers, null, `>` `>-` `|` `|-` (and `+`)
// block scalars, block lists, flow lists. A nested mapping (e.g. `hooks:`) is skipped:
// its key is present with value null. Runtime imports: none.

const KEY = /^([A-Za-z0-9_.-]+):(?:\s+(.*)|\s*)$/;

function fail(error, body) {
  return { data: null, body, error };
}

/** Index of the first unquoted ` #` comment start, or -1. */
function commentStart(s) {
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      if (i === 0 || /[\s,[]/.test(s[i - 1])) quote = c;
    } else if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) {
      return i;
    }
  }
  return -1;
}

/** Decode a quoted scalar at the start of `s`; anything after the closing quote must be blank or a comment. */
function unquote(s) {
  const q = s[0];
  let i = 1;
  for (; i < s.length; i++) {
    if (q === '"' && s[i] === '\\') i++;
    else if (s[i] === q) {
      if (q === "'" && s[i + 1] === "'") i++;
      else break;
    }
  }
  if (i >= s.length) throw new Error('unterminated quoted string');
  const tail = s.slice(i + 1).trim();
  if (tail !== '' && !tail.startsWith('#')) throw new Error('unexpected text after closing quote');
  const inner = s.slice(1, i);
  if (q === "'") return inner.replace(/''/g, "'");
  return inner.replace(/\\(["\\/nrt])/g, (_, ch) => ({ n: '\n', r: '\r', t: '\t' })[ch] ?? ch);
}

function scalar(raw) {
  const s = raw.trim();
  if (s === '') return null;
  if (s[0] === '"' || s[0] === "'") return unquote(s);
  const cut = commentStart(s);
  const v = (cut === -1 ? s : s.slice(0, cut)).trim();
  if (v === '' || v === '~' || v === 'null') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}

/** Split a flow-list body on top-level commas (quotes, braces and brackets keep commas together). */
function splitFlow(inner) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let cur = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (quote) {
      cur += c;
      if (c === '\\' && quote === '"') cur += inner[++i] ?? '';
      else if (c === quote) quote = null;
    } else if ((c === '"' || c === "'") && cur.trim() === '') {
      quote = c;
      cur += c;
    } else if (c === '{' || c === '[') {
      depth++;
      cur += c;
    } else if (c === '}' || c === ']') {
      depth--;
      cur += c;
    } else if (c === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  if (quote || depth !== 0) throw new Error('unbalanced flow list');
  parts.push(cur);
  return parts;
}

function flowList(value) {
  let s = value.trim();
  const cut = commentStart(s);
  if (cut !== -1) s = s.slice(0, cut).trim();
  if (s[s.length - 1] !== ']') throw new Error('flow list is not closed with "]"');
  const inner = s.slice(1, -1);
  if (inner.trim() === '') return [];
  return splitFlow(inner)
    .map((p) => p.trim())
    .filter((p, i, all) => p !== '' || i < all.length - 1) // a trailing comma is allowed
    .map(scalar);
}

/** Block scalar body. `lines` are the raw lines after the header; returns {value, used}. */
function blockScalar(header, lines) {
  const style = header[0]; // '>' folded, '|' literal
  const chomp = header.includes('-') ? 'strip' : header.includes('+') ? 'keep' : 'clip';
  let used = 0;
  while (used < lines.length && (lines[used].trim() === '' || /^\s/.test(lines[used]))) used++;
  const block = lines.slice(0, used);
  const firstText = block.find((l) => l.trim() !== '');
  const indent = firstText ? /^ */.exec(firstText)[0].length : 0;
  const rows = block.map((l) => (l.trim() === '' ? '' : l.slice(Math.min(indent, /^ */.exec(l)[0].length))));
  while (rows.length && rows[rows.length - 1] === '') rows.pop();
  let text;
  if (style === '|') {
    text = rows.join('\n');
  } else {
    // folded: single newlines become spaces, blank lines become newlines, indented lines stay on their own line
    text = '';
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (i === 0) {
        text = row;
      } else if (row === '') {
        text += '\n';
      } else if (rows[i - 1] === '') {
        text += row;
      } else if (/^\s/.test(row) || /^\s/.test(rows[i - 1])) {
        text += `\n${row}`;
      } else {
        text += ` ${row}`;
      }
    }
  }
  if (chomp === 'clip' && text !== '') text += '\n';
  if (chomp === 'keep') text += '\n';
  return { value: text, used };
}

export function parseFrontmatter(input) {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  if (lines[0].trimEnd() !== '---') return { data: null, body: text, error: null };
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trimEnd() === '---') {
      end = i;
      break;
    }
  }
  if (end === -1) return fail('frontmatter is not closed with "---"', text);
  const body = lines.slice(end + 1).join('\n');
  const fm = lines.slice(1, end);
  const data = {};

  for (let i = 0; i < fm.length; i++) {
    const line = fm[i];
    const lineNo = i + 2; // 1-based in the file, after the opening ---
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    if (/^\s/.test(line)) return fail(`line ${lineNo}: unexpected indentation`, body);
    const m = KEY.exec(line);
    if (!m) return fail(`line ${lineNo}: expected "key: value"`, body);
    const key = m[1];
    const rest = (m[2] ?? '').trim();
    try {
      if (/^[>|][+-]?$/.test(rest)) {
        const { value, used } = blockScalar(rest, fm.slice(i + 1));
        data[key] = value;
        i += used;
      } else if (rest === '' || rest[0] === '#') {
        // block list, nested mapping, or empty value: look at the following lines
        let j = i + 1;
        while (j < fm.length && (fm[j].trim() === '' || fm[j].trim().startsWith('#'))) j++;
        const next = fm[j];
        if (next !== undefined && /^\s*-(\s|$)/.test(next)) {
          const items = [];
          for (; j < fm.length; j++) {
            const l = fm[j];
            if (l.trim() === '' || l.trim().startsWith('#')) continue;
            const item = /^\s*-(?:\s+(.*))?$/.exec(l);
            if (!item) break;
            items.push(scalar(item[1] ?? ''));
          }
          data[key] = items;
          i = j - 1;
        } else if (next !== undefined && /^\s+\S/.test(next)) {
          let k = i + 1;
          while (k < fm.length && (fm[k].trim() === '' || /^\s/.test(fm[k]))) k++;
          data[key] = null; // nested mapping: not interpreted
          i = k - 1;
        } else {
          data[key] = null;
        }
      } else if (rest[0] === '[') {
        data[key] = flowList(rest);
      } else {
        data[key] = scalar(rest);
      }
    } catch (e) {
      return fail(`line ${lineNo}: ${key}: ${e.message}`, body);
    }
  }
  return { data, body, error: null };
}
