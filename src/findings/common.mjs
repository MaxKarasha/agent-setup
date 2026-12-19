// Shared pieces of the finding builders: the Finding shape, its fingerprint, number and quote formatting.
// Runtime imports: node:* and sibling modules only.
import { createHash } from 'node:crypto';
import { byId } from '../catalog.mjs';
import { redactSecrets } from '../settings.mjs';

/** Build directories: a pointer into one of them names build output, not a shared source file. */
export const BUILD_DIRS = new Set(['dist', 'build', 'out', '.next', 'coverage', 'node_modules']);
export const underBuildDir = (path) => typeof path === 'string' && path.split('/').slice(0, -1).some((s) => BUILD_DIRS.has(s));

/** First 12 hex digits of sha1(`id|file|message without digits`): stable while only the numbers change. */
export function fingerprint(f) {
  return createHash('sha1').update(`${f.id}|${f.file}|${String(f.message).replace(/\d/g, '')}`).digest('hex').slice(0, 12);
}

/**
 * A Finding: {id, smell, severity, confidence, file, line, message, evidence, tokens, label, fingerprint}.
 * Message and evidence pass through `redactSecrets`, so a quoted line never carries a credential.
 * `label` is 'estimated' unless the numbers were measured.
 */
export function finding(id, { file, line = null, message, evidence, tokens = null, label = 'estimated', confidence = 'high', severity }) {
  const c = byId(id);
  if (!c) throw new Error(`unknown finding id ${id}`);
  const f = {
    id,
    smell: c.name,
    severity: severity ?? c.severity,
    confidence,
    file: file ?? null,
    line: line ?? null,
    message: redactSecrets(message),
    evidence: redactSecrets(evidence),
    tokens,
    label,
  };
  f.fingerprint = fingerprint(f);
  return f;
}

/** 12345 → "12,345". */
export const fmt = (n) => Number(n).toLocaleString('en-US');

/** A line as evidence: trimmed, at most 160 characters, in double quotes. */
export function quote(text) {
  const t = String(text ?? '').trim();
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
