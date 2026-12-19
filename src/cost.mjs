// Money and context share for the executive report. Every number is `estimated`: tokens come from a character-based
// estimate, prices from the dated `pricing.json`. With prompt caching the always-on instructions are cheap per turn;
// nothing here scales the result up. Runtime imports: node:* and sibling modules only.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULTS } from './config.mjs';

const PRICING_FILE = fileURLToPath(new URL('../pricing.json', import.meta.url));
const PRICE_KEYS = ['input', 'cacheWrite5m', 'cacheRead'];

/** The dated price list shipped in `pricing.json`: {date, source, unit, models, notes}. */
export function loadPricing() {
  return JSON.parse(readFileSync(PRICING_FILE, 'utf8'));
}

const complete = (p) => p != null && typeof p === 'object' && PRICE_KEYS.every((k) => typeof p[k] === 'number' && Number.isFinite(p[k]));
const own = (obj, key) => (obj != null && typeof obj === 'object' && Object.hasOwn(obj, key) ? obj[key] : undefined);

/**
 * Prices (USD per MTok) of `model`: its entry in `pricing`, with the keys of `overrides[model]` (`cost.prices` of
 * `.agent-setup.json`) laid over it. Null when the result lacks one of input, cacheWrite5m, cacheRead.
 */
export function pricesFor(pricing, model, overrides = {}) {
  const merged = { ...own(pricing?.models, model), ...own(overrides, model) };
  return complete(merged) ? merged : null;
}

const round6 = (n) => Math.round(n * 1e6) / 1e6;
const fmt = (n) => n.toLocaleString('en-US');

/**
 * Money for `tokens` of always-on instructions, with prompt caching. A session writes the prefix to the cache once at
 * its start and again after each cache expiry, and reads it from the cache on every other turn:
 *   writes = min(1 + expiries, turns), reads = max(0, turns − writes)
 *   perSession = tokens × writes × cacheWrite5m + tokens × reads × cacheRead   (÷ 1e6)
 * `cfg` is `config.cost`; `prices` comes from `pricesFor`. Returns USD: `perSession`, `perDevMonth`, `perTeamMonth`,
 * the `assumptions` to print next to them, and `label: 'estimated'`. Without usable prices (a model nobody priced) the
 * amounts are null and an assumption says "no price for <model>"; it never throws and never invents a price.
 */
export function costOf(tokens, cfg, prices) {
  if (!complete(prices)) {
    return {
      perSession: null,
      perDevMonth: null,
      perTeamMonth: null,
      assumptions: [`no price for ${cfg.model ?? 'the configured model'}: add cost.prices to .agent-setup.json to get dollar amounts.`],
      label: 'estimated',
    };
  }
  const { turnsPerSession: turns, cacheExpiriesPerSession: expiries, sessionsPerDevDay: perDay, workDaysPerMonth: days, developers } = cfg;
  const writes = Math.min(1 + expiries, Math.max(turns, 0)); // a session cannot write more often than it has turns
  const reads = Math.max(0, turns - writes);
  const perSession = (tokens * writes * prices.cacheWrite5m + tokens * reads * prices.cacheRead) / 1e6;
  const perDevMonth = perSession * perDay * days;
  const perTeamMonth = perDevMonth * developers;
  const model = cfg.model ? ` for ${cfg.model}` : '';
  return {
    perSession: round6(perSession),
    perDevMonth: round6(perDevMonth),
    perTeamMonth: round6(perTeamMonth),
    assumptions: [
      `${fmt(tokens)} tokens of instructions loaded at the start of every session (estimated from characters, not counted by the API).`,
      `${turns} turns per session, ${perDay} sessions per developer per day, ${days} working days per month, ${developers} developers.`,
      `Prompt caching: ${writes} cache writes per session (one at the start, then one after each of up to ${expiries} cache expiries) and ${reads} cache reads; all other input is not priced here.`,
      `Prices${model}: cache write ${prices.cacheWrite5m}, cache read ${prices.cacheRead} USD per MTok (5-minute cache, list prices).`,
      ...(own(cfg.prices, cfg.model) ? [`Prices for ${cfg.model} were overridden in .agent-setup.json (cost.prices).`] : []),
      'The pricing documentation says newer tokenizers produce about 30% more tokens than older estimates; no correction is applied.',
      'All amounts are estimated. Subscription plans bill by usage limits, not by these dollars.',
    ],
    label: 'estimated',
  };
}

/** Percent of the context window that `tokens` take, one decimal. */
export function contextShare(tokens, windowTokens = DEFAULTS.contextWindow) {
  if (!(windowTokens > 0)) return 0;
  return Math.round((tokens / windowTokens) * 1000) / 10;
}
