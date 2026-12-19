// `calibrate`: compare the token estimate with the count of the Anthropic API (count_tokens) on the repository's own
// instruction files, and report the ratio. The API key comes from the caller (the CLI reads `ANTHROPIC_API_KEY`); it
// is sent only in the `x-api-key` header and never printed, logged or written. This is the only code that uses the
// network, and only when the user runs `agent-setup calibrate`. Runtime imports: node:* and sibling modules only.
import { listFiles, readText } from './files.mjs';
import { isExcluded } from './paths.mjs';
import { redactSecretsStrict } from './settings.mjs';
import { safeText } from './safe-text.mjs';
import { estimateTokens } from './tokens.mjs';

export const COUNT_TOKENS_URL = 'https://api.anthropic.com/v1/messages/count_tokens';
export const API_VERSION = '2026-10-21';
export const DEFAULT_MODEL = 'claude-opus-5-5';
const TIMEOUT_MS = 60_000;

/** `kind` is `input` (the user must change something: no key, no files; exit 2) or `api` (the request failed; exit 1). */
export class CalibrateError extends Error {
  constructor(message, kind) {
    super(message);
    this.kind = kind;
  }
}

export const NO_KEY = 'ANTHROPIC_API_KEY is not set; calibrate needs it to count tokens with the API (nothing was sent)';

export const NO_FILES = 'no instruction files (CLAUDE.md, AGENTS.md, .claude/rules/*.md) to count';

const isInstructionFile = (path) => !isExcluded(path) && (/(^|\/)(CLAUDE|AGENTS)\.md$/.test(path) || /^\.claude\/rules\/.+\.md$/.test(path));

/**
 * The instruction files to count: `CLAUDE.md`, `AGENTS.md` and `.claude/rules/**.md`, largest first, at most `max`.
 * Text is read as the scan reads it and secrets are redacted before it can leave the machine.
 * @returns {{path: string, text: string}[]}
 */
export function pickSamples(root, { max = 10 } = {}) {
  const samples = [];
  for (const path of [...listFiles(root).all].filter(isInstructionFile).sort()) {
    const text = readText(root, path);
    if (text !== null && text.trim() !== '') samples.push({ path, text: redactSecretsStrict(text) });
  }
  return samples.sort((a, b) => b.text.length - a.text.length).slice(0, max);
}

/**
 * Counts the tokens of `samples` ({path, text}) with the API, minus the count of a one-character message (the fixed overhead
 * of one request; a one-character message, as an empty one may be refused), and compares with the estimate.
 * @returns {Promise<{ratio: number, model: string, samples: {path: string, estimated: number, counted: number}[]}>} ratio = Σcounted / Σestimated
 */
export async function calibrate(samples, { apiKey, model = process.env.AGENT_SETUP_MODEL || DEFAULT_MODEL, fetchImpl = globalThis.fetch } = {}) {
  if (!apiKey) throw new CalibrateError(NO_KEY, 'input');
  if (samples.length === 0) throw new CalibrateError(NO_FILES, 'input');

  const count = async (content) => {
    let res;
    try {
      res = await fetchImpl(COUNT_TOKENS_URL, {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'anthropic-version': API_VERSION, 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages: [{ role: 'user', content }] }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new CalibrateError(`could not reach the API (${safeText(e?.name ?? 'error', { oneLine: true })}); nothing was changed`, 'api');
    }
    let body = null;
    try {
      body = await res.json();
    } catch {
      // not JSON: reported by status below
    }
    if (!res.ok) {
      const err = body?.error;
      const detail = err ? `${err.type ?? 'error'}: ${err.message ?? ''}`.trim() : 'no details';
      throw new CalibrateError(`the API answered ${res.status} (${safeText(detail.split(apiKey).join('[key]'), { oneLine: true }).slice(0, 300)})`, 'api');
    }
    if (!Number.isInteger(body?.input_tokens)) throw new CalibrateError('the API answer has no input_tokens', 'api');
    return body.input_tokens;
  };

  const baseline = await count('.');
  const rows = [];
  for (const { path, text } of samples) rows.push({ path, estimated: estimateTokens(text), counted: (await count(text)) - baseline });
  const estimated = rows.reduce((n, r) => n + r.estimated, 0);
  if (estimated === 0) throw new CalibrateError(NO_FILES, 'input');
  return { ratio: rows.reduce((n, r) => n + r.counted, 0) / estimated, model, samples: rows };
}
