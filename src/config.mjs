// Defaults and `.agent-setup.json` loading. Runtime imports: node:* only.
import { CATALOG, DEFAULT_ENFORCE } from './catalog.mjs';
import { readText } from './files.mjs';

export const CONFIG_FILE = '.agent-setup.json';

export const DEFAULTS = {
  standardVersion: '0.1',
  class: null,
  budgets: { S: 2000, M: 3500, L: 5000, XL: 6000 },
  lazyCharWarn: 30000,
  contextWindow: 1000000,
  truncationLimit: 150000,
  truncationLimit200k: 40000,
  claudeMdLineWarn: 200,
  hookOutputWarn: 2000,
  skillDescWarn: 400,
  startDirs: null,
  adrDirs: [],
  rulesIndex: 'docs/rules/INDEX.md',
  registries: [],
  locales: ['en', 'uk'],
  ignore: [],
  checks: {},
  verdicts: [],
  cost: {
    model: 'claude-opus-5-5',
    developers: 10,
    sessionsPerDevDay: 6,
    turnsPerSession: 40,
    workDaysPerMonth: 21,
    cacheExpiriesPerSession: 2,
    prices: {},
  },
  facts: {
    inheritDotClaudeFromAncestors: true,
    grepTriggersPathRules: false,
    globTriggersPathRules: false,
    startupFilesTruncated: false,
    ancestorImportsLoad: false,
    sharedSettingsApplyBelowRoot: false,
    sharedDenyApplyBelowRoot: false,
  },
  // Where `facts` were measured: {claudeVersion, model, date}, written by `agent-setup verify --write`. null: the
  // defaults above, measured by agent-setup on Claude Code FACTS_VERSION.
  factsMeasured: null,
};

/** The Claude Code version the default `facts` were measured on (docs/research/2026-12-19-loading-facts.md). */
export const FACTS_VERSION = '2.1.353';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function clone(v) {
  return structuredClone(v);
}

/** Objects merge key by key; arrays and scalars from the user replace the default. */
function merge(base, over) {
  const out = clone(base);
  for (const [k, v] of Object.entries(over)) {
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? merge(out[k], v) : clone(v);
  }
  return out;
}

/** A `.agent-setup.json` that cannot be used; `reason` says why (first problem found). */
export class ConfigError extends Error {
  constructor(reason) {
    super(`${CONFIG_FILE}: ${reason}`);
    this.name = 'ConfigError';
    this.reason = reason;
  }
}

const NUMBER_KEYS = ['lazyCharWarn', 'contextWindow', 'truncationLimit', 'truncationLimit200k', 'claudeMdLineWarn', 'hookOutputWarn', 'skillDescWarn'];
const STRING_KEYS = ['standardVersion', 'rulesIndex'];
const STRING_ARRAY_KEYS = ['adrDirs', 'locales', 'ignore'];
const ARRAY_KEYS = ['registries'];
const CLASSES = ['S', 'M', 'L', 'XL'];
const CHECK_MODES = ['off', 'warn', 'enforce'];

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const describe = (v) => (v === null ? 'null' : Array.isArray(v) ? 'an array' : typeof v);

const PRICE_KEYS = ['input', 'cacheWrite5m', 'cacheRead'];

/** The first problem with `cost.prices` (`{"<model>": {input, cacheWrite5m, cacheRead}}`, USD per MTok), or null. */
function pricesProblem(prices) {
  if (!isPlainObject(prices)) return `cost.prices must be an object, got ${describe(prices)}`;
  for (const [model, p] of Object.entries(prices)) {
    if (!isPlainObject(p)) return `cost.prices.${model} must be an object, got ${describe(p)}`;
    for (const [k, v] of Object.entries(p)) {
      if (!PRICE_KEYS.includes(k)) return `cost.prices.${model}.${k} is not a price key (use ${PRICE_KEYS.join(', ')})`;
      if (!(isNumber(v) && v >= 0)) return `cost.prices.${model}.${k} must be a number of 0 or more, got ${describe(v)}`;
    }
  }
  return null;
}

/** The first problem with the known keys of a parsed user config, or null. Unknown keys are left alone. */
const SCANNER_IDS = new Set(CATALOG.filter((c) => c.kind === 'det').map((c) => c.id));

/**
 * A verdict without a fingerprint keeps every finding of one scanner smell whose file matches `paths` (a glob or a
 * list of globs, as in `ignore`). It needs a reason, and it is refused for the smells `check` enforces by default.
 */
function globVerdictProblem(v, i) {
  if (v.smell === undefined && v.paths === undefined) return `verdicts[${i}] needs a fingerprint, or smell and paths`;
  if (v.smell === undefined || v.paths === undefined) return `verdicts[${i}] needs both smell and paths for a verdict by path glob`;
  if (typeof v.smell !== 'string' || !SCANNER_IDS.has(v.smell)) return `verdicts[${i}].smell must be a scanner finding id (PB0xx), got ${describe(v.smell)}`;
  if (DEFAULT_ENFORCE.includes(v.smell)) return `verdicts[${i}].smell: ${v.smell} is enforced by default (it loses or leaks instructions); keep it by fingerprint, one finding at a time`;
  const globs = typeof v.paths === 'string' ? [v.paths] : v.paths;
  if (!Array.isArray(globs) || globs.length === 0 || globs.some((g) => typeof g !== 'string' || g.trim() === '')) return `verdicts[${i}].paths must be a glob or a non-empty list of globs, got ${describe(v.paths)}`;
  if (typeof v.reason !== 'string' || v.reason.trim() === '') return `verdicts[${i}].reason must say why the team keeps these findings`;
  return null;
}

export function configProblem(user) {
  for (const k of NUMBER_KEYS) {
    if (k in user && !(isNumber(user[k]) && user[k] > 0)) return `${k} must be a positive number, got ${describe(user[k])}`;
  }
  for (const k of STRING_KEYS) {
    if (k in user && typeof user[k] !== 'string') return `${k} must be a string, got ${describe(user[k])}`;
  }
  for (const k of STRING_ARRAY_KEYS) {
    if (!(k in user)) continue;
    if (!Array.isArray(user[k])) return `${k} must be an array, got ${describe(user[k])}`;
    const i = user[k].findIndex((x) => typeof x !== 'string');
    if (i !== -1) return `${k}[${i}] must be a string, got ${describe(user[k][i])}`;
  }
  for (const k of ARRAY_KEYS) if (k in user && !Array.isArray(user[k])) return `${k} must be an array, got ${describe(user[k])}`;
  if ('class' in user && user.class !== null && !CLASSES.includes(user.class)) return `class must be one of S, M, L, XL or null`;
  if ('startDirs' in user && user.startDirs !== null) {
    if (!Array.isArray(user.startDirs)) return `startDirs must be an array or null, got ${describe(user.startDirs)}`;
    const i = user.startDirs.findIndex((x) => typeof x !== 'string');
    if (i !== -1) return `startDirs[${i}] must be a string, got ${describe(user.startDirs[i])}`;
  }
  if ('budgets' in user) {
    if (!isPlainObject(user.budgets)) return `budgets must be an object, got ${describe(user.budgets)}`;
    for (const [k, v] of Object.entries(user.budgets)) if (!(isNumber(v) && v > 0)) return `budgets.${k} must be a positive number, got ${describe(v)}`;
  }
  if ('checks' in user) {
    if (!isPlainObject(user.checks)) return `checks must be an object, got ${describe(user.checks)}`;
    for (const [k, v] of Object.entries(user.checks)) if (!CHECK_MODES.includes(v)) return `checks.${k} must be "off", "warn" or "enforce"`;
  }
  if ('verdicts' in user) {
    if (!Array.isArray(user.verdicts)) return `verdicts must be an array, got ${describe(user.verdicts)}`;
    for (let i = 0; i < user.verdicts.length; i++) {
      const v = user.verdicts[i];
      if (!isPlainObject(v)) return `verdicts[${i}] must be an object, got ${describe(v)}`;
      if (v.fingerprint === undefined || v.smell !== undefined || v.paths !== undefined) {
        const problem = globVerdictProblem(v, i);
        if (problem) return problem;
      }
      if (v.fingerprint !== undefined && typeof v.fingerprint !== 'string') return `verdicts[${i}].fingerprint must be a string`;
      if (typeof v.decision !== 'string') return `verdicts[${i}].decision must be a string`;
    }
  }
  if ('cost' in user) {
    if (!isPlainObject(user.cost)) return `cost must be an object, got ${describe(user.cost)}`;
    for (const [k, v] of Object.entries(user.cost)) {
      if (k === 'model') {
        if (typeof v !== 'string') return `cost.model must be a string, got ${describe(v)}`;
      } else if (k === 'prices') {
        const problem = pricesProblem(v);
        if (problem) return problem;
      } else if (!(isNumber(v) && v >= 0)) return `cost.${k} must be a number, got ${describe(v)}`;
    }
  }
  if ('facts' in user) {
    if (!isPlainObject(user.facts)) return `facts must be an object, got ${describe(user.facts)}`;
    for (const [k, v] of Object.entries(user.facts)) if (typeof v !== 'boolean') return `facts.${k} must be true or false, got ${describe(v)}`;
  }
  if ('factsMeasured' in user && user.factsMeasured !== null) {
    if (!isPlainObject(user.factsMeasured)) return `factsMeasured must be an object or null, got ${describe(user.factsMeasured)}`;
    for (const k of ['claudeVersion', 'model', 'date']) {
      if (k in user.factsMeasured && typeof user.factsMeasured[k] !== 'string') return `factsMeasured.${k} must be a string, got ${describe(user.factsMeasured[k])}`;
    }
  }
  return null;
}

/** Defaults merged with `.agent-setup.json`. Throws a ConfigError when the file is not valid JSON or a known key has the wrong shape. */
export function loadConfig(root) {
  const text = readText(root, CONFIG_FILE);
  if (text === null) return clone(DEFAULTS);
  let user;
  try {
    user = JSON.parse(text);
  } catch (e) {
    throw new ConfigError(`invalid JSON (${e.message})`);
  }
  if (!isPlainObject(user)) throw new ConfigError('must be a JSON object');
  const problem = configProblem(user);
  if (problem) throw new ConfigError(problem);
  const cfg = merge(DEFAULTS, user);
  // The lazy-file cut depends on the window. A user who sets only the window
  // (≤ 200000) gets the 200K-window limit, not the 1M-window default.
  if (user.contextWindow !== undefined && user.truncationLimit === undefined && cfg.contextWindow <= 200000) {
    cfg.truncationLimit = cfg.truncationLimit200k;
  }
  return cfg;
}
