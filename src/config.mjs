// Defaults and `.agent-setup.json` loading. Runtime imports: node:* only.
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
  },
  facts: {
    inheritDotClaudeFromAncestors: true,
    grepTriggersPathRules: false,
    globTriggersPathRules: false,
    startupFilesTruncated: false,
    ancestorImportsLoad: false,
  },
};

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

export function loadConfig(root) {
  const text = readText(root, CONFIG_FILE);
  if (text === null) return clone(DEFAULTS);
  let user;
  try {
    user = JSON.parse(text);
  } catch (e) {
    throw new Error(`${CONFIG_FILE}: invalid JSON (${e.message})`);
  }
  if (!isPlainObject(user)) throw new Error(`${CONFIG_FILE}: must be a JSON object`);
  const cfg = merge(DEFAULTS, user);
  // The lazy-file cut depends on the window. A user who sets only the window
  // (≤ 200000) gets the 200K-window limit, not the 1M-window default.
  if (user.contextWindow !== undefined && user.truncationLimit === undefined && cfg.contextWindow <= 200000) {
    cfg.truncationLimit = cfg.truncationLimit200k;
  }
  return cfg;
}
