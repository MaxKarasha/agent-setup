#!/usr/bin/env bash
# spike-loading.sh — measure how Claude Code loads instruction files into context.
#
# Builds a throwaway git repo under the work dir you name, then runs headless
# `claude -p` sessions against it. An `InstructionsLoaded` hook appends every hook
# payload (one JSON object per line) to the session's own loads.jsonl, so the load
# order, `memory_type` and `load_reason` are recorded as raw evidence.
#
# Usage:   tools/spike-loading.sh <work-dir>
#          <work-dir> is required and must lie outside the system temp dir: Claude Code 2.1.353 loads no
#          project CLAUDE.md, CLAUDE.local.md or rules for sessions whose cwd is in a system temp dir
#          (/tmp, /private/tmp, /var/folders, $TMPDIR; measured 2026-12-19, see the addendum of
#          docs/research/2026-12-19-loading-facts.md). It must also have no CLAUDE.md, CLAUDE.local.md or
#          .claude/rules in any ancestor directory, because those would load into every session.
# Env:     CLAUDE_BIN  claude executable        (default: claude)
#          MODEL       model for the sessions   (default: haiku)
#          MAX_TURNS   --max-turns per session  (default: 3)
#          HOOK_VIA    "project" = hook in .claude/settings.json (default)
#                      "flag"    = same hook passed with --settings <file>
# Output:  <work-dir>/results/<session>/{loads.jsonl,stream.jsonl,answer.txt,evidence.txt,transcript.jsonl}
#          <work-dir>/repo is the fixture repo. Nothing is written to the current dir.
#
# Side effects to know about before running:
#   - ~15 real model sessions: they use your authenticated account and cost API usage
#     (small, on the cheap model, but not zero; the 300,000-char fixture is ~85k tokens).
#   - Each session is saved in your Claude Code history (<config>/projects/<mangled-cwd>/);
#     evidence.txt is built from those transcripts.
#   - Your user-level CLAUDE.md applies to the sessions and shows up in loads.jsonl.
#   - Result files contain your local paths: redact them before sharing.
#   - <work-dir> is only reused if it is empty or was created by this script (it holds a
#     .agent-setup-spike marker); otherwise the script refuses.
set -euo pipefail

CLAUDE_BIN="${CLAUDE_BIN:-claude}"
MODEL="${MODEL:-haiku}"
MAX_TURNS="${MAX_TURNS:-3}"
HOOK_VIA="${HOOK_VIA:-project}"

if [ $# -lt 1 ] || [ -z "$1" ]; then
  echo "usage: tools/spike-loading.sh <work-dir>  (outside the system temp dir; see the header)" >&2
  exit 2
fi
WORK="$1"
mkdir -p "$WORK"
WORK="$(cd "$WORK" && pwd -P)"
# Sessions in a system temp dir load no project instructions (measured): refuse those locations.
for t in /tmp /private/tmp /var/folders /private/var/folders "${TMPDIR:-}"; do
  [ -n "$t" ] && [ -d "$t" ] || continue
  tp="$(cd "$t" && pwd -P)"
  case "$WORK/" in
    "$tp"/*) echo "spike-loading: $WORK is inside the system temp dir $tp; pick a work dir elsewhere." >&2; exit 2 ;;
  esac
done
# Ancestor instruction files would load into every session and confound the results.
d="$(dirname "$WORK")"
while :; do
  for f in CLAUDE.md CLAUDE.local.md .claude/rules; do
    if [ -e "$d/$f" ] && [ "$d/$f" != "$HOME/.claude/rules" ]; then
      echo "spike-loading: $d/$f would load into every session; pick a work dir with no instruction files above it." >&2
      exit 2
    fi
  done
  [ "$d" = / ] && break
  d="$(dirname "$d")"
done
MARKER="$WORK/.agent-setup-spike"
# Only touch a directory that is empty or that an earlier run of this script created.
if [ ! -e "$MARKER" ] && [ -n "$(ls -A "$WORK")" ]; then
  echo "spike-loading: refusing to use non-empty $WORK (no .agent-setup-spike marker)." >&2
  echo "Pass an empty directory, or one an earlier run created." >&2
  exit 2
fi
: > "$MARKER"
REPO="$WORK/repo"
RESULTS="$WORK/results"
rm -rf "$REPO" "$RESULTS"   # safe: $WORK is empty or carries our marker
mkdir -p "$REPO" "$RESULTS"

# Writes a file of exactly $2 characters whose last line is the marker sentence $3.
make_big() {
  awk -v total="$2" -v marker="$3" 'BEGIN {
    m = marker "\n"; room = total - length(m)
    n = 0; while (1) { line = sprintf("Filler line %05d: padding for the loading spike.\n", n + 1)
      if (room - length(line) < 0) break; printf "%s", line; room -= length(line); n++ }
    if (room > 0) { s = ""; for (i = 1; i < room; i++) s = s "."; printf "%s\n", s }
    printf "%s", m
  }' > "$1"
  [ "$(wc -m < "$1" | tr -d ' ')" = "$2" ] || { echo "make_big: $1 is not $2 chars" >&2; exit 1; }
}

# Writes a file of $2 lines of $3 characters each (newline included), the last line a marker.
make_lines() {
  awk -v n="$2" -v w="$3" -v marker="$4" 'BEGIN {
    for (i = 1; i < n; i++) { s = sprintf("L%06d", i); while (length(s) < w - 1) s = s "x"; print s }
    print marker }' > "$1"
}

build_repo() {
  cd "$REPO"
  git init -q .
  mkdir -p .claude/rules app big huge shortlines longlines imp
  cat > CLAUDE.md <<'MD'
# Root instructions
Root marker: ROOT-CLAUDE-LOADED.
@imp/imported.md
MD
  printf 'Import marker: IMPORTED-FILE-LOADED.\n' > imp/imported.md
  printf 'Always rule marker: ALWAYS-RULE-LOADED.\n' > .claude/rules/always.md
  cat > .claude/rules/style.md <<'MD'
---
paths: ["**/*.scss"]
---
Style rule marker: STYLE-RULE-LOADED.
MD
  printf 'App marker: APP-CLAUDE-LOADED.\n@app-note.md\n' > app/CLAUDE.md
  printf 'App import marker: APP-IMPORT-LOADED.\n' > app/app-note.md
  printf '.a { color: red; }\n' > app/x.scss
  printf 'plain text\n' > big/x.txt
  make_big big/CLAUDE.md 45000 'END-MARKER-BIG-4f9c2a71 this is the last line of big/CLAUDE.md.'
  printf 'plain text\n' > huge/x.txt
  make_big huge/CLAUDE.md 300000 'END-MARKER-HUGE-1b77d0e3 this is the last line of huge/CLAUDE.md.'
  printf 'plain text\n' > shortlines/x.txt; printf 'plain text\n' > longlines/x.txt
  make_lines shortlines/CLAUDE.md 5000 10 'END-MARKER-SHORT-5a5a5a5a'   # 5,000 lines, ~50,000 chars
  make_lines longlines/CLAUDE.md 150 1500 'END-MARKER-LONG-7c7c7c7c'    # 150 lines, ~225,000 chars
  make_big CLAUDE.local.md 45000 'END-MARKER-LOCAL-8d03be56 this is the last line of CLAUDE.local.md.'
  # The hook appends each payload plus a newline to the file named by $LOADS_FILE.
  cat > "$WORK/hook-settings.json" <<'JSON'
{ "hooks": { "InstructionsLoaded": [ { "hooks": [ { "type": "command",
  "command": "cat >> \"$LOADS_FILE\"; echo >> \"$LOADS_FILE\"" } ] } ] } }
JSON
  if [ "$HOOK_VIA" = project ]; then
    cp "$WORK/hook-settings.json" .claude/settings.json
  fi
  git add -A >/dev/null 2>&1 || true
}

# Copies the session transcript next to the results and summarises what the model was
# actually given: the session-start `instructions` attachment and any lazy
# `nested_memory` attachments (character counts, whether the end marker survived), plus
# every tool call the model made and a short head of each result (so a negative result
# such as "Grep did not load a rule" is paired with proof that the tool actually ran).
collect_evidence() {
  local name="$1" out="$2" sid cfg="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
  sid="$(node -e '
    for (const l of require("fs").readFileSync(process.argv[1], "utf8").split("\n")) {
      try { const j = JSON.parse(l); if (j.type === "system" && j.subtype === "init") { console.log(j.session_id); break; } } catch {} }
  ' "$out/stream.jsonl" 2>/dev/null || true)"
  [ -n "$sid" ] || return 0
  local t; t="$(ls "$cfg"/projects/*/"$sid".jsonl 2>/dev/null | head -1 || true)"
  [ -n "$t" ] || { echo "no transcript for $name" > "$out/evidence.txt"; return 0; }
  cp "$t" "$out/transcript.jsonl"
  node -e '
    const fs = require("fs"), [file, work] = process.argv.slice(1);
    const clean = (p) => p.split(work).join("<tmp>");
    for (const l of fs.readFileSync(file, "utf8").split("\n")) {
      let j; try { j = JSON.parse(l); } catch { continue; }
      const m = j.message && j.message.content;
      if (j.type === "assistant" && Array.isArray(m)) for (const b of m) if (b.type === "tool_use")
        console.log(`tool_use      ${b.name} ${clean(JSON.stringify(b.input))}`);
      if (j.type === "user" && Array.isArray(m)) for (const b of m) if (b.type === "tool_result") {
        const t = typeof b.content === "string" ? b.content : JSON.stringify(b.content);
        console.log(`tool_result   ${b.is_error ? "ERROR " : ""}${clean(t).replace(/\s+/g, " ").slice(0, 160)}`);
      }
      const a = j.attachment; if (!a) continue;
      if (a.type === "instructions") for (const f of a.files || [])
        console.log(`instructions  ${f.type.padEnd(8)} ${String(f.content.length).padStart(6)} chars  ${clean(f.path)}` +
          (/END-MARKER-/.test(f.content) ? "  END-MARKER-PRESENT" : ""));
      if (a.type === "nested_memory") {
        const c = typeof a.content === "string" ? a.content : JSON.stringify(a.content);
        const body = typeof a.content === "object" && typeof a.content.content === "string" ? a.content.content : c;
        console.log(`nested_memory         ${String(body.length).padStart(6)} chars  ${clean(a.path)}` +
          (/END-MARKER-/.test(body) ? "  END-MARKER-PRESENT" : "  end marker absent") +
          (a.content && a.content.contentDiffersFromDisk !== undefined ? `  differsFromDisk=${a.content.contentDiffersFromDisk}` : ""));
      }
    }
  ' "$out/transcript.jsonl" "$WORK" > "$out/evidence.txt" || true
}

# run_session <name> <cwd-relative-to-repo> <prompt> [extra claude flags...]
run_session() {
  local name="$1" cwd="$2" prompt="$3"; shift 3
  local out="$RESULTS/$name"; mkdir -p "$out"; : > "$out/loads.jsonl"
  local extra=()
  if [ "$HOOK_VIA" = flag ]; then extra+=(--settings "$WORK/hook-settings.json"); fi
  ( cd "$REPO/$cwd" && LOADS_FILE="$out/loads.jsonl" "$CLAUDE_BIN" -p "$prompt" \
      --model "$MODEL" --max-turns "$MAX_TURNS" --disallowedTools Bash \
      --output-format stream-json --verbose "$@" ${extra[@]+"${extra[@]}"} \
      > "$out/stream.jsonl" 2> "$out/stderr.txt" < /dev/null ) || echo "session $name exited non-zero" >&2
  # Plain-text answer = the `result` field of the last stream-json event.
  node -e '
    const l = require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n");
    for (let i = l.length - 1; i >= 0; i--) { try { const j = JSON.parse(l[i]);
      if (j.type === "result") { console.log(j.result ?? ""); break; } } catch {} }
  ' "$out/stream.jsonl" > "$out/answer.txt" 2>/dev/null || true
  collect_evidence "$name" "$out"
  echo "== $name: $(grep -c . "$out/loads.jsonl" || true) load events"
}

build_repo
READ="Read,Grep,Glob"
run_session a-grep        .   "Use Grep for 'color' in *.scss, then stop."                  --allowedTools "$READ"
run_session b-glob        .   "Use Glob for **/*.scss, then stop."                           --allowedTools "$READ"
run_session c-read        .   "Read app/x.scss"                                              --allowedTools "$READ"
run_session d-from-app    app "Say hi"                                                       --allowedTools "$READ"
# Same session with the hook passed by flag: project settings are read from the cwd only,
# so the project hook cannot observe a session started in a subdirectory.
run_session d2-from-app-flag app "Say hi"                                                    --allowedTools "$READ" --settings "$WORK/hook-settings.json"
run_session e-big         .   "Read big/x.txt, then quote the last line of big/CLAUDE.md you were given." --allowedTools "$READ"
run_session e2-big-read   .   "Read big/x.txt, then stop."                                     --allowedTools "$READ"
run_session e3-big-noself .  "Read big/x.txt. Do not open big/CLAUDE.md yourself; quote the last line of big/CLAUDE.md you were given." --allowedTools "Read" 
run_session f-local       .   "Quote the last line of CLAUDE.local.md you were given."       --allowedTools "$READ"
# Extra observations (not part of the four facts): write/edit triggers.
run_session g-write       .   "Write the text 'hi' to app/new.scss, then stop."              --allowedTools "$READ,Write,Edit" --permission-mode acceptEdits
run_session h-edit        .   "Edit app/x.scss: change 'red' to 'blue', then stop."          --allowedTools "$READ,Write,Edit" --permission-mode acceptEdits
run_session i-write-big   .   "Write the text 'hi' to big/new.txt, then stop."               --allowedTools "$READ,Write,Edit" --permission-mode acceptEdits
run_session j-write-huge  .   "Write the text 'hi' to huge/new.txt, then quote the last line of huge/CLAUDE.md you were given (do not read it yourself)." --allowedTools "$READ,Write,Edit" --permission-mode acceptEdits
# Lazy-truncation probes: many short lines (few chars) vs few very long lines (many chars).
run_session k-write-shortlines . "Write the text 'hi' to shortlines/new.txt, then stop." --allowedTools "$READ,Write,Edit" --permission-mode acceptEdits
run_session l-write-longlines  . "Write the text 'hi' to longlines/new.txt, then stop."  --allowedTools "$READ,Write,Edit" --permission-mode acceptEdits
echo "Work dir: $WORK"
