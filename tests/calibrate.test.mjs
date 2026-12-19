import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { calibrate, CalibrateError, pickSamples } from '../src/calibrate.mjs';
import { main } from '../bin/agent-setup.mjs';
import { tempDir } from './helpers.mjs';

/** A fake fetch: 10 tokens for the one-character baseline, text length + 10 otherwise. Records every call. */
function fakeFetch({ ok = true, status = 200, body } = {}) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const content = calls.at(-1).body.messages[0].content;
    const json = body ?? { input_tokens: content === '.' ? 10 : content.length + 10 };
    return { ok, status, json: async () => json };
  };
  fn.calls = calls;
  return fn;
}

test('calibrate: counted is the API count minus the empty baseline', async () => {
  const text = 'a'.repeat(100);
  const fetchImpl = fakeFetch();
  const r = await calibrate([{ path: 'CLAUDE.md', text }], { apiKey: 'k-test', fetchImpl });
  assert.equal(r.samples[0].counted, 100);
  assert.equal(r.samples[0].path, 'CLAUDE.md');
  assert.equal(r.samples[0].estimated, 29); // ceil(100 / 3.5)
  assert.equal(r.ratio, 100 / 29);
});

test('calibrate: request shape (endpoint, headers, body, default model)', async () => {
  const fetchImpl = fakeFetch();
  await calibrate([{ path: 'a.md', text: 'hello' }], { apiKey: 'k-test', fetchImpl });
  const { url, init, body } = fetchImpl.calls[1];
  assert.equal(url, 'https://api.anthropic.com/v1/messages/count_tokens');
  assert.equal(init.method, 'POST');
  assert.deepEqual(init.headers, { 'x-api-key': 'k-test', 'anthropic-version': '2026-10-21', 'content-type': 'application/json' });
  assert.equal(body.model, process.env.AGENT_SETUP_MODEL || 'claude-opus-5-5');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'hello' }]);
  assert.deepEqual(fetchImpl.calls.map((c) => c.body.messages[0].content), ['.', 'hello']);
});

test('calibrate: an explicit model is used; the baseline is requested once for many samples', async () => {
  const fetchImpl = fakeFetch();
  const r = await calibrate([{ path: 'a', text: 'x'.repeat(35) }, { path: 'b', text: 'y'.repeat(70) }], { apiKey: 'k', model: 'm-test', fetchImpl });
  assert.ok(fetchImpl.calls.every((c) => c.body.model === 'm-test'));
  assert.equal(fetchImpl.calls.length, 3);
  assert.equal(r.ratio, 105 / 30);
});

test('calibrate: without a key it throws an input error and makes no request', async () => {
  const fetchImpl = fakeFetch();
  await assert.rejects(calibrate([{ path: 'a', text: 'x' }], { apiKey: '', fetchImpl }), (e) => e instanceof CalibrateError && e.kind === 'input');
  assert.equal(fetchImpl.calls.length, 0);
});

test('calibrate: an API error names the status and message, never the key', async () => {
  const fetchImpl = fakeFetch({ ok: false, status: 401, body: { error: { type: 'authentication_error', message: 'invalid x-api-key' } } });
  await assert.rejects(calibrate([{ path: 'a', text: 'x' }], { apiKey: 'sk-secret-key-123456', fetchImpl }), (e) => {
    assert.equal(e.kind, 'api');
    assert.match(e.message, /401/);
    assert.match(e.message, /authentication_error/);
    assert.ok(!e.message.includes('sk-secret-key-123456'));
    return true;
  });
});

test('calibrate: a network failure does not leak the key', async () => {
  const fetchImpl = async () => { throw new Error('connect ECONNREFUSED key=sk-secret-key-123456'); };
  await assert.rejects(calibrate([{ path: 'a', text: 'x' }], { apiKey: 'sk-secret-key-123456', fetchImpl }), (e) => {
    assert.equal(e.kind, 'api');
    assert.ok(!e.message.includes('sk-secret-key-123456'));
    return true;
  });
});

test('calibrate: a token-shaped string in a file never reaches the request body', async () => {
  const dir = tempDir('agent-setup-calibrate-');
  writeFileSync(join(dir, 'CLAUDE.md'), 'use figd_ABCDEFGHIJKLMNOPQRSTUV for the design api\n');
  const samples = pickSamples(dir);
  const fetchImpl = fakeFetch();
  await calibrate(samples, { apiKey: 'k', fetchImpl });
  for (const c of fetchImpl.calls) assert.ok(!JSON.stringify(c.body).includes('ABCDEFGHIJKLMNOPQRSTUV'));
});

test('pickSamples: instruction files only, largest first, capped', () => {
  const dir = tempDir('agent-setup-calibrate-');
  const put = (rel, text) => {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), text);
  };
  put('CLAUDE.md', 'a'.repeat(50));
  put('app/CLAUDE.md', 'b'.repeat(500));
  put('.claude/rules/r.md', 'c'.repeat(200));
  put('README.md', 'not an instruction file');
  put('src/index.js', 'nope');
  put('node_modules/pkg/CLAUDE.md', 'd'.repeat(9000));
  put('vendor/lib/AGENTS.md', 'e'.repeat(9000));
  put('dist/CLAUDE.md', 'f'.repeat(9000));
  const picked = pickSamples(dir, { max: 3 });
  assert.deepEqual(picked.map((s) => s.path), ['app/CLAUDE.md', '.claude/rules/r.md', 'CLAUDE.md']);
  assert.equal(pickSamples(dir, { max: 2 }).length, 2);
});

test('CLI calibrate: no instruction files is an input error before anything is announced or sent', async () => {
  const dir = tempDir('agent-setup-calibrate-');
  writeFileSync(join(dir, 'README.md'), 'x');
  const saved = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'k-test';
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('network must not be used'); };
  try {
    const err = [];
    const code = await main(['calibrate', dir], { stdout: () => {}, stderr: (s) => err.push(s) });
    assert.equal(code, 2);
    assert.ok(!err.join('').includes('sending'));
    assert.match(err.join(''), /no instruction files/);
  } finally {
    globalThis.fetch = realFetch;
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = saved;
  }
});

test('CLI calibrate: without ANTHROPIC_API_KEY it exits 2 with a message and sends nothing', async () => {
  const dir = tempDir('agent-setup-calibrate-');
  writeFileSync(join(dir, 'CLAUDE.md'), '# hi\n');
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  const realFetch = globalThis.fetch;
  let called = 0;
  globalThis.fetch = async () => { called++; throw new Error('network must not be used'); };
  try {
    const err = [];
    const code = await main(['calibrate', dir], { stdout: () => {}, stderr: (s) => err.push(s) });
    assert.equal(code, 2);
    assert.match(err.join(''), /ANTHROPIC_API_KEY/);
    assert.equal(called, 0);
  } finally {
    globalThis.fetch = realFetch;
    if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  }
});
