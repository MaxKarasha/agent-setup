// Framework drift: an instruction file says "Nuxt 3" while the repository installs Nuxt 4. Only an explicit
// "<Name> <major>" claim counts; precision over recall. Runtime imports: node:* and sibling modules only.
import { basename } from 'node:path';
import { readText } from './files.mjs';
import { chainUp, dirOf, isExcluded, joinPath } from './paths.mjs';
import { proseLinesOf } from './pointers.mjs';

const VERSION = String.raw`\s+v?(\d+)((?:\.(?:\d+|x))*)(?![\w.]*\w)`;
const mk = (name) => new RegExp(String.raw`(?<![\w.-])${name}${VERSION}`, 'gi');

// `pkg` is the npm package that holds the version; `name` is how the finding names the framework.
const CLAIMS = [
  { name: 'nuxt', pkg: 'nuxt', re: mk(String.raw`Nuxt(?:\.js)?`) },
  { name: 'vue', pkg: 'vue', re: mk(String.raw`Vue(?:\.js)?`) },
  { name: 'react', pkg: 'react', re: mk('React') },
  { name: 'next', pkg: 'next', re: mk(String.raw`Next(?:\.js|JS)`) },
  { name: '@angular/core', pkg: '@angular/core', re: mk('Angular') },
  { name: 'typescript', pkg: 'typescript', re: mk('TypeScript') },
  { name: 'vite', pkg: 'vite', re: mk('Vite') },
  { name: '.NET', pkg: null, re: /(?<![\w])\.NET\s+(\d+)((?:\.\d+)*)(?![\w.]*\w)/g },
];

// A claim followed by one of these is a range or a list, not a version: "3+", "2/3", "16-18", "14 and 15".
// A separator makes a range only when a number follows it: "| Nuxt 3 |", "Nuxt 3 — SSR", "Nuxt 3-based" are claims.
const RANGE_AFTER = /^(?:\s*\+|\s*[/|&–—-]\s*v?\d|\s*(?:,\s*)?(?:and|or|to)\s+v?\d|\s*,\s*\d)/i;
const MAX_MAJOR = 99; // "Vue 2024" is a year, not a major
// A line about a migration or a past state does not describe the current version.
// "was"/"were" are left out: "Nuxt 3 was chosen" still says what the repository uses; "is used to build" is present.
const HISTORY = /\bfrom\b.*\bto\b|\b(?:migrat\w*|upgrad\w*|legacy|deprecated|previously|formerly|instead of|moved (?:off|away from)|any ?more|no longer|(?<!\b(?:is|are|be|being|been|was|were)\s)used to)\b|→|->|=>|міграц|мігру|оновлен|застар|раніше|замість|більше не|вже не|перейшли з|переїхали з/i;
const NEGATED = /\b(?:not|never|no longer|without|avoid|avoiding)\s+(?:use\s+|using\s+)?(?:the\s+)?$/i;
const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'];
const MIN_DOTNET = 5;
const inside = (dir, base) => (base === '' ? dir !== '' : dir.startsWith(`${base}/`));

/** Major of a plain version range ("^4.1.0", "~3", "4.x", "5.0.0-rc.1"); null for anything that is not one version line. */
function rangeMajor(range) {
  const m = /^(?:[\^~=]|v)?\s*(\d+)(?:\.(?:\d+|x|\*))*(?:[-+][\w.-]+)?$/i.exec(String(range).trim());
  return m ? Number(m[1]) : null;
}

/** Facts about the repository's manifests, read once. */
function manifestsOf(root, files) {
  const npm = new Map(); // dir → parsed package.json
  const dotnet = new Map(); // dir → majors of every csproj in it
  for (const rel of files.all) {
    if (isExcluded(rel)) continue;
    const name = basename(rel);
    if (name === 'package.json') {
      try {
        const json = JSON.parse(readText(root, rel));
        if (json && typeof json === 'object') npm.set(dirOf(rel), json);
      } catch {
        // unreadable manifests carry no claim
      }
    } else if (name.endsWith('.csproj')) {
      const m = /<TargetFrameworks?>([^<]+)</.exec(readText(root, rel) ?? '');
      const majors = (m?.[1] ?? '')
        .split(';')
        .map((t) => /^net(\d+)\.\d+/.exec(t.trim()))
        .filter(Boolean)
        .map((x) => Number(x[1]))
        .filter((n) => n >= MIN_DOTNET);
      if (majors.length) dotnet.set(dirOf(rel), [...(dotnet.get(dirOf(rel)) ?? []), ...majors]);
    }
  }
  return { npm, dotnet };
}

/** Major installed under `node_modules/<pkg>` at `dir` or an ancestor, else the declared range's major, else null. */
function npmMajor(root, dir, pkg, range) {
  for (const d of chainUp(dir)) {
    try {
      const v = JSON.parse(readText(root, joinPath(d, `node_modules/${pkg}/package.json`)) ?? 'null')?.version;
      const m = /^\d+/.exec(String(v ?? ''));
      if (m) return Number(m[0]);
    } catch {
      // fall through to the next ancestor
    }
  }
  return rangeMajor(range);
}

/**
 * Majors in force for `pkg` (or .NET) as seen from the directory of an instruction file: the nearest manifest
 * at or above it that declares it; failing that, the manifests below it, all together. An empty list means unknown.
 */
function actualMajors(root, m, dir, claim) {
  if (claim.pkg === null) {
    for (const d of chainUp(dir)) if (m.dotnet.has(d)) return [...new Set(m.dotnet.get(d))];
    return [...new Set([...m.dotnet].filter(([d]) => inside(d, dir)).flatMap(([, v]) => v))];
  }
  const declared = (d) => {
    const json = m.npm.get(d);
    const field = DEP_FIELDS.find((f) => typeof json?.[f]?.[claim.pkg] === 'string');
    return field ? npmMajor(root, d, claim.pkg, json[field][claim.pkg]) : undefined;
  };
  for (const d of chainUp(dir)) {
    const v = declared(d);
    if (v !== undefined) return v === null ? [] : [v];
  }
  const below = [...m.npm.keys()].filter((d) => inside(d, dir)).map(declared);
  return [...new Set(below.filter((v) => v != null))];
}

/**
 * Claims of the form "<Name> <major>" in prose lines (fenced code and block HTML comments excluded) whose major
 * is not among the majors installed or declared for the manifests that govern the file. Not claims: ranges and
 * lists ("Nuxt 3+", "Vue 2/3"), lines about migrations or the past, negated mentions, a package whose declared
 * range is not a single version line, a .NET claim below 5. `texts` is a Map of path → text or {text, lineMap}.
 * `actual` is the highest of the majors in force. Sorted by path, line.
 */
export function frameworkDrift(root, files, texts) {
  const m = manifestsOf(root, files);
  const cache = new Map();
  const actualFor = (dir, claim) => {
    const key = `${dir}\0${claim.name}`;
    if (!cache.has(key)) cache.set(key, actualMajors(root, m, dir, claim));
    return cache.get(key);
  };
  const out = [];
  const seen = new Set();
  for (const { path, line, text } of proseLinesOf(texts)) {
    if (HISTORY.test(text)) continue;
    for (const claim of CLAIMS) {
      for (const hit of text.matchAll(claim.re)) {
        const end = hit.index + hit[0].length;
        if (RANGE_AFTER.test(text.slice(end)) || NEGATED.test(text.slice(0, hit.index))) continue;
        const claimed = Number(hit[1]);
        if (claimed > MAX_MAJOR || (claim.pkg === null && claimed < MIN_DOTNET)) continue;
        const majors = actualFor(dirOf(path), claim);
        if (majors.length === 0 || majors.includes(claimed)) continue;
        const id = `${path}:${line}:${claim.name}:${claimed}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ path, line, name: claim.name, claimed, actual: Math.max(...majors) });
      }
    }
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line));
}
