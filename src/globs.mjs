// Small glob matcher for `paths:` rules. Case-sensitive, POSIX separators.
// `*` stays inside a segment, `**` crosses segments, `?` is one non-slash char,
// `{a,b}` alternates (nestable), `[...]` is a character class.

const MIXED_EXTENSIONS = new Set(['vue', 'svelte', 'astro', 'tsx', 'jsx', 'html', 'cshtml', 'razor', 'php', 'erb', 'cs']);

function normalize(path) {
  return path.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function globToRegExp(glob) {
  const g = normalize(glob);
  let re = '';
  let braceDepth = 0;
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        i++;
        if (g[i + 1] === '/') {
          i++;
          re += '(?:[^/]+/)*'; // `**/` — zero or more directories
        } else {
          re += '.*'; // trailing or embedded `**`
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if (c === '{') {
      braceDepth++;
      re += '(?:';
    } else if (c === '}' && braceDepth > 0) {
      braceDepth--;
      re += ')';
    } else if (c === ',' && braceDepth > 0) {
      re += '|';
    } else if (c === '[') {
      const close = g.indexOf(']', i + 2);
      if (close === -1) {
        re += '\\[';
      } else {
        let cls = g.slice(i + 1, close);
        if (cls[0] === '!') cls = `^${cls.slice(1)}`;
        re += `[${cls.replace(/\\/g, '\\\\')}]`;
        i = close;
      }
    } else {
      re += c.replace(/[.+^$()|\\\]}]/g, '\\$&');
    }
  }
  while (braceDepth-- > 0) re += ')'; // unbalanced `{` — close so the RegExp stays valid
  return new RegExp(`^${re}$`);
}

export function matchesAny(rel, globs) {
  const path = normalize(rel);
  return (globs ?? []).some((g) => globToRegExp(g).test(path));
}

/** Glob whose last segment is `*.<ext>` with a markup-plus-logic extension (vue, tsx, cs, ...). */
export function isMixedConcern(glob) {
  const last = normalize(glob).split('/').pop();
  const m = /^\*\.([A-Za-z0-9]+)$/.exec(last);
  return m !== null && MIXED_EXTENSIONS.has(m[1].toLowerCase());
}

/**
 * Matcher for `.agent-setup.json` `ignore`: a pattern ending in '/' is a directory prefix (the directory itself
 * matches too), any other pattern is a glob over the repository-relative path.
 */
export function ignoreMatcher(patterns) {
  const compiled = (patterns ?? []).map((g) => {
    const n = normalize(g);
    return n.endsWith('/') ? { prefix: n } : { re: globToRegExp(n) };
  });
  return (rel) => {
    const path = normalize(rel);
    return compiled.some((p) => (p.prefix ? `${path}/`.startsWith(p.prefix) : p.re.test(path)));
  };
}
