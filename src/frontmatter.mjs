// Frontmatter parser for the YAML subset Claude Code skills, rules and agents use.
// Supported: plain / quoted scalars (also spread over several lines), booleans, numbers, null,
// `>` and `|` block scalars with chomping and indentation indicators and a trailing comment,
// block lists, flow lists (also spread over several lines). A nested mapping (e.g. `hooks:`)
// is skipped: its key is present with value null. Runtime imports: none.

const KEY = /^([A-Za-z0-9_.-]+):(?:\s+(.*)|\s*)$/;
// `>` or `|`, then chomping and indentation indicators in either order, then an optional comment.
const BLOCK_HEADER = /^[>|](?:[1-9][+-]?|[+-][1-9]?)?(?:\s+#.*)?$/;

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

/** Index of the closing quote of the quoted scalar that starts `s`, or -1 while it is still open. */
function quoteEnd(s) {
  const q = s[0];
  for (let i = 1; i < s.length; i++) {
    if (q === '"' && s[i] === '\\') i++;
    else if (s[i] === q) {
      if (q === "'" && s[i + 1] === "'") i++;
      else return i;
    }
  }
  return -1;
}

/**
 * Join continuation lines the way YAML folds multi-line flow scalars: surrounding whitespace is
 * trimmed, a line break becomes one space, each blank line becomes a newline.
 */
function foldLines(first, rest) {
  let out = first.trimEnd();
  let blanks = 0;
  for (const line of rest) {
    const t = line.trim();
    if (t === '') {
      blanks++;
      continue;
    }
    out += (blanks ? '\n'.repeat(blanks) : ' ') + t;
    blanks = 0;
  }
  return out;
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

/**
 * Text of a flow list that may continue on the following lines: whole-line and trailing comments
 * are dropped, line breaks become spaces. Returns the text and how many extra lines it used.
 */
function gatherFlow(first, more) {
  let depth = 0;
  let quote = null;
  let text = '';
  let used = -1;
  let line = first;
  for (;;) {
    used++;
    let kept = line;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote) {
        if (c === '\\' && quote === '"') i++;
        else if (c === quote) quote = null;
      } else if (c === '"' || c === "'") {
        if (i === 0 || /[\s,[{]/.test(line[i - 1])) quote = c;
      } else if (c === '[' || c === '{') {
        depth++;
      } else if (c === ']' || c === '}') {
        depth--;
      } else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
        kept = line.slice(0, i);
        break;
      }
    }
    text += (text === '' ? '' : ' ') + kept.trim();
    if (depth <= 0 && !quote) return { text, used };
    if (used >= more.length) return { text, used: more.length }; // never closed: flowList reports it
    line = more[used];
  }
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
  const explicit = /[1-9]/.exec(header); // indentation indicator, relative to the top-level key
  let used = 0;
  while (used < lines.length && (lines[used].trim() === '' || /^\s/.test(lines[used]))) used++;
  const block = lines.slice(0, used);
  const firstText = block.find((l) => l.trim() !== '');
  const indent = explicit ? Number(explicit[0]) : firstText ? /^ */.exec(firstText)[0].length : 0;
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
      if (BLOCK_HEADER.test(rest)) {
        const { value, used } = blockScalar(rest.split(/\s/)[0], fm.slice(i + 1));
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
        const { text: flow, used } = gatherFlow(rest, fm.slice(i + 1));
        data[key] = flowList(flow);
        i += used;
      } else if (rest[0] === '"' || rest[0] === "'") {
        let used = 0;
        let value = rest;
        while (quoteEnd(value) === -1 && i + 1 + used < fm.length) {
          used++;
          value = foldLines(rest, fm.slice(i + 1, i + 1 + used));
        }
        data[key] = unquote(value);
        i += used;
      } else {
        const more = [];
        while (i + 1 + more.length < fm.length && /^\s+\S/.test(fm[i + 1 + more.length]) && !fm[i + 1 + more.length].trim().startsWith('#')) {
          more.push(fm[i + 1 + more.length]);
        }
        data[key] = scalar(more.length ? foldLines(rest, more) : rest);
        i += more.length;
      }
    } catch (e) {
      return fail(`line ${lineNo}: ${key}: ${e.message}`, body);
    }
  }
  return { data, body, error: null };
}
