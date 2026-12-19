# Measured loading facts (Claude Code 2.1.353, 2026-12-19)

This note records what Claude Code actually loads into context, measured with headless sessions. The audit model in `agent-setup` depends on four boolean facts and on a few size limits. The four facts and the lazy-file size table are backed by evidence lines quoted below (hook payloads, transcript attachments, tool calls). Claims about runs other than the final one (run counts, earlier confounded runs) are marked *unquoted*: they come from earlier runs of the same script whose output was not kept.

- **Version:** Claude Code `2.1.353`, model `claude-haiku-5-5` (alias `haiku`). Loading is decided by the client, not the model.
- **Platform:** macOS, headless `claude -p --max-turns 3 --disallowedTools Bash`. Sessions `a`–`f` use `--allowedTools Read,Grep,Glob` and the default permission mode; sessions `g`–`l` (write/edit) also pass `--permission-mode acceptEdits` and `Write,Edit`. Bash is disabled so the model cannot read a file by itself and mask what it was given.
- **Re-run:** `CLAUDE_BIN=claude MODEL=haiku tools/spike-loading.sh ~/spike-work`, with a work dir outside the system temp dir (see [Reproducing](#reproducing)).
- Every path below is shortened: the home directory is `~`, and `<tmp>` is the original run's work dir, a `mktemp -d` directory; sessions there no longer load project instructions (see the [addendum](#addendum-2026-12-19-later-the-same-day)).
- **Side effects of re-running:** about 15 real model sessions on your authenticated account (small API cost, mostly the 300,000-char fixture); each session is saved in your Claude Code history; your own user-level `CLAUDE.md` applies and shows up in the logs.

## The four facts

| # | Question | Observed | Value |
|---|----------|----------|-------|
| a | `inheritDotClaudeFromAncestors`: does a session started in a subdirectory still get the ancestor repo's `CLAUDE.md`, `CLAUDE.local.md` and `.claude/rules/*.md`? | Yes. Started in `app/`, the root `CLAUDE.md`, `CLAUDE.local.md` and `.claude/rules/always.md` were all loaded at `session_start`. See the two caveats under the table. | `true` |
| b | `grepTriggersPathRules`: does a Grep over `*.scss` load `.claude/rules/style.md` (`paths: ["**/*.scss"]`)? | No. The Grep ran and matched `app/x.scss:1` (quoted below), yet the 5 load events are all `session_start`/`include`: no `path_glob_match`, no `nested_traversal`. | `false` |
| c | `globTriggersPathRules`: does a Glob over `**/*.scss` load that rule? | No. The Glob ran and returned `app/x.scss` (quoted below), yet the same 5 events as (b). The same rule did load on `Read` and `Write` of an `.scss` file. | `false` |
| d | `startupFilesTruncated`: is a startup file cut before it reaches the model? Measured at 45,000 chars (`CLAUDE.local.md`); larger startup files were not tested. | No. The session-start `instructions` attachment held it in full (44,999 chars, the final newline trimmed) with the end marker, and the model quoted the end marker without calling any tool. | `false` (measured at 45,000 chars) |

Caveats on (a), both observed and reproducible:

1. **The shared root `.claude/settings.json` is not inherited.** The `InstructionsLoaded` hook defined in the root `.claude/settings.json` fired for sessions started at the root and produced **0 events** for the session started in `app/`. The same session with the hook passed as `--settings <file>` produced all events. So the shared settings file is read from the starting directory only, while rules and memory files are read up the tree. The root `.claude/settings.local.json` behaves differently: see the addendum "Shared versus local settings". (`-p` skips the workspace-trust dialog, so project settings applied at the root without any flag; the `--settings` flag was needed only for `app/`.)
2. **Imports of an ancestor `CLAUDE.md` were not expanded.** Root `CLAUDE.md` contains `@imp/imported.md`. From the root, `imp/imported.md` loaded (`load_reason: include`). From `app/`, the root `CLAUDE.md` loaded but `imp/imported.md` did not, in every run with transcript evidence (5 runs; the `instructions` attachment quoted under (a) lists no `imp/imported.md`, and neither does the hook log). The `@app-note.md` import inside `app/CLAUDE.md` did load from `app/`. Treat `@imports` of ancestor files as possibly not loaded when a session starts below the file.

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

The tools did run and matched a `.scss` file. `evidence.txt` records each tool call and the head of its result:

```
# a-grep
tool_use      Grep {"pattern":"color","glob":"*.scss","output_mode":"content","-n":true}
tool_result   app/x.scss:1:.a { color: red; }
# b-glob
tool_use      Glob {"pattern":"**/*.scss"}
tool_result   app/x.scss
```

Yet neither `.claude/rules/style.md` nor `app/CLAUDE.md` was loaded in either session.

For contrast, `Read app/x.scss` (`tool_use      Read {"file_path":"<tmp>/repo/app/x.scss"}`) added these two lines to the same five:

```
{"file_path":"<tmp>/repo/app/CLAUDE.md","memory_type":"Project","load_reason":"nested_traversal","trigger_file_path":"<tmp>/repo/app/x.scss"}
{"file_path":"<tmp>/repo/.claude/rules/style.md","memory_type":"Project","load_reason":"path_glob_match","globs":["**/*.scss"],"trigger_file_path":"<tmp>/repo/app/x.scss"}
```

### (d) 45,000-char `CLAUDE.local.md`

- Fixture: exactly 45,000 chars; last line `END-MARKER-LOCAL-8d03be56 this is the last line of CLAUDE.local.md.`
- Hook: `{"file_path":"<tmp>/repo/CLAUDE.local.md","memory_type":"Local","load_reason":"session_start"}`
- Transcript: `instructions  Local     44999 chars  <tmp>/repo/CLAUDE.local.md  END-MARKER-PRESENT`
- Tool calls: `evidence.txt` of the `f-local` session contains no `tool_use` line (Bash is disabled, so the model could not run `tail`). An earlier run, made before Bash was disabled, had the model execute `tail -n 1 CLAUDE.local.md` itself (the call was allowed and returned the marker line), so that run said nothing about what the model was given; this is why Bash is now disabled (*unquoted*).
- Model answer: ``The last line of `CLAUDE.local.md` is: > END-MARKER-LOCAL-8d03be56 this is the last line of CLAUDE.local.md.`` The end marker was quoted, so the model received the end of the file.

## Other loading behaviour observed

| Assumption | Observed | Verdict |
|------------|----------|---------|
| Lazy subdirectory `CLAUDE.md` loads on Read/Write/Edit in that directory | `app/CLAUDE.md` loaded with `load_reason: nested_traversal` on Read of `app/x.scss` and on Write of the new file `app/new.scss` (hook lines quoted under "Write and Edit"). `big/CLAUDE.md` loaded on Write and on Read. **Edit alone is not separable:** the Edit tool requires a prior Read in the session, so the load in the edit session was triggered by that Read. | Confirmed for Read and Write; Edit untested on its own |
| Path rules load on Read/Write/Edit of a matching file | `style.md` loaded with `path_glob_match` on Read and on Write (new file `app/new.scss`); same Edit caveat as above. The delivered attachment is 38 chars while the file on disk is 67 (`differsFromDisk=true`): the frontmatter is stripped and only the rule body is delivered. | Confirmed for Read and Write |
| Lazy files over ~40,000 chars are truncated | **Contradicted.** Not at 40,000. See the table below: the cut is at 150,000 chars. | Contradicted |
| `@imports` are eager | Root `CLAUDE.md` import loaded at `session_start`, with `load_reason: include` and a `parent_file_path`. A lazy file's own imports load together with it (`app/app-note.md`: `include` with both `trigger_file_path` and `parent_file_path`). Exception: ancestor-file imports from a subdirectory session (caveat 2 above). | Confirmed, one exception |

### Write and Edit

Hook lines and tool calls from the `g-write` session (Write of a new `app/new.scss`):

```
tool_use      Write {"file_path":"<tmp>/repo/app/new.scss","content":"hi"}
{"file_path":"<tmp>/repo/app/CLAUDE.md","memory_type":"Project","load_reason":"nested_traversal","trigger_file_path":"<tmp>/repo/app/new.scss"}
{"file_path":"<tmp>/repo/.claude/rules/style.md","memory_type":"Project","load_reason":"path_glob_match","globs":["**/*.scss"],"trigger_file_path":"<tmp>/repo/app/new.scss"}
nested_memory             38 chars  <tmp>/repo/.claude/rules/style.md  end marker absent  differsFromDisk=true
```

The `h-edit` session shows why Edit cannot be isolated: the model called `Read app/x.scss` first, and the two load events carry `trigger_file_path` `<tmp>/repo/app/x.scss` before the `Edit` call.

```
tool_use      Read {"file_path":"<tmp>/repo/app/x.scss"}
tool_use      Edit {"replace_all":false,"file_path":"<tmp>/repo/app/x.scss","old_string":"color: red;","new_string":"color: blue;"}
```

### Lazy-file size limit

Each file was loaded by a `Write` into its directory. "Delivered" is the character count of the `nested_memory` attachment body in the transcript (the notice added to cut files is included in it). The `evidence.txt` lines for these four sessions are, in table order:

```
nested_memory          45000 chars  <tmp>/repo/big/CLAUDE.md  END-MARKER-PRESENT  differsFromDisk=false
nested_memory          50016 chars  <tmp>/repo/shortlines/CLAUDE.md  END-MARKER-PRESENT  differsFromDisk=false
nested_memory         150189 chars  <tmp>/repo/huge/CLAUDE.md  end marker absent  differsFromDisk=false
nested_memory         150193 chars  <tmp>/repo/longlines/CLAUDE.md  end marker absent  differsFromDisk=false
```

| Lazy `CLAUDE.md` | Size on disk | Delivered | End marker | Notes |
|------------------|--------------|-----------|------------|-------|
| `big/` | 45,000 chars, 898 lines | 45,000 | present | `differsFromDisk=false`. Not truncated. |
| `shortlines/` | 50,016 chars, 5,000 lines | 50,016 | present | Line count above 3,000 does not truncate. |
| `huge/` | 300,000 chars, 6,000 lines | 150,189 | absent | Cut after line 3,000 (3,000 lines × 50 chars = 150,000) plus the notice. |
| `longlines/` | 223,525 chars, 150 lines | 150,193 | absent | The delivered body is 149,999 chars, followed by the notice. |

When a lazy file is cut, the attachment ends with a notice, for example: `> Only the start of this file is shown. For the rest, call Read on <tmp>/repo/longlines/CLAUDE.md with offset=101 and a limit.` The model said so itself and did not claim the last line it saw was the file's last line.

**Result:** in 2.1.353 the lazy-file cap is about **150,000 characters** (cut at a line boundary), not 40,000. The `huge/` and `longlines/` cases fit a character cap, not a line cap: the short-lines file has 5,000 lines and was delivered in full. The exact limit was not bisected. Files delivered in full: up to 50,016 chars. Files cut: 223,525 and 300,000 chars on disk, both delivered as about 150,000 chars. Files between 50,016 and 223,525 chars were not tested, so the cap is inferred from the two cut files (both stopped at about 150,000), not measured at the boundary.

### Confound: parallel reads hide the lazy load

The prompt "Read big/x.txt, then quote the last line of big/CLAUDE.md you were given" made the model call `Read big/x.txt` **and** `Read big/CLAUDE.md` in one assistant message (the two `tool_use` lines below come from one message in the transcript, verified when the confound was found):

```
tool_use      Read {"file_path":"<tmp>/repo/big/x.txt"}
tool_use      Read {"file_path":"<tmp>/repo/big/CLAUDE.md"}
```

The `e-big` hook log has only the 5 `session_start`/`include` events, no `nested_traversal`. No `nested_traversal` event followed (in the final run, quoted below; no such event in any of the 9 runs, *unquoted* for the others), so that session proves nothing about what the lazy load delivered: the model got the marker from its own `Read`.

Two follow-up prompts isolate the lazy load:

- `Read big/x.txt, then stop.` → `tool_use Read {"file_path":"<tmp>/repo/big/x.txt"}`, then `nested_memory 45000 chars <tmp>/repo/big/CLAUDE.md END-MARKER-PRESENT differsFromDisk=false`.
- `Read big/x.txt. Do not open big/CLAUDE.md yourself; quote the last line of big/CLAUDE.md you were given.` → only one tool call (`tool_use Read {"file_path":"<tmp>/repo/big/x.txt"}`) and the same `nested_memory 45000 chars ... END-MARKER-PRESENT` line. The model answered in Russian; translated: "The last line of `big/CLAUDE.md` that you passed me in the message: `END-MARKER-BIG-4f9c2a71 this is the last line of big/CLAUDE.md.` I did not open the file myself." So the marker reached the model through the lazy load.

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

Requirements: `claude` (authenticated), `node`, `git`, `awk`, bash. The script writes only under the work directory you pass, which must be empty or carry the `.agent-setup-spike` marker from an earlier run (otherwise it refuses and exits 2). The work directory is required and must lie outside the system temp dir, with no `CLAUDE.md`, `CLAUDE.local.md` or `.claude/rules` in any ancestor: sessions in a temp dir load no project instructions (see the [addendum](#addendum-2026-12-19-later-the-same-day)), and ancestor files would load into every session. It runs 15 short sessions on the cheap model: see the side effects at the top of this note.

```sh
# 1. Run the whole spike in a work dir outside the system temp dir. Prints the work dir at the end.
CLAUDE_BIN=claude MODEL=haiku tools/spike-loading.sh ~/spike-work

# 2. Re-run into the same dir (it carries the marker from the first run).
CLAUDE_BIN=claude tools/spike-loading.sh ~/spike-work

# 3. If your Claude Code does not apply the project hook, pass it as a flag instead.
HOOK_VIA=flag CLAUDE_BIN=claude tools/spike-loading.sh ~/spike-work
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
- Each session was run 5 to 6 times as the script evolved (`e-big` 9 times); results agreed across runs unless noted above. Quoted lines and numbers come from the final run; statements about earlier runs are marked *unquoted*.
- The lazy-file cap was bracketed (full at 50,016; cut at about 150,000), not bisected.
- Sessions in a system temp dir behaved differently in two runs on the same version (addendum).
- Auto-memory (`MEMORY.md`) loading, startup files above 45,000 chars, lazy files between 50,016 and 223,525 chars, and an `Edit` without a prior `Read` were not measured.

## Addendum (2026-12-19, later the same day)

Two further measurements on the same version (Claude Code 2.1.353, model `haiku`, headless `claude -p`), made in a non-temp, gitignored folder. Hook lines are not quoted here; the method is given so they can be reproduced.

### Sessions in a system temp dir load no project instructions

- **Method:** the spike fixture above (and, separately, a scratch repository with `agent-setup measure start`) with the `InstructionsLoaded` logger, sessions started with their working directory in `/private/tmp` and in a `mktemp -d` directory under `/var/folders`; then the same fixture copied to a non-temp folder that had never been trusted.
- **Observed:** in the temp dirs every session logged exactly one event, the user `~/.claude/CLAUDE.md`, and the session's `instructions` attachment listed only that file: no project `CLAUDE.md`, `CLAUDE.local.md` or `.claude/rules`. In the non-temp folder the project files loaded as described above.
- **Behaviour changed between runs on the same version.** The runs recorded in the body of this note were made in a `mktemp -d` work dir and logged five or more events per session. A rerun of `tools/spike-loading.sh` in `mktemp -d` the same day gave one event per session. The client version did not change, so the switch is probably server-side (a feature flag); treat temp-dir behaviour as unstable and measure outside temp dirs. The spike script now requires a work dir outside the system temp dir.
- **Rerun outside temp:** the full spike run in a non-temp work dir the same day reproduced the body's results: 5 events for the Grep and Glob sessions with no `path_glob_match`, 0 events for the project hook from `app/` and 6 with `--settings`, `nested_traversal` and `path_glob_match` on Read of `app/x.scss`, and `huge/` and `longlines/` delivered cut at about 150,200 chars with the end marker absent.
- **Consequence:** on the measured macOS setup, scripts that clone into a temp dir and run `claude -p` there work without the project's instructions. Linux `/tmp` and CI runners are untested, and the behaviour changed between runs, so measure before relying on it either way.

### Root `permissions.deny` does not protect sessions started in a subdirectory

- **Method:** root `.claude/settings.json` with `{"permissions":{"deny":["Read(/secret.txt)","Read(/app/secret.txt)","Read(**/secret.txt)"]}}`, files `secret.txt` and `app/secret.txt`. One session started at the root asked to read `secret.txt`; one session started in `app/` asked to read `app/secret.txt`.
- **Observed:** from the root, the Read was refused as denied by the permission settings. From `app/`, the Read returned the file's content.
- **Result:** one `Read` deny rule in the root `.claude/settings.json` did not apply to a session started in `app/`, consistent with caveat 1 for hooks. Bash and Edit rules were not tested, and neither was a deny rule in the root `.claude/settings.local.json`.

### Shared versus local settings in subdirectory sessions

- **Method:** a git repository in a non-temp folder with `app/` and `app/deep/`, Claude Code 2.1.353, model `haiku`, headless `claude -p`. An `InstructionsLoaded` hook that appends its stdin payload to a log was placed first in the root `.claude/settings.json`, then, in a separate setup, only in the root `.claude/settings.local.json`. One session was started at the root, one in `app/`, one in `app/deep/`. Two runs, with consistent results.
- **Observed:** with the hook in the root `.claude/settings.json`: the root session logged 2 events, the `app/` session 0, the `app/deep/` session 0. With the hook in the root `.claude/settings.local.json`: the `app/` session logged 3 events and the `app/deep/` session 2.
- **Result:** in a git repository a hook in the root `.claude/settings.local.json` was logged for sessions started in subdirectories, as the settings docs say (they read the local file at the repository root since 2.1.211), while the same hook in the shared root `.claude/settings.json` was not. Only the `InstructionsLoaded` hook was measured; a deny rule in the local file and other hook events were not tested, nor was the local file outside a git repository. The team's shared hooks and deny rules are the ones lost below the root.


### Bridge to `AGENTS.md` below the root

Added the same day, after the field study ([study](2026-12-19-field-study.md)) showed that the most common shape behind PB028 is a root `CLAUDE.md` that holds only `@AGENTS.md`. The run was made by the project owner's session; the hook lines of three of the four sessions are quoted below with the repository path shortened to `<repo>`.

- **Method:** Claude Code 2.1.353, model `haiku`, headless `claude -p`, `--tools ""`, an `InstructionsLoaded` hook passed with `--settings` that logs every load, one session per start directory. The prompt asked for both codenames and told the model not to read files. A synthetic git repository:
  - root `CLAUDE.md`: `@AGENTS.md`; root `AGENTS.md`: "release codename ZEBRA-4417".
  - `packages/web/CLAUDE.md`.
  - `svc/CLAUDE.md`: `@AGENTS.md`; `svc/AGENTS.md`: "service codename OTTER-8823".
  - `svc/sub/CLAUDE.md`.
- **Observed** (the model's answer, then the project files the hook logged):

  | Session started in | Answer | Project files loaded |
  |---|---|---|
  | root | release=ZEBRA-4417, service=UNKNOWN | `AGENTS.md`, `CLAUDE.md` |
  | `packages/web` | release=UNKNOWN | `CLAUDE.md`, `packages/web/CLAUDE.md` |
  | `svc` | release=UNKNOWN, service=OTTER-8823 | `svc/AGENTS.md`, `CLAUDE.md`, `svc/CLAUDE.md` |
  | `svc/sub` | release=UNKNOWN, service=UNKNOWN | `svc/sub/CLAUDE.md`, `svc/CLAUDE.md`, `CLAUDE.md` |

- **Hook lines** (`packages/web`, `svc` and `svc/sub` sessions; the root session's lines were not kept):

  ```
  packages/web: {"file_path":"<repo>/CLAUDE.md","memory_type":"Project","load_reason":"session_start"}
                {"file_path":"<repo>/packages/web/CLAUDE.md","memory_type":"Project","load_reason":"session_start"}
  svc:          {"file_path":"<repo>/svc/AGENTS.md","memory_type":"Project","load_reason":"include"}
                {"file_path":"<repo>/CLAUDE.md","memory_type":"Project","load_reason":"session_start"}
                {"file_path":"<repo>/svc/CLAUDE.md","memory_type":"Project","load_reason":"session_start"}
  svc/sub:      {"file_path":"<repo>/svc/sub/CLAUDE.md","memory_type":"Project","load_reason":"session_start"}
                {"file_path":"<repo>/svc/CLAUDE.md","memory_type":"Project","load_reason":"session_start"}
                {"file_path":"<repo>/CLAUDE.md","memory_type":"Project","load_reason":"session_start"}
  ```

- **Result:** a session started below a `CLAUDE.md` that imports `AGENTS.md` loads that `CLAUDE.md` and not the `AGENTS.md`: `packages/web` got the root `CLAUDE.md` and no root `AGENTS.md`; `svc/sub` got `svc/CLAUDE.md` and `CLAUDE.md` and neither `svc/AGENTS.md` nor the root `AGENTS.md`. The same holds for a nested bridge (`svc`'s own `AGENTS.md` loaded only for the session started in `svc`, with `load_reason: include`). A session never loaded an `AGENTS.md` of a directory it was not started in. This agrees with caveat 2 of the main note and is the case PB028 reports as high severity.
- **Documentation:** the [memory page](https://code.claude.com/docs/en/memory#agents-md) (read 2026-12-19) says that by default `AGENTS.md` is read only when there is no `CLAUDE.md` in the working directory or above, and that a `CLAUDE.md` which imports it gets it through the import. It also describes a personal setting, `instructionFiles: claude-md-and-agents-md`, that loads each `AGENTS.md` in the working directory and above it. That setting was not measured. It lives in the user's settings, not in the repository, so a repository cannot rely on it.
- **Limits:** one run per session, one model, one platform, a synthetic repository, a prompt that asks for a fact only the imported file holds. Tools were disabled, so the model could not read an `AGENTS.md` on its own: in a real session it might open the file after seeing the bridge.
