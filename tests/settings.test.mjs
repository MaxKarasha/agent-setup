import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { listFiles } from '../src/files.mjs';
import { loadConfig } from '../src/config.mjs';
import { locales } from '../src/locales/index.mjs';
import { lazyAreas } from '../src/loadmodel.mjs';
import { listSkills } from '../src/skills.mjs';
import {
  findSecrets,
  hooksOf,
  mergePermissions,
  personalLayer,
  readSettings,
  redactSecrets,
  redactSecretsStrict,
  runSessionStartHooks,
  settingsGotchas,
  unboundedOutputHooks,
} from '../src/settings.mjs';
import { makeRepo, materialize, tempDir } from './helpers.mjs';

/** Write `files` ({relPath: text}) under `dir`. */
function put(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
}

/** Auto-memory folder name of `root`: every non-alphanumeric character becomes `-`. */
/** A fake token, built at run time. */
const FAKE = `figd_${'Z'.repeat(24)}`;

const slugOf = (root) => root.replace(/[^A-Za-z0-9]/g, '-');

// --- skills -----------------------------------------------------------------

test('listSkills: model-invocable skill is costed, user-invoked skill is free', () => {
  const root = materialize('settings');
  const skills = listSkills(root, '');
  assert.deepEqual(skills.map((s) => s.name), ['a', 'b']);
  const [a, b] = skills;
  assert.equal(a.path, '.claude/skills/a/SKILL.md');
  assert.equal(a.modelInvocable, true);
  assert.equal(a.descChars, 500);
  assert.ok(a.tokens > 0);
  assert.equal(a.parseError, null);
  assert.equal(b.modelInvocable, false);
  assert.equal(b.tokens, 0);
  assert.equal(b.descChars, 'Run the demo release checklist.'.length);
});

test('listSkills: when_to_use counts, a missing description falls back to the first paragraph, a broken one is flagged', () => {
  const root = makeRepo({
    '.claude/skills/w/SKILL.md': '---\nname: w\ndescription: Short.\nwhen_to_use: Use it when asked.\n---\nBody.\n',
    '.claude/skills/nodesc/SKILL.md': '---\nname: nodesc\n---\nFirst paragraph here.\n\nSecond paragraph.\n',
    '.claude/skills/broken/SKILL.md': '---\ndescription: [oops\n---\nBody.\n',
    '.claude/skills/empty/notes.md': 'not a skill\n',
  });
  const by = Object.fromEntries(listSkills(root, '').map((s) => [s.name, s]));
  assert.equal(by.w.descChars, 'Short.'.length + 'Use it when asked.'.length);
  assert.equal(by.nodesc.descChars, 'First paragraph here.'.length);
  assert.equal(by.broken.modelInvocable, true);
  assert.match(by.broken.parseError, /./);
  assert.equal(by.empty, undefined);
  assert.deepEqual(listSkills(root, 'no/such/dir'), []);
});

test('listSkills plugs into lazyAreas as ctx.listSkills', () => {
  const root = makeRepo({
    'pkg/.claude/skills/s/SKILL.md': '---\nname: s\ndescription: Does a thing.\n---\nBody.\n',
    'pkg/.claude/skills/u/SKILL.md': '---\nname: u\ndescription: Hidden.\ndisable-model-invocation: true\n---\nBody.\n',
  });
  const config = loadConfig(root);
  const ctx = { config, files: listFiles(root), loc: locales(config.locales), home: tempDir('agent-setup-home-'), listSkills };
  const [area] = lazyAreas(root, '', ctx);
  assert.equal(area.dir, 'pkg');
  assert.deepEqual(area.files.map((f) => [f.path, f.reason]), [['pkg/.claude/skills/s/SKILL.md', 'skill-listing']]);
  assert.ok(area.tokens > 0);
});

// --- settings files ---------------------------------------------------------

test('readSettings: shared and local files, local file kept out of git', () => {
  const root = materialize('settings');
  const s = readSettings(root, '');
  assert.equal(s.sharedPath, '.claude/settings.json');
  assert.equal(s.localPath, '.claude/settings.local.json');
  assert.ok(s.shared.hooks);
  assert.equal(s.local.permissions.allow.length, 25);
  assert.equal(s.localTracked, false);
  assert.equal(s.sharedError, null);
});

test('readSettings: tracked local file, invalid JSON, nothing inherited from the parent', () => {
  const root = makeRepo({
    '.claude/settings.json': '{ "hooks": ',
    '.claude/settings.local.json': '{ "permissions": { "allow": [] } }',
    'sub/x.txt': 'x',
  });
  // a global gitignore may hide settings.local.json from `git add -A`; track it explicitly
  execFileSync('git', ['add', '-f', '.claude/settings.local.json'], { cwd: root, stdio: 'ignore' });
  const s = readSettings(root, '');
  assert.equal(s.shared, null);
  assert.match(s.sharedError, /./);
  assert.equal(s.localTracked, true);
  const sub = readSettings(root, 'sub');
  assert.equal(sub.shared, null);
  assert.equal(sub.local, null);
  assert.equal(sub.localTracked, false);
  assert.equal(sub.sharedPath, 'sub/.claude/settings.json');
});

// --- secrets ----------------------------------------------------------------

test('findSecrets: the fixture holds one figma token, masked and never echoed', () => {
  const root = materialize('settings');
  const { local } = readSettings(root, '');
  const found = findSecrets(local, 'settings.local.json');
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, 'figma');
  assert.equal(found[0].masked, 'figd…');
  assert.match(found[0].where, /^settings\.local\.json\.permissions\.allow\[\d+\]$/);
  assert.ok(!JSON.stringify(found).includes('ABCDEFGHIJ'));
});

test('findSecrets: every kind, built at run time from obviously fake pieces', () => {
  const samples = {
    figma: `figd_${'F'.repeat(24)}`,
    github: `ghp_${'G'.repeat(30)}`,
    'github-pat': `github_pat_${'P'.repeat(40)}`,
    sk: `sk-${'k'.repeat(24)}`,
    slack: `xoxb-${'1'.repeat(12)}`,
    aws: `AKIA${'A'.repeat(16)}`,
    'private-key': '-----BEGIN RSA PRIVATE KEY-----',
  };
  for (const [kind, token] of Object.entries(samples)) {
    const found = findSecrets(`export TOKEN=${token} # note`, 'x');
    assert.deepEqual(found.map((f) => f.kind), [kind], kind);
    assert.ok(!found[0].masked.includes(token.slice(5)), kind);
  }
});

test('findSecrets: ordinary text and short values are not secrets', () => {
  assert.deepEqual(findSecrets('ask-the-user-before-deleting-anything-in-production', 'x'), []);
  assert.deepEqual(findSecrets('sk-short', 'x'), []);
  assert.deepEqual(findSecrets(['figd_short', { a: 1, b: null }], 'x'), []);
  assert.deepEqual(findSecrets({ a: [`xoxp-${'2'.repeat(10)}`] }, 'cfg').map((f) => f.where), ['cfg.a[0]']);
});

// --- permission gotchas -----------------------------------------------------

test('settingsGotchas: allow shadowed by ask, and Write next to Edit, in the fixture', () => {
  const root = materialize('settings');
  const gotchas = settingsGotchas(readSettings(root, '').local);
  const shadow = gotchas.find((g) => g.kind === 'allow-shadowed-by-ask');
  assert.equal(shadow.rule, 'Bash(git push:*)');
  assert.match(shadow.detail, /git push/);
  const edit = gotchas.find((g) => g.kind === 'edit-covers-write');
  assert.equal(edit.rule, 'Write(docs/**)');
  assert.equal(gotchas.length, 2);
});

test('settingsGotchas: deny beats allow, a narrower ask does not shadow a broader allow', () => {
  const g = settingsGotchas({
    permissions: {
      allow: ['Bash(rm -rf build)', 'Bash(git:*)', 'Read(docs/api/x.md)', 'Edit(src/a.ts)'],
      ask: ['Bash(git push:*)'],
      deny: ['Bash(rm:*)', 'Read(docs/**)', 'Write(src/**)'],
    },
  });
  assert.deepEqual(
    g.map((x) => [x.kind, x.rule]),
    [
      ['allow-shadowed-by-deny', 'Bash(rm -rf build)'],
      ['allow-shadowed-by-deny', 'Read(docs/api/x.md)'],
      ['allow-shadowed-by-deny', 'Edit(src/a.ts)'],
    ],
  );
  assert.deepEqual(settingsGotchas({}), []);
  assert.deepEqual(settingsGotchas(null), []);
});

// --- hooks ------------------------------------------------------------------

test('hooksOf and unboundedOutputHooks read the fixture hooks', () => {
  const root = materialize('settings');
  const hooks = hooksOf(readSettings(root, '').shared);
  assert.equal(hooks.length, 3);
  assert.deepEqual(hooks.map((h) => [h.event, h.matcher, h.command]), [
    ['PostToolUse', 'Edit|Write', 'node format.mjs'],
    ['SessionStart', 'startup', 'node print.mjs'],
    ['SessionStart', '', 'cat docs/STATUS.md'],
  ]);
  const flagged = unboundedOutputHooks(hooks);
  assert.deepEqual(flagged.map((f) => f.command), ['cat docs/STATUS.md']);
  assert.match(flagged[0].reason, /SessionStart/);
  assert.deepEqual(hooksOf({}), []);
  assert.deepEqual(hooksOf({ hooks: { Stop: 'nope' } }), []);
});

test('unboundedOutputHooks: bounded cat, heredocs and other events are fine', () => {
  const ev = (event, command) => ({ event, matcher: '', command });
  const ok = [
    ev('SessionStart', 'cat docs/STATUS.md | head -n 20'),
    ev('SessionStart', 'head -c 2000 docs/STATUS.md'),
    ev('SessionStart', 'cat docs/STATUS.md | tail -n 5'),
    ev('SessionStart', 'cat <<EOF\nhello\nEOF'),
    ev('SessionStart', 'cat docs/STATUS.md 2>&1 | head -n 5'),
    ev('SessionStart', 'echo done'),
    ev('PostToolUse', 'cat out.log'),
  ];
  assert.deepEqual(unboundedOutputHooks(ok), []);
  const bad = [ev('UserPromptSubmit', 'cat notes.md'), ev('SessionStart', 'echo start; cat -n docs/STATUS.md')];
  assert.equal(unboundedOutputHooks(bad).length, 2);
  // `head` inside a file name is not a limit
  assert.equal(unboundedOutputHooks([ev('SessionStart', 'cat docs/head.md')]).length, 1);
  assert.equal(unboundedOutputHooks([ev('SessionStart', 'cat docs/tail.md')]).length, 1);
});

// --- running SessionStart hooks ---------------------------------------------

test('runSessionStartHooks: measures the output of the fixture hooks', () => {
  const root = materialize('settings');
  const runs = runSessionStartHooks(root, '');
  assert.equal(runs.length, 2);
  const print = runs.find((r) => r.command === 'node print.mjs');
  assert.ok(print.outChars >= 3000);
  assert.ok(print.outTokens > 0);
  assert.equal(print.exitCode, 0);
  assert.equal(print.timedOut, false);
});

const hookGroup = (command, matcher) => ({ ...(matcher === undefined ? {} : { matcher }), hooks: [{ type: 'command', command }] });
const repoWithHooks = (SessionStart, extra = {}) => makeRepo({ '.claude/settings.json': JSON.stringify({ hooks: { SessionStart, ...extra } }) });

test('runSessionStartHooks: exit code, matchers, other events and escapes', () => {
  const root = repoWithHooks(
    [hookGroup('node -e "process.exit(3)"'), hookGroup('node -e "console.log(1)"', 'resume')],
    { Stop: [hookGroup('node -e "console.log(2)"')] },
  );
  const runs = runSessionStartHooks(root, '', { timeoutMs: 10000 });
  assert.deepEqual(runs.map((r) => r.command), ['node -e "process.exit(3)"']);
  assert.equal(runs[0].exitCode, 3);
  assert.equal(runs[0].outChars, 0);
  assert.equal(runs[0].timedOut, false);
  assert.deepEqual(runSessionStartHooks(root, '../elsewhere'), []);
  assert.deepEqual(runSessionStartHooks(root, 'missing/dir'), []);
});

test('runSessionStartHooks: a hook that runs too long is killed and reported as timed out', () => {
  const root = repoWithHooks([hookGroup('node -e "setTimeout(() => {}, 60000)"', 'startup|resume')]);
  const [run] = runSessionStartHooks(root, '', { timeoutMs: 400 });
  assert.equal(run.exitCode, null);
  assert.equal(run.timedOut, true);
});

test('runSessionStartHooks: a timeout kills the children of the shell too', { skip: process.platform === 'win32' }, async () => {
  const marker = join(tempDir('agent-setup-pid-'), 'pid');
  const child = `require('fs').writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 60000)`;
  const root = repoWithHooks([hookGroup(`node -e "${child}" "${marker}"; echo after`)]);
  // The run kills the child at the timeout, so the child must have started before it: 4 s leaves room on a busy
  // machine. The marker is polled (up to 5 s) because the file may exist before its content does.
  const [run] = runSessionStartHooks(root, '', { timeoutMs: 4000 });
  assert.equal(run.timedOut, true);
  let pid = NaN;
  for (let i = 0; i < 100 && !(pid > 0); i++) {
    try {
      pid = Number(readFileSync(marker, 'utf8') || NaN);
    } catch {
      // not written yet
    }
    if (!(pid > 0)) await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(pid > 0, 'the child never wrote its pid marker');
  let alive = true;
  for (let i = 0; i < 20 && alive; i++) {
    try {
      process.kill(pid, 0);
      await new Promise((r) => setTimeout(r, 50));
    } catch {
      alive = false;
    }
  }
  assert.equal(alive, false, 'the child of the shell survived the timeout');
});

test('runSessionStartHooks: flags output cut at the buffer limit', () => {
  const root = repoWithHooks([hookGroup('node -e "process.stdout.write(\'x\'.repeat(20 * 1024 * 1024))"')]);
  const [run] = runSessionStartHooks(root, '', { timeoutMs: 20000 });
  assert.equal(run.outputTruncated, true);
  assert.ok(run.outChars > 0);
  assert.equal(run.timedOut, false);
});

// --- secrets never leave through other return values ------------------------

test('redactSecrets: keeps the text, masks the token', () => {
  assert.equal(redactSecrets(`curl -H "X: ${FAKE}" https://x`), 'curl -H "X: figd…" https://x');
  assert.equal(redactSecrets('no secret here'), 'no secret here');
});

test('settingsGotchas: a secret in a shadowed rule is redacted everywhere', () => {
  const rule = `Bash(curl -H "X: ${FAKE}" https://x)`;
  const gotchas = settingsGotchas({ permissions: { allow: [rule], ask: ['Bash(curl:*)'] } });
  assert.equal(gotchas.length, 1);
  assert.equal(gotchas[0].kind, 'allow-shadowed-by-ask');
  assert.ok(!JSON.stringify(gotchas).includes('ZZZZZZ'));
  assert.match(gotchas[0].rule, /figd…/);
});

test('hooks: a secret in a command is redacted in every returned value, yet the raw command still runs', () => {
  const command = `node -e "console.log('${FAKE}'.length)"; cat notes.md`;
  const root = repoWithHooks([hookGroup(command)]);
  const settings = readSettings(root, '').shared;
  const hooks = hooksOf(settings);
  const flagged = unboundedOutputHooks(hooks);
  const runs = runSessionStartHooks(root, '', { timeoutMs: 10000 });
  assert.equal(flagged.length, 1);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].outChars, String(FAKE.length).length + 1); // the raw command ran
  for (const value of [hooks, flagged, runs]) assert.ok(!JSON.stringify(value).includes('ZZZZZZ'));
});

test('readSettings: a parse error carries no snippet of the file', () => {
  const root = makeRepo({ '.claude/settings.json': `{ "token": "${FAKE}" ` });
  const { sharedError } = readSettings(root, '');
  assert.match(sharedError, /^invalid JSON/);
  assert.ok(!sharedError.includes('ZZZZZZ'));
});

// --- rule coverage ------------------------------------------------------------

test('settingsGotchas: a single * in a file rule does not cross /, ** does', () => {
  const kinds = (allow, deny) => settingsGotchas({ permissions: { allow, deny } }).map((g) => g.rule);
  assert.deepEqual(kinds(['Read(src/a/b.ts)'], ['Read(src/*)']), []);
  assert.deepEqual(kinds(['Read(src/b.ts)'], ['Read(src/*)']), ['Read(src/b.ts)']);
  assert.deepEqual(kinds(['Read(src/a/b.ts)'], ['Read(src/**)']), ['Read(src/a/b.ts)']);
  assert.deepEqual(kinds(['Read(src/a/b.ts)'], ['Read(**/*.ts)']), ['Read(src/a/b.ts)']);
  // Bash keeps its prefix meaning
  assert.deepEqual(kinds(['Bash(git push origin main)'], ['Bash(git push *)']), ['Bash(git push origin main)']);
});

test('mergePermissions: shared deny shadows a local allow', () => {
  const shared = { permissions: { deny: ['Bash(rm:*)'], allow: ['Read(docs/**)'] } };
  const local = { permissions: { allow: ['Bash(rm -rf build)'], ask: ['Read(docs/**)'] } };
  const merged = mergePermissions(shared, local);
  assert.deepEqual(merged.permissions.allow, ['Read(docs/**)', 'Bash(rm -rf build)']);
  assert.deepEqual(merged.sources.allow, ['shared', 'local']);
  const g = settingsGotchas(merged);
  assert.deepEqual(g.map((x) => [x.kind, x.rule]), [
    ['allow-shadowed-by-ask', 'Read(docs/**)'],
    ['allow-shadowed-by-deny', 'Bash(rm -rf build)'],
  ]);
  assert.match(g[1].detail, /allow \(local\).*deny \(shared\)/);
  assert.deepEqual(settingsGotchas(shared), []);
  assert.deepEqual(mergePermissions(null, null).permissions, { allow: [], ask: [], deny: [] });
});

// --- personal layer ---------------------------------------------------------

test('personalLayer: ~/.claude/CLAUDE.md and auto memory capped at 200 lines', () => {
  const root = materialize('settings');
  const home = tempDir('agent-setup-home-');
  put(home, {
    '.claude/CLAUDE.md': `${'x'.repeat(2999)}\n`,
    [`.claude/projects/${slugOf(root)}/memory/MEMORY.md`]: Array.from({ length: 300 }, (_, i) => `- memory line ${i + 1}`).join('\n') + '\n',
  });
  const files = personalLayer(root, { home });
  assert.equal(files.length, 2);
  const [claude, memory] = files;
  assert.equal(claude.path, '~/.claude/CLAUDE.md');
  assert.equal(claude.chars, 3000);
  assert.equal(memory.lines, 200);
  assert.ok(memory.diskChars > memory.chars);
  assert.match(memory.path, /^~\/\.claude\/projects\/.+\/memory\/MEMORY\.md$/);
  for (const f of files) {
    assert.equal(f.personal, true);
    assert.equal(f.reason, 'personal');
    assert.ok(f.tokens > 0);
  }
});

test('personalLayer: user rules without paths load, rules with paths and other projects do not', () => {
  const root = makeRepo({ 'a.txt': 'a' });
  const home = tempDir('agent-setup-home-');
  put(home, {
    '.claude/rules/always.md': '# Always\n\nBe brief.\n',
    '.claude/rules/nested/more.md': '# More\n',
    '.claude/rules/scoped.md': '---\npaths: ["**/*.ts"]\n---\n# TS only\n',
    '.claude/projects/-some-other-project/memory/MEMORY.md': '- not ours\n',
  });
  const files = personalLayer(root, { home });
  assert.deepEqual(files.map((f) => f.path), ['~/.claude/rules/always.md', '~/.claude/rules/nested/more.md']);
  assert.equal(files[0].chars, '# Always\n\nBe brief.\n'.length);
});

test('personalLayer: memory is also cut at 25 KB, found with or without the leading dash, empty home gives nothing', () => {
  const root = makeRepo({ 'a.txt': 'a' });
  const bytes = tempDir('agent-setup-home-');
  put(bytes, { [`.claude/projects/${slugOf(root).replace(/^-/, '')}/memory/MEMORY.md`]: `${'y'.repeat(499)}\n`.repeat(100) });
  const [memory] = personalLayer(root, { home: bytes });
  assert.ok(memory.lines < 100);
  assert.ok(memory.chars <= 25 * 1024);
  assert.equal(memory.diskChars, 50000);
  assert.deepEqual(personalLayer(root, { home: tempDir('agent-setup-home-') }), []);
});

test('personalLayer: strict slug (/, . and spaces become -) of a root that does not exist', { skip: process.platform === 'win32' }, () => {
  const root = '/work/My Proj.v2';
  const home = tempDir('agent-setup-home-');
  put(home, { '.claude/projects/-work-My-Proj-v2/memory/MEMORY.md': '- found\n' });
  assert.deepEqual(personalLayer(root, { home }).map((f) => f.lines), [1]);
});

// --- more token formats and key=value secrets -------------------------------

/** Fake tokens, built at run time so no file of this repository holds a real-looking one. */
const MORE = {
  gitlab: `glpat-${'Gl1'.repeat(7)}`,
  npm: `npm_${'N1'.repeat(18)}`,
  google: `AIza${'G0o'.repeat(11)}gl`,
  stripe: [`sk_live_${'S1'.repeat(12)}`, `rk_live_${'R1'.repeat(12)}`, `sk_test_${'T1'.repeat(12)}`],
  'slack-app': `xapp-1-${'A1'.repeat(10)}`,
  jwt: `eyJ${'h'.repeat(12)}.eyJ${'p'.repeat(12)}.${'s'.repeat(16)}`,
  bearer: `Bearer ${'b1C'.repeat(10)}`,
};

test('findSecrets and redactSecrets: GitLab, npm, Google, Stripe, Slack app, JWT and Bearer tokens', () => {
  for (const [kind, tokens] of Object.entries(MORE)) {
    for (const token of [].concat(tokens)) {
      const line = `curl -H "x: ${token}" https://example.test # note`;
      const found = findSecrets(line, 'x');
      assert.deepEqual(found.map((f) => f.kind), [kind], token);
      const secretPart = kind === 'bearer' ? token.slice(7) : token;
      assert.ok(!found[0].masked.includes(secretPart.slice(6)), `${kind}: ${found[0].masked}`);
      const redacted = redactSecrets(line);
      assert.ok(!redacted.includes(secretPart.slice(6)), `${kind}: ${redacted}`);
      assert.match(redacted, /^curl -H "x: .+…" https:\/\/example\.test # note$/, kind);
    }
  }
});

test('redactSecretsStrict: a cut fragment of the new token formats is masked', () => {
  for (const cut of [`glpat-${'x1'.repeat(5)}`, `npm_${'x1'.repeat(15)}`, `AIza${'x1'.repeat(5)}`, `sk_live_${'x1'.repeat(5)}`, `xapp-${'x1'.repeat(5)}`, `eyJ${'x1'.repeat(5)}`]) {
    assert.equal(redactSecretsStrict(`a ${cut} b`).includes(cut), false, cut);
  }
});

test('redactSecrets masks key=value secrets (the value only); findSecrets never reports them', () => {
  const cases = [
    ['DB_PASSWORD=hunter2hunter2', 'DB_PASSWORD=…'],
    ['export API_KEY="a1b2c3d4e5f6"', 'export API_KEY="…"'],
    ['"apiKey": "Zx9vQ2mL7pR4"', '"apiKey": "…"'],
    ['secret: s3cr3tValue!', 'secret: …'],
    ['token=abc123def456 next', 'token=… next'],
    ['pwd=Passw0rd99', 'pwd=…'],
    ['AWS_ACCESS_KEY=Ab12Cd34Ef56', 'AWS_ACCESS_KEY=…'],
    ['private_key: Zq81mN0pLx', 'private_key: …'],
    ['DB_PASS=Tr0ub4dor&3', 'DB_PASS=…'],
    ['credentials=Xy7Kp2Lm9Qr', 'credentials=…'],
    ['password=correcthorsebattery', 'password=…'],
    ['secret: 834201957362', 'secret: …'],
  ];
  for (const [text, masked] of cases) {
    assert.equal(redactSecrets(text), masked, text);
    assert.deepEqual(findSecrets(text, 'x'), [], `${text}: masking only, never a PB015 finding`);
  }
  // a known token in an assignment is still found, as its own kind
  assert.deepEqual(findSecrets(`GITHUB_TOKEN=ghp_${'G1'.repeat(15)}`, 'x').map((f) => f.kind), ['github']);
});

test('redactSecrets masks the password of URL userinfo and of curl -u', () => {
  assert.equal(redactSecrets('psql postgres://app:S3cretPw@db.local/app'), 'psql postgres://app:…@db.local/app');
  assert.equal(redactSecrets('curl -u admin:hunter2 https://x.test'), 'curl -u admin:… https://x.test');
  assert.equal(redactSecrets('curl --user "admin:hunter2" https://x.test'), 'curl --user "admin:…" https://x.test');
  for (const text of ['https://example.test/a:b@c', 'postgres://app:${DB_PASSWORD}@db/app', 'docker run -u 1000:1000 img', 'git push -u origin main']) {
    assert.equal(redactSecrets(text), text, text);
  }
});

test('no false positives on ordinary prose, placeholders, references and paths', () => {
  const prose = [
    'Keep the token budget under 3,500 tokens.',
    'The password reset flow sends one email.',
    'max_tokens: 4096 and max_tokens=8192',
    'token: estimated',
    'password: required',
    'API_KEY=${API_KEY}',
    'token: $GITHUB_TOKEN',
    'password=<your-password-1>',
    'api_key: process.env.API_KEY',
    'secret: docs/secrets-v2.md',
    'token: https://example.test/v1/auth',
    'A bearer of bad news.',
    'Authorization: Bearer ${TOKEN}',
    'The secret santa list is in secret-santa-2026.md',
    '- users.reset_token: sha256-hex, expires in 1h',
    '- sessions.token: uuid4-string',
    'Counting uses token: claude-opus-5-5 by default.',
    '`npm_config_registry` points at the mirror; export npm_package_version before release.',
    'the bypass=on flag',
  ];
  for (const text of prose) {
    assert.equal(redactSecretsStrict(text), text, text);
    assert.deepEqual(findSecrets(text, 'x'), [], text);
  }
});
