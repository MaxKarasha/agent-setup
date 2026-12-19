// The audit report `.agent-setup/report.json` and its validator. The `audit` skill (a model) writes the report; this
// module is the deterministic gate behind `agent-setup validate-report`: every finding must carry its evidence, a
// conclusion, a proposal, the effect, the cost, alternatives that include "do nothing" and a confidence, and, given the
// scan, the report must cover every scan finding. The prose is free (the report is written in the user's language);
// only its structure and the vocabulary of the enums are fixed. Errors are one line each and quote no report text
// beyond ids and enum values, passed through `safeText`. Runtime imports: sibling modules only.
import { CATALOG, SEVERITIES } from './catalog.mjs';
import { safeText } from './safe-text.mjs';

export const REPORT_SCHEMA_VERSION = 1;
export const LABELS = ['estimated', 'calibrated', 'measured'];
export const CLASSES = ['S', 'M', 'L', 'XL'];
export const COSTS = ['S', 'M', 'L'];
export const CONFIDENCES = ['high', 'medium', 'low'];
export const VERDICTS = ['proposed', 'keep', 'apply'];
/** An alternative that is "do nothing": the English words, or the marker the skill adds in a report in another language. */
export const DO_NOTHING = /^\s*(?:do nothing|\[do-nothing\])/i;
const FINGERPRINT = /^[0-9a-f]{12}$/;

const known = new Set(CATALOG.map((c) => c.id));
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isCount = (v) => Number.isInteger(v) && v >= 0;
const isAmount = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const show = (v) => (typeof v === 'string' ? safeText(v, { oneLine: true }).slice(0, 40) : typeof v);

/** True when `scan` has the shape of a scan result that coverage can be checked against. */
export const isScanResult = (scan) => isObject(scan) && Array.isArray(scan.findings);

/** Keys that must exist with a value `ok` accepts; pushes one error per problem. */
function field(errors, where, obj, key, ok, what) {
  if (!(key in obj)) errors.push(`${where}.${key} is missing`);
  else if (!ok(obj[key])) errors.push(`${where}.${key} must be ${what}`);
}

const oneOf = (list) => (v) => list.includes(v);
const listOf = (list) => list.join(', ');

function checkFinding(errors, f, i) {
  const where = `findings[${i}]`;
  if (!isObject(f)) {
    errors.push(`${where} must be an object`);
    return;
  }
  if (!('id' in f)) errors.push(`${where}.id is missing`);
  else if (typeof f.id !== 'string' || !known.has(f.id)) errors.push(`${where}.id ${show(f.id)} is not a known finding id`);
  field(errors, where, f, 'severity', oneOf(SEVERITIES), `one of ${listOf(SEVERITIES)}`);
  field(errors, where, f, 'file', (v) => v === null || isText(v), 'a path or null');
  field(errors, where, f, 'line', (v) => v === null || (Number.isInteger(v) && v >= 1), 'a line number or null');
  for (const key of ['title', 'evidence', 'conclusion', 'proposal', 'effect']) {
    if (!(key in f)) errors.push(`${where}.${key} is missing`);
    else if (!isText(f[key])) errors.push(`${where}.${key} must not be empty`);
  }
  field(errors, where, f, 'cost', oneOf(COSTS), `one of ${listOf(COSTS)}`);
  field(errors, where, f, 'confidence', oneOf(CONFIDENCES), `one of ${listOf(CONFIDENCES)}`);
  field(errors, where, f, 'label', oneOf(LABELS), `one of ${listOf(LABELS)}`);
  field(errors, where, f, 'verdict', oneOf(VERDICTS), `one of ${listOf(VERDICTS)}`);
  if (!('alternatives' in f)) errors.push(`${where}.alternatives is missing`);
  else if (!Array.isArray(f.alternatives) || !f.alternatives.every(isText)) errors.push(`${where}.alternatives must be a list of non-empty strings`);
  else if (!f.alternatives.some((a) => DO_NOTHING.test(a))) errors.push(`${where}.alternatives needs a "do nothing" entry (starting with "do nothing", or with the marker [do-nothing] in another language)`);
  if (!('fingerprint' in f)) errors.push(`${where}.fingerprint is missing`);
  else if (f.fingerprint === null) {
    // only model-judged findings (PB1xx) have no scanner fingerprint
    if (typeof f.id === 'string' && /^PB0/.test(f.id)) errors.push(`${where}.fingerprint is null: a ${f.id} finding comes from the scan and carries its fingerprint`);
  } else if (typeof f.fingerprint !== 'string' || !FINGERPRINT.test(f.fingerprint)) errors.push(`${where}.fingerprint must be 12 hex characters or null`);
}

/**
 * Errors of a report, one string per problem (empty when the report is valid). With `scan` (a scan result), every
 * scan finding must be covered: its fingerprint appears in `report.findings[].fingerprint`, else
 * `missing scan finding <id> <file>`.
 */
export function validateReport(report, scan = null) {
  const errors = [];
  if (!isObject(report)) return ['the report must be a JSON object'];

  if (report.schemaVersion !== REPORT_SCHEMA_VERSION) errors.push(`schemaVersion must be ${REPORT_SCHEMA_VERSION}`);
  field(errors, 'report', report, 'language', isText, 'a non-empty string');
  field(errors, 'report', report, 'generatedAt', isText, 'a non-empty string');

  if (!isObject(report.profile)) errors.push('profile must be an object');
  else {
    field(errors, 'profile', report.profile, 'class', oneOf(CLASSES), `one of ${listOf(CLASSES)}`);
    field(errors, 'profile', report.profile, 'files', isCount, 'a whole number');
    field(errors, 'profile', report.profile, 'workspaces', isCount, 'a whole number');
  }

  if (!isObject(report.summary)) errors.push('summary must be an object');
  else {
    const s = report.summary;
    for (const key of ['costBefore', 'costAfter', 'contextShareBefore', 'contextShareAfter']) field(errors, 'summary', s, key, isAmount, 'a number, 0 or more');
    field(errors, 'summary', s, 'unseenRules', isCount, 'a whole number');
    field(errors, 'summary', s, 'maturity', (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 5), 'a level from 0 to 5, or null when it could not be computed');
    field(errors, 'summary', s, 'label', oneOf(LABELS), `one of ${listOf(LABELS)}`);
  }

  if (!Array.isArray(report.startup)) errors.push('startup must be a list');
  else {
    report.startup.forEach((row, i) => {
      const where = `startup[${i}]`;
      if (!isObject(row)) return errors.push(`${where} must be an object`);
      field(errors, where, row, 'dir', (v) => typeof v === 'string', 'a string');
      field(errors, where, row, 'tokensBefore', isCount, 'a whole number');
      field(errors, where, row, 'tokensProjected', isCount, 'a whole number');
      field(errors, where, row, 'label', oneOf(LABELS), `one of ${listOf(LABELS)}`);
    });
  }

  const findings = Array.isArray(report.findings) ? report.findings : null;
  if (!findings) errors.push('findings must be a list');
  else findings.forEach((f, i) => checkFinding(errors, f, i));

  if (!Array.isArray(report.goodPractices)) errors.push('goodPractices must be a list');
  else {
    report.goodPractices.forEach((g, i) => {
      if (!isObject(g)) return errors.push(`goodPractices[${i}] must be an object`);
      for (const key of ['title', 'evidence']) {
        if (!(key in g)) errors.push(`goodPractices[${i}].${key} is missing`);
        else if (!isText(g[key])) errors.push(`goodPractices[${i}].${key} must not be empty`);
      }
    });
  }

  if (!Array.isArray(report.plan)) errors.push('plan must be a list');
  else {
    const inReport = new Set((findings ?? []).filter(isObject).map((f) => f.id));
    report.plan.forEach((step, i) => {
      const where = `plan[${i}]`;
      if (!isObject(step)) return errors.push(`${where} must be an object`);
      field(errors, where, step, 'order', (v) => Number.isInteger(v) && v >= 1, 'a whole number from 1');
      field(errors, where, step, 'summary', isText, 'a non-empty string');
      if (!('findingIds' in step)) return errors.push(`${where}.findingIds is missing`);
      if (!Array.isArray(step.findingIds) || step.findingIds.length === 0) return errors.push(`${where}.findingIds must be a non-empty list of finding ids`);
      step.findingIds.forEach((id, j) => {
        if (typeof id !== 'string' || !known.has(id)) errors.push(`${where}.findingIds[${j}] ${show(id)} is not a known finding id`);
        else if (!inReport.has(id)) errors.push(`${where}.findingIds[${j}] ${id} is not a finding of this report`);
      });
    });
  }

  for (const key of ['builtins', 'notVerified']) {
    if (!Array.isArray(report[key]) || !report[key].every(isText)) errors.push(`${key} must be a list of non-empty strings`);
  }

  if (scan !== null && scan !== undefined) {
    if (!isScanResult(scan)) errors.push('the scan has no findings list');
    else {
      const covered = new Set((findings ?? []).filter(isObject).map((f) => f.fingerprint).filter((fp) => typeof fp === 'string'));
      for (const f of scan.findings) {
        if (!isObject(f) || typeof f.fingerprint !== 'string' || covered.has(f.fingerprint)) continue;
        errors.push(`missing scan finding ${show(f.id)} ${f.file == null ? '-' : safeText(f.file, { oneLine: true })}`);
      }
    }
  }
  return errors;
}
