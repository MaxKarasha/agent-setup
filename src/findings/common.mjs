// Shared pieces of the finding builders: the Finding shape, its fingerprint, number and quote formatting.
// Runtime imports: node:* and sibling modules only.
import { createHash } from 'node:crypto';
import { byId } from '../catalog.mjs';
import { redactSecretsStrict } from '../settings.mjs';

/** Build directories: a pointer into one of them names build output, not a shared source file. */
export const BUILD_DIRS = new Set(['dist', 'build', 'out', '.next', 'coverage', 'node_modules']);
export const underBuildDir = (path) => typeof path === 'string' && path.split('/').slice(0, -1).some((s) => BUILD_DIRS.has(s));

/** Files the model reads as prose. Anything else an `@import` pulls in is data. */
export const PROSE_EXT = /\.(?:md|mdx|markdown|txt)$/i;
/** A path inside an archive or hand-off directory. */
export const ARCHIVE_DIR = /(?:^|\/)(?:archive|archived|handoffs?|old|deprecated)\//i;

/** Number of rules in one permission list of a parsed settings object (0 when absent). */
export const permissionCount = (settings, list) => (Array.isArray(settings?.permissions?.[list]) ? settings.permissions[list].length : 0);

/**
 * First 12 hex digits of sha1(`id|file|key`). `key` is the finding's identity inside the file (a pointer target, a
 * glob, a registry row and issue, a digest of a secret …), never a line number, so the fingerprint survives edits
 * that move lines and changes of the numbers in the message.
 */
export function fingerprint(id, file, key) {
  return createHash('sha1').update(`${id}|${file}|${key}`).digest('hex').slice(0, 12);
}

/**
 * A Finding: {id, smell, severity, confidence, file, line, message, evidence, tokens, label, fingerprint}.
 * `key` identifies the finding within its file for the fingerprint (see `fingerprint`); it is hashed, never stored.
 * Message and evidence pass through `redactSecretsStrict`, so a quoted line never carries a credential.
 * `label` is 'estimated' unless the numbers were measured.
 */
export function finding(id, { file, line = null, key, message, evidence, tokens = null, label = 'estimated', confidence = 'high', severity }) {
  const c = byId(id);
  if (!c) throw new Error(`unknown finding id ${id}`);
  if (key === undefined || key === null) throw new Error(`finding ${id} needs a key`);
  const f = {
    id,
    smell: c.name,
    severity: severity ?? c.severity,
    confidence,
    file: file ?? null,
    line: line ?? null,
    message: redactSecretsStrict(message),
    evidence: redactSecretsStrict(evidence),
    tokens,
    label,
  };
  f.fingerprint = fingerprint(id, f.file, String(key));
  return f;
}

/** 12345 → "12,345". */
export const fmt = (n) => Number(n).toLocaleString('en-US');

/** A line as evidence: secrets redacted first (a cut must never split a token past recognition), trimmed, at most 160 characters, in double quotes. */
export function quote(text) {
  const t = redactSecretsStrict(String(text ?? '')).trim();
  return `"${t.length > 160 ? `${t.slice(0, 157)}…` : t}"`;
}

/** 1-based number of the first line of `text` that matches `re`, or null. */
export function lineOf(text, re) {
  const i = String(text ?? '').split('\n').findIndex((l) => re.test(l));
  return i === -1 ? null : i + 1;
}

/** Line `n` (1-based) of `text`, or ''. */
export const lineAt = (text, n) => String(text ?? '').split('\n')[n - 1] ?? '';

export const plural = (n, one, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** True when `path` lies in a template folder of the scan (`core.templateDirs`): copied elsewhere before use. */
export const inTemplateDir = (core, path) => typeof path === 'string' && (core.templateDirs ?? []).some((d) => path === d || path.startsWith(`${d}/`));

/**
 * `f` with the start directory it is about ('' is the root), as a property JSON never serializes: a glob verdict
 * (`smell` + `paths`) matches it as well as the finding's file.
 */
export function atStartDir(f, dir) {
  Object.defineProperty(f, 'startDir', { value: dir, enumerable: false });
  return f;
}
