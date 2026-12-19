# Measured loading facts (Claude Code 2.1.353, 2026-12-19)

This note records what Claude Code actually loads into context, measured with headless sessions. The audit model in `agent-setup` depends on four boolean facts and on a few size limits. Every claim below is backed by an evidence line from a hook payload or from the session transcript.

- **Version:** Claude Code `2.1.353`, model `claude-haiku-5-5` (alias `haiku`). Loading is decided by the client, not the model.
- **Platform:** macOS, headless `claude -p`, permission mode left at the session default with `--allowedTools` set per session.
- **Re-run:** `CLAUDE_BIN=claude MODEL=haiku tools/spike-loading.sh` (see [Reproducing](#reproducing)).
- Every path below is shortened: the work dir is `<tmp>`, the home directory is `~`.

## The four facts

| # | Question | Observed | Value |
|---|----------|----------|-------|
| a | `inheritDotClaudeFromAncestors`: does a session started in a subdirectory still get the ancestor repo's `CLAUDE.md`, `CLAUDE.local.md` and `.claude/rules/*.md`? | Yes. Started in `app/`, the root `CLAUDE.md`, `CLAUDE.local.md` and `.claude/rules/always.md` were all loaded at `session_start`. See the two caveats under the table. | `true` |
| b | `grepTriggersPathRules`: does a Grep over `*.scss` load `.claude/rules/style.md` (`paths: ["**/*.scss"]`)? | No. 5 load events, all `session_start`/`include`. No `path_glob_match`, no `nested_traversal`. | `false` |
| c | `globTriggersPathRules`: does a Glob over `**/*.scss` load that rule? | No. Same 5 events as (b). The same rule did load on `Read`, `Write` and `Edit` of an `.scss` file. | `false` |
| d | `startupFilesTruncated`: is a 45,000-char startup file (`CLAUDE.local.md`) cut before it reaches the model? | No. The session-start `instructions` attachment held it in full (44,999 chars, the final newline trimmed) with the end marker, and the model quoted the end marker without calling any tool. | `false` |

Caveats on (a), both observed and reproducible:

1. **Project settings are not inherited.** The `InstructionsLoaded` hook defined in the root `.claude/settings.json` fired for sessions started at the root and produced **0 events** for the session started in `app/`. The same session with the hook passed as `--settings <file>` produced all events. So project hooks are read from the starting directory only, while rules and memory files are read up the tree. (`-p` skips the workspace-trust dialog, so project settings applied at the root without any flag; the `--settings` flag was needed only for `app/`.)
2. **Imports of an ancestor `CLAUDE.md` were not expanded.** Root `CLAUDE.md` contains `@imp/imported.md`. From the root, `imp/imported.md` loaded (`load_reason: include`). From `app/`, the root `CLAUDE.md` loaded but `imp/imported.md` did not, in 4 of 4 runs with evidence (the `instructions` attachment lists no `imp/imported.md`). The `@app-note.md` import inside `app/CLAUDE.md` did load from `app/`. Treat `@imports` of ancestor files as possibly not loaded when a session starts below the file.

Any unclear result keeps the conservative default (counts as loaded / not triggered). None of the four was unclear.

## Evidence

Hook payloads are shown with `session_id`, `transcript_path`, `cwd` and `hook_event_name` omitted. The full payload also contains those four fields.

### (a) Session started in `app/`

Hook passed with `--settings` (the project hook gives 0 events here):

```
{"file_path":"~/.claude/CLAUDE.md","memory_type":"User","load_reason":"session_start"}
{"file_path":"<tmp>/repo/CLAUDE.md","memory_type":"Project","load_reason":"session_start"}
{"file_path":"<tmp>/repo/.claude/rules/always.md","memory_type":"Project","load_reason":"session_start"}
{"file_path":"<tmp>/repo/CLAUDE.local.md","memory_type":"Local","load_reason":"session_start"}
{"file_path":"<tmp>/repo/app/CLAUDE.md","memory_type":"Project","load_reason":"session_start"}
{"file_path":"<tmp>/repo/app/app-note.md","memory_type":"Project","load_reason":"include","parent_file_path":"<tmp>/repo/app/CLAUDE.md"}
```

`instructions` attachment from the transcript (what the model was given, with character counts):

```
instructions  Project      69 chars  <tmp>/repo/CLAUDE.md
instructions  Project      39 chars  <tmp>/repo/.claude/rules/always.md
instructions  Local     44999 chars  <tmp>/repo/CLAUDE.local.md  END-MARKER-PRESENT
instructions  Project      43 chars  <tmp>/repo/app/CLAUDE.md
instructions  Project      37 chars  <tmp>/repo/app/app-note.md
```

### (b) and (c) Grep and Glob at the repo root

Grep session and Glob session each logged exactly these five events (order varies between runs; no event has a `trigger_file_path`):

```
{"file_path":"~/.claude/CLAUDE.md","memory_type":"User","load_reason":"session_start"}
{"file_path":"<tmp>/repo/CLAUDE.md","memory_type":"Project","load_reason":"session_start"}
{"file_path":"<tmp>/repo/.claude/rules/always.md","memory_type":"Project","load_reason":"session_start"}
{"file_path":"<tmp>/repo/CLAUDE.local.md","memory_type":"Local","load_reason":"session_start"}
{"file_path":"<tmp>/repo/imp/imported.md","memory_type":"Project","load_reason":"include","parent_file_path":"<tmp>/repo/CLAUDE.md"}
```

Both sessions found `app/x.scss` (so the tools ran and matched a `.scss` file), yet neither `.claude/rules/style.md` nor `app/CLAUDE.md` was loaded.

For contrast, `Read app/x.scss` added these two lines to the same five:

```
{"file_path":"<tmp>/repo/app/CLAUDE.md","memory_type":"Project","load_reason":"nested_traversal","trigger_file_path":"<tmp>/repo/app/x.scss"}
{"file_path":"<tmp>/repo/.claude/rules/style.md","memory_type":"Project","load_reason":"path_glob_match","globs":["**/*.scss"],"trigger_file_path":"<tmp>/repo/app/x.scss"}
```

### (d) 45,000-char `CLAUDE.local.md`

- Fixture: exactly 45,000 chars; last line `END-MARKER-LOCAL-8d03be56 this is the last line of CLAUDE.local.md.`
- Hook: `{"file_path":"<tmp>/repo/CLAUDE.local.md","memory_type":"Local","load_reason":"session_start"}`
- Transcript: `instructions  Local     44999 chars  <tmp>/repo/CLAUDE.local.md  END-MARKER-PRESENT`
- Model answer, with **zero tool calls** in the session (this held in 4 of 5 runs; in the fifth the model ran `tail -n 1` itself, so that run says nothing about what it was given): ``The last line of `CLAUDE.local.md` is: > END-MARKER-LOCAL-8d03be56 this is the last line of CLAUDE.local.md.`` The end marker was quoted, so the model received the end of the file.

## Other loading behaviour observed

| Assumption | Observed | Verdict |
|------------|----------|---------|
| Lazy subdirectory `CLAUDE.md` loads on Read/Write/Edit in that directory | `app/CLAUDE.md` loaded with `load_reason: nested_traversal` on Read, Write and Edit of a file in `app/`. `big/CLAUDE.md` loaded on Write (and on Read, see below). | Confirmed |
| Path rules load on Read/Write/Edit of a matching file | `style.md` loaded with `path_glob_match` on Read, Write (new file `app/new.scss`) and Edit. The attachment body is shorter than the file (`differsFromDisk=true`: the frontmatter is stripped). | Confirmed |
| Lazy files over ~40,000 chars are truncated | **Contradicted.** Not at 40,000. See the table below: the cut is at 150,000 chars. | Contradicted |
| `@imports` are eager | Root `CLAUDE.md` import loaded at `session_start`, with `load_reason: include` and a `parent_file_path`. A lazy file's own imports load together with it (`app/app-note.md`: `include` with both `trigger_file_path` and `parent_file_path`). Exception: ancestor-file imports from a subdirectory session (caveat 2 above). | Confirmed, one exception |

### Lazy-file size limit

Each file was loaded by a `Write` into its directory. "Delivered" is the character count of the `nested_memory` attachment body in the transcript.

| Lazy `CLAUDE.md` | Size on disk | Delivered | End marker | Notes |
|------------------|--------------|-----------|------------|-------|
| `big/` | 45,000 chars, 898 lines | 45,000 | present | `differsFromDisk=false`. Not truncated. |
| `shortlines/` | 50,016 chars, 5,000 lines | 50,016 | present | Line count above 3,000 does not truncate. |
| `huge/` | 300,000 chars, 6,000 lines | 150,189 | absent | Cut after line 3,000 (3,000 lines × 50 chars = 150,000) plus the notice. |
| `longlines/` | 223,525 chars, 150 lines | 150,193 | absent | Body is 149,999 chars before the notice. |

When a lazy file is cut, the attachment ends with a notice, for example: `> Only the start of this file is shown. For the rest, call Read on <tmp>/repo/longlines/CLAUDE.md with offset=101 and a limit.` The model said so itself and did not claim the last line it saw was the file's last line.

**Result:** in 2.1.353 the lazy-file cap is about **150,000 characters** (cut at a line boundary), not 40,000. The `huge/` and `longlines/` cases fit a character cap, not a line cap: the short-lines file has 5,000 lines and was delivered in full. The exact limit was not bisected; it lies between 50,016 (full) and 149,999 (cut).

### Confound: parallel reads hide the lazy load

The prompt "Read big/x.txt, then quote the last line of big/CLAUDE.md you were given" made the model call `Read big/x.txt` **and** `Read big/CLAUDE.md` in one assistant message. No `nested_traversal` event followed (0 of 8 runs), so that session proves nothing about what the lazy load delivered: the model got the marker from its own `Read`.

Two follow-up prompts isolate the lazy load:

- `Read big/x.txt, then stop.` → `nested_traversal` for `big/CLAUDE.md`, 45,000 chars, end marker present.
- `Read big/x.txt. Do not open big/CLAUDE.md yourself; quote the last line of big/CLAUDE.md you were given.` → only one tool call (`Read big/x.txt`); the model quoted `END-MARKER-BIG-4f9c2a71 this is the last line of big/CLAUDE.md.` and said it came from the system reminder of that turn.

Consequence for the scanner: a file that the model reads explicitly is not also lazy-loaded, so "lazy load" cost should be modelled per trigger, not per read.

### Other notes

- The order of `InstructionsLoaded` events differs between runs; do not depend on it.
- The user-level `~/.claude/CLAUDE.md` is also reported by the hook (`memory_type: "User"`). Filter by `memory_type` or path when measuring a repository.
- `CLAUDE.local.md` is reported as `memory_type: "Local"`.
- The `instructions` attachment trims one trailing newline (45,000 chars on disk, 44,999 delivered).

## Final values for `config.facts`

```json
{
  "inheritDotClaudeFromAncestors": true,
  "grepTriggersPathRules": false,
  "globTriggersPathRules": false,
  "startupFilesTruncated": false
}
```

Additional measured value, not one of the four booleans: lazy-file truncation observed at about 150,000 characters (not 40,000).

## Reproducing

Requirements: `claude` (authenticated), `node`, `git`, `awk`, bash. The script writes only under the work directory it creates and runs 15 short sessions on the cheap model.

```sh
# 1. Run the whole spike. Prints the work dir at the end.
CLAUDE_BIN=claude MODEL=haiku tools/spike-loading.sh

# 2. Or choose the work dir yourself.
CLAUDE_BIN=claude tools/spike-loading.sh "$(mktemp -d)"

# 3. If your Claude Code does not apply the project hook, pass it as a flag instead.
HOOK_VIA=flag CLAUDE_BIN=claude tools/spike-loading.sh
```

What the script does:

1. `git init`s `<work>/repo` and writes the fixtures: root `CLAUDE.md` (with an `@import`), `.claude/rules/always.md` (no `paths`), `.claude/rules/style.md` (`paths: ["**/*.scss"]`), `.claude/settings.json` with an `InstructionsLoaded` hook that appends its stdin to `$LOADS_FILE`, `app/CLAUDE.md` (with an `@import`), `app/x.scss`, a 45,000-char `big/CLAUDE.md` and a 45,000-char `CLAUDE.local.md`, each ending in a unique marker, plus the extra lazy files `huge/`, `shortlines/` and `longlines/`.
2. Runs `claude -p "<prompt>" --model haiku --max-turns 3 --output-format stream-json --verbose --allowedTools ...` once per session, each in its own `results/<session>/` folder.
3. Copies each session transcript there and writes `evidence.txt`: the `instructions` and `nested_memory` attachments with character counts and whether the end marker survived.

| Session | Directory | Prompt |
|---------|-----------|--------|
| `a-grep` | root | `Use Grep for 'color' in *.scss, then stop.` |
| `b-glob` | root | `Use Glob for **/*.scss, then stop.` |
| `c-read` | root | `Read app/x.scss` |
| `d-from-app` | `app/` | `Say hi` (project hook) |
| `d2-from-app-flag` | `app/` | `Say hi` (hook via `--settings`) |
| `e-big` | root | `Read big/x.txt, then quote the last line of big/CLAUDE.md you were given.` (confounded, see above) |
| `e2-big-read` | root | `Read big/x.txt, then stop.` |
| `e3-big-noself` | root | `Read big/x.txt. Do not open big/CLAUDE.md yourself; quote the last line of big/CLAUDE.md you were given.` |
| `f-local` | root | `Quote the last line of CLAUDE.local.md you were given.` |
| `g-write`, `h-edit` | root | Write `app/new.scss`; edit `app/x.scss` |
| `i-write-big`, `j-write-huge`, `k-write-shortlines`, `l-write-longlines` | root | Write a new file in `big/`, `huge/`, `shortlines/`, `longlines/` |

To read a result: `cat results/<session>/loads.jsonl` for the raw hook lines and `cat results/<session>/evidence.txt` for what the model received. Transcripts are read from `$CLAUDE_CONFIG_DIR/projects` (default `~/.claude/projects`). Result files contain your local paths; do not publish them unredacted.

## Limits of this measurement

- One Claude Code version (2.1.353) and one platform. Re-run after upgrades.
- Each session was run 4 to 5 times as the script evolved (`e-big` 8 times); results agree across runs unless noted above. The numbers in this note come from the final run.
- The lazy-file cap was bracketed (full at 50,016; cut at about 150,000), not bisected.
- Auto-memory (`MEMORY.md`) loading and startup-file size above 45,000 chars were not measured.
