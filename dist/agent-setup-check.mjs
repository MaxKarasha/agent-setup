// agent-setup-check v0.6.0. Generated; do not edit. https://github.com/MaxKarasha/agent-setup
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/check-cli.mjs
import { realpathSync as realpathSync4, statSync as statSync9 } from "node:fs";
import { resolve as resolve5 } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

// src/claude-version.mjs
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
function parseVersion(text2) {
  const first = String(text2 ?? "").trim().split("\n")[0] ?? "";
  return /\d+\.\d+\.\d+(?:[-+][\w.]+)?/.exec(first)?.[0] ?? (first.slice(0, 40) || null);
}
function resolveClaude({ env = process.env, platform = process.platform } = {}) {
  if (platform !== "win32") return { command: "claude", args: [] };
  const dirs = String(env.PATH ?? env.Path ?? "").split(";").filter(Boolean);
  for (const dir of dirs) if (existsSync(join(dir, "claude.exe"))) return { command: join(dir, "claude.exe"), args: [] };
  for (const dir of dirs) {
    const shim = join(dir, "claude.cmd");
    if (!existsSync(shim)) continue;
    let text2 = "";
    try {
      text2 = readFileSync(shim, "utf8");
    } catch {
      continue;
    }
    const found = [...text2.matchAll(/"%~?dp0%?\\?([^"%]+\.(?:js|exe))"/gi)].map((m) => m[1]).filter((t) => !/(^|[\\/])node\.exe$/i.test(t));
    const rel = found.find((t) => /\.js$/i.test(t)) ?? found.at(-1);
    if (!rel) continue;
    const target = join(dir, ...rel.split(/[\\/]/));
    if (!existsSync(target)) continue;
    return target.toLowerCase().endsWith(".js") ? { command: process.execPath, args: [target] } : { command: target, args: [] };
  }
  return null;
}
function askClaudeVersion({ env = process.env } = {}) {
  const claude = resolveClaude({ env });
  if (claude === null) return null;
  const r = spawnSync(claude.command, [...claude.args, "--version"], { encoding: "utf8", timeout: 1e4, stdio: ["ignore", "pipe", "ignore"], windowsHide: true, env });
  return r.error || r.status !== 0 ? null : parseVersion(r.stdout);
}
var cached;
function installedClaudeVersion() {
  if (cached === void 0) cached = askClaudeVersion();
  return cached;
}
function factsNotice(factsMeasured, version = installedClaudeVersion) {
  const measured = typeof factsMeasured?.claudeVersion === "string" ? factsMeasured.claudeVersion : null;
  if (measured === null) return null;
  const installed = version();
  if (installed === null || installed === parseVersion(measured)) return null;
  return `agent-setup: facts were measured on ${clean(measured)}; installed ${clean(installed)} — run \`agent-setup verify\`
`;
}
var clean = (s) => String(s).replace(/[^\w.+\- ()]/g, "").slice(0, 40);

// src/catalog.mjs
var EFFORT = {
  PB001: "S",
  PB002: "M",
  PB003: "M",
  PB004: "S",
  PB005: "S",
  PB006: "S",
  PB007: "S",
  PB008: "S",
  PB009: "M",
  PB010: "S",
  PB011: "M",
  PB012: "M",
  PB013: "S",
  PB014: "S",
  PB015: "S",
  PB016: "S",
  PB017: "S",
  PB018: "M",
  PB019: "S",
  PB020: "S",
  PB021: "M",
  PB022: "S",
  PB023: "S",
  PB024: "S",
  PB025: "M",
  PB026: "S",
  PB027: "S",
  PB028: "M",
  PB029: "S",
  PB030: "S",
  PB031: "S",
  PB101: "M",
  PB102: "M",
  PB103: "S",
  PB104: "S",
  PB105: "S",
  PB106: "M",
  PB107: "S",
  PB108: "S",
  PB109: "S",
  PB110: "M",
  PB111: "S",
  PB112: "L",
  PB113: "S"
};
var det = (id, name, severity, summary, fix, signal, whenNot) => ({ id, name, severity, kind: "det", effort: EFFORT[id], summary, fix, signal, whenNot, docRef: `#${id.toLowerCase()}-${name}` });
var llm = (id, name, severity, summary, fix, signal, whenNot) => ({ id, name, severity, kind: "llm", effort: EFFORT[id], summary, fix, signal, whenNot, docRef: "#model-judged-smells" });
var SEVERITIES = ["critical", "high", "medium", "low"];
var DEFAULT_ENFORCE = ["PB003", "PB008", "PB010", "PB015", "PB019"];
var CATALOG = Object.freeze([
  det(
    "PB001",
    "eager-import",
    "high",
    "An `@import` in a startup file pulls a data file, a large document or history into every session.",
    "Replace the `@import` with a routing row that says when to read the file; keep `@import` for text the start file would hold anyway.",
    "A startup file imports a non-prose file (YAML, JSON, CSV …), an archive or ADR record, or a file of 1,000 or more estimated tokens. High from 1,000 tokens, medium below. A `CLAUDE.md` (or `.claude/CLAUDE.md`) that imports the `AGENTS.md` next to it is the documented bridge to a shared instruction file and is not reported; what that `AGENTS.md` imports is.",
    "The imported file is short prose that every session needs (commands, guardrails): importing it only splits the start file."
  ),
  det(
    "PB002",
    "context-bloat",
    "medium",
    "An instruction file is longer than the documented target: a start file over 200 lines, or a lazily loaded file over 30,000 characters.",
    "Move task-only sections behind routing rows, path rules or nested `CLAUDE.md` files; delete what the code already says.",
    "A startup file (`CLAUDE.md`, rule without `paths`, import) has more than `claudeMdLineWarn` lines (200), or a lazy file has more than `lazyCharWarn` characters (30,000) and is not cut. The line count is medium for a file a root session loads at start and low for an area `CLAUDE.md`, which costs only the sessions that start in or touch its area.",
    "The extra lines are a table or list that every session needs and that cannot be found from the code."
  ),
  det(
    "PB003",
    "truncation-loss",
    "high",
    "A lazily loaded file is longer than the size cap, so the model receives only its start; the rest, rules included, never reaches it.",
    "Split the file below the cap (nested area files or topic documents behind routing rows); move safety rules to the top or into the root `CLAUDE.md`.",
    "A nested `CLAUDE.md`, its imports or a path rule exceeds the truncation limit. High at the configured window's limit, critical when a safety rule sits past the cut, medium when only 200K-window models cut it.",
    "Nobody on the team uses a model with the smaller window (medium findings only), and the lost tail holds nothing anyone needs."
  ),
  det(
    "PB004",
    "late-safety-rule",
    "low",
    'A safety rule (prod, secrets, destructive git, "never") sits in the last 30% of a long lazily loaded file (nested `CLAUDE.md`, its imports, a path rule) that is already past half of the size cap. That tail is what the cap cuts first if the file grows. Position itself has no measured effect on adherence (a study of 1,650 Claude Code sessions found none).',
    "Keep guardrails out of the tail: split the file, or move them to the root `CLAUDE.md`.",
    "A lazily loaded file over 200 lines whose injected text (frontmatter and HTML comments stripped) is between half of the configured truncation limit and the limit itself (75,000 to 150,000 chars by default; a file over it is PB003) has a safety keyword after 70% of its lines. Startup files are not checked: they were delivered whole up to 45,000 chars (larger not tested).",
    "The keyword is part of an example or a quoted message, not a rule."
  ),
  det(
    "PB005",
    "over-broad-trigger",
    "high",
    "A pointer tells the agent to read a large document before any edit or task, so it loads for work that never needed it.",
    'Route by section and kind of work: "Changing SCSS → `docs/style.md` §6", not "read X before editing any file".',
    'A line with an over-broad phrase ("before editing any file", "always read", "перед будь-якою правкою") points to a file over 10,000 characters.',
    "The target is short, or truly every change needs all of it."
  ),
  det(
    "PB006",
    "over-loading",
    "medium",
    "A path rule matches far more files than its content concerns, so it loads on most edits in its area.",
    "Narrow the glob to the files the rule is about, or turn the rule into a routing row triggered by the kind of work.",
    "A path rule matches more than 30 tracked files and either has a mixed-concern glob or matches at least half of the files under its directory.",
    "The rule genuinely applies to every matching file (for example a directory-wide convention)."
  ),
  det(
    "PB007",
    "broken-pointer",
    "medium",
    "An instruction file points to a file that does not exist in the repository.",
    "Fix the path or delete the line.",
    'A markdown link, backticked path or `@import` in an instruction file resolves to nothing under the repository root. Targets inside paths excluded with `ignore` in `.agent-setup.json` are not reported. Prose that only looks like a pointer is not reported either. A word rule acts only on the words right next to the target, in the same clause (a line that says "old" or "optional" about something else still points at the file): "e.g." or "such as" before it, "generated" before or after it, "the old" before it or "are gone" after it, "(if it exists)" or "(optional)" right after it, "create" before it, "in owner/repo" after it, "a separate repository" (or "окремий репозиторій") before it in the same sentence. Other rules: a route template segment (`users/:id`), a host name as the first segment (`cdn.example.com/x.json`), a path starting with `/` on a line about a URL the application serves, a path that exists below another directory, a dependency directory, a build or output directory that is a known one at the root or is gitignored, a bare extension, a module specifier or user-created dot directory, a code symbol (`file.rs::fn()`), a path with an environment variable or `~`, a machine-local file (`*.local.*`), a placeholder name (`useX`, `XX`, `my-feature`; case-sensitive, so `ux`, `linux` and `index` are real), an abbreviated path (`a/.../b.java`), a template date or bracket (`YYYY-MM-DD`, `use[Name].ts`), a dot directory the repository does not have (not `.claude`, `.github`, `.agents`, `.codex`, `.gemini`, `.cursor` and the like), a `../` path that leaves the repository, a pointer or `@import` written in a vendored or built file or in a template folder (named `templates`, `scaffold`, `boilerplate` … with a `CLAUDE.md` whose `@import` resolves to nothing), and a bare file name in backticks with no cue to read it ("see", "see also", "read", "X is in", a label before a colon).',
    "The target is generated by a build step and the line says so."
  ),
  det(
    "PB008",
    "unshared-pointer",
    "high",
    "An instruction file points to a file that exists only on this machine (untracked or gitignored), so teammates and CI get a dangling reference.",
    "Commit the target, or move the pointer to `CLAUDE.local.md`.",
    "A pointer resolves to an existing file that git does not track. Targets under build output directories and Claude Code's personal files (`CLAUDE.local.md`, `.claude/settings.local.json`) and targets inside paths excluded with `ignore` in `.agent-setup.json` are not reported; a gitignored target is low confidence.",
    "The pointer sits in a personal file (`CLAUDE.local.md`) or the target is created by a documented setup step."
  ),
  det(
    "PB009",
    "mixed-concern-glob",
    "medium",
    "A path rule is keyed to a file type that mixes concerns (`*.vue`, `*.tsx`, `*.cs`), so a logic change pulls in style rules and vice versa.",
    "Trigger the rule by kind of work (a routing row or skill) or narrow the glob to single-concern files (`*.scss`, `*.stories.*`, a directory).",
    "A `paths:` glob ends in `*.<ext>` where the extension holds markup and logic together.",
    "The rule is about every aspect of those files (file naming, headers)."
  ),
  det(
    "PB010",
    "broken-rule-frontmatter",
    "high",
    "A `.claude/rules` file has frontmatter that does not parse, so its `paths` are ignored and it loads at every session start.",
    "Fix the YAML (close the list, quote the globs).",
    "The frontmatter of a rule file fails to parse.",
    "Never: a rule that was meant to be always-on should drop the frontmatter instead."
  ),
  det(
    "PB011",
    "history-in-context",
    "high",
    "Decision history (ADR records, superseded decisions) loads at startup or behind an over-broad pointer.",
    "Keep a current-decisions view (one line per decision in force) in the start path and leave the records where the agent reads them on demand.",
    "A startup file holds three or more ADR headings or is an ADR record; or an over-broad pointer leads to an ADR record or a document of embedded ADRs. High from 1,000 tokens, medium below.",
    "The file is a one-line-per-decision index, not the records."
  ),
  det(
    "PB012",
    "no-decisions-view",
    "medium",
    "The repository keeps three or more decision records but no file lists the decisions for a reader.",
    "Generate an index (README in the ADR folder or a rules index) with one line per decision and its status.",
    "Three or more ADR files and no index that mentions at least half of them.",
    "Decisions are embedded in one document that already reads as the list."
  ),
  det(
    "PB013",
    "adr-status-inconsistent",
    "low",
    "Decision records disagree on status: some have none, some use a word no tool understands, or one is superseded by a record that does not exist.",
    "Give every record a status from one vocabulary (proposed, accepted, rejected, deprecated, superseded by N).",
    'A record without a status among records with one, an unrecognised status, or "superseded by N" where N is not a record.',
    "The repository uses its own status words consistently and documents them."
  ),
  det(
    "PB014",
    "stale-cache",
    "high",
    "An instruction file states a framework version the repository no longer uses, and agents tend to follow the file over the code.",
    "Update or delete the claim; prefer pointing at the manifest over restating versions.",
    'An explicit "<Framework> <major>" claim in prose disagrees with the major installed or declared for that directory.',
    "The line describes a deliberate migration target and says so."
  ),
  det(
    "PB015",
    "secret-in-agent-config",
    "critical",
    "A credential sits in an agent configuration or instruction file.",
    "Rotate the credential, remove it from the file and read it from the environment.",
    "A known token pattern (GitHub, GitLab, npm, Google, Stripe, Slack, AWS, Figma, `sk-`, JWT, Bearer, private key) in settings, `.mcp.json` or an instruction file.",
    "Never, a revoked token included: the scanner cannot tell it from a live one."
  ),
  det(
    "PB016",
    "personal-permission-sprawl",
    "low",
    "Permissions live only in one person's local settings, so every teammate approves the same commands again and the team has no shared policy.",
    "Move common allow rules and every deny rule to the shared `.claude/settings.json`.",
    "More than 20 local allow rules (a project threshold) while the shared settings have no allow or deny rules.",
    "A one-person repository."
  ),
  det(
    "PB017",
    "skill-listing-bloat",
    "low",
    "A model-invocable skill has a long description, and every description is in context on every turn.",
    "Shorten the description to what and when (under 400 characters), or set `disable-model-invocation: true` for skills users call by name.",
    "A model-invocable skill whose description plus `when_to_use` exceeds `skillDescWarn` characters (400, a project heuristic; the docs cut the listing entry at 1,536).",
    "The skill is invoked often enough that a precise description pays for itself."
  ),
  det(
    "PB018",
    "budget-exceeded",
    "high",
    "What every session loads before the first prompt exceeds the budget for the repository's class.",
    "Move task-only material out of the start path (see PB001, PB002, PB005, PB011 findings for the largest pieces).",
    "Estimated tokens of committed startup files exceed the class budget (S 2,000, M 3,500, L 5,000, XL 6,000). High beyond 20% over the budget, medium within that margin, an assumed estimate error that is not measured. One finding per start directory whose own files cause the overrun: a directory below a start directory that is already over, whose own files stay within the budget, is named in that ancestor's finding instead of getting its own; that finding is high when any directory in it is clearly over, and keeping it brings the named directories back. `check` warns on it by default.",
    "The team pinned a larger budget in `.agent-setup.json` after measuring."
  ),
  det(
    "PB019",
    "registry-inconsistent",
    "medium",
    "The rule registry references checks or decisions that do not exist or are no longer in force, or reuses an id.",
    "Fix the row: name an existing check, cite an accepted decision, give each rule a unique id.",
    "A registry row with a duplicate id, a missing or inactive source ADR, or a check name found nowhere (scripts, CI, hooks, files).",
    "The check lives outside the repository and the row says where."
  ),
  det(
    "PB020",
    "hook-output-heavy",
    "medium",
    "A SessionStart or UserPromptSubmit hook puts a lot of text into context, or `cat`s a file with no limit, so its cost grows with the file.",
    "Print a summary or bound the output (`head -n 40`); move the rest to a file the agent reads on demand.",
    "A hook run (with consent) printed more than `hookOutputWarn` characters (2,000), or a hook `cat`s a file without `head`, `tail` or `cut -c`.",
    "The output is the one thing every session needs and stays small by design."
  ),
  det(
    "PB021",
    "init-fossil",
    "low",
    "The root `CLAUDE.md` is the file `/init` generated and has not been edited since, while the code kept changing.",
    "Review it against the current code: keep pitfalls and commands, drop what the code says.",
    "The root `CLAUDE.md` contains the `/init` header sentence, git history shows one commit for it, and 20 or more commits came after.",
    "The generated file was reviewed and is still accurate."
  ),
  det(
    "PB022",
    "no-edit-time-checks",
    "low",
    "The repository has a linter or formatter but no hook runs it when the agent edits, so style rules rely on prose.",
    "Add a PostToolUse hook on Edit|Write that runs the formatter or linter on the changed file.",
    "Instruction files and a lint/format tool configuration exist, and a start directory's own shared settings have no PreToolUse or PostToolUse hook (the shared `.claude/settings.json` is read from the start directory: settings docs, and measured for an `InstructionsLoaded` hook). One finding lists every such start directory.",
    "CI or a pre-commit hook already gives the agent the same feedback within the session."
  ),
  det(
    "PB023",
    "archive-cited-as-current",
    "medium",
    "A current instruction points at an archived hand-off, plan or superseded decision as if it were still valid.",
    "Point at the current source, or mark the line as history.",
    "A pointer leads into `archive/`, `handoffs/`, `old/`, `deprecated/` (medium confidence), to a dated file (low confidence), or to a superseded or rejected ADR, and the line does not call it history.",
    'The line explicitly cites the file as history ("superseded", "for background").'
  ),
  det(
    "PB024",
    "placeholder-in-always-on",
    "low",
    "An always-on file holds an unfilled placeholder (`TODO`, `TBD`, `<fill …>`), which costs context and tells the agent nothing.",
    "Fill it in or delete the line.",
    "A placeholder that is the whole line, labels it (`TBD: …`), or ends it after a colon (`Deploy: TODO`), in a startup file.",
    "The word is part of a rule about placeholders."
  ),
  det(
    "PB025",
    "adr-without-rejected-alternatives",
    "low",
    "A decision record does not say which options were rejected and why, so nothing in it answers a re-proposal (one practitioner reports the section stops them; not measured more widely).",
    'Add an "Alternatives considered" or "Rejected alternatives" section with one reason per option.',
    "An ADR file without an alternatives heading or bold label. Sections embedded in a larger document are not checked.",
    "The decision had no real alternative and the record says so."
  ),
  det(
    "PB026",
    "settings-gotcha",
    "medium",
    "A settings file does not do what it looks like: a rule another rule shadows, a redundant rule, a file that does not parse, or a personal file that git publishes.",
    "Remove the shadowed or redundant rule, fix the JSON, untrack `settings.local.json`.",
    "An allow rule covered by a deny or ask rule, a Write rule covered by an Edit rule, an unparsable settings file, or a tracked `.claude/settings.local.json`.",
    "Never for unparsable files; for shadowed rules, when the overlap is intended and commented in the team docs."
  ),
  det(
    "PB027",
    "guardrail-lost-in-subdirectory",
    "high",
    "The shared root `.claude/settings.json` has deny rules or hooks, but a session started in a subdirectory with its own `CLAUDE.md` runs without them. High when deny rules or hooks that can block are lost; low when only other hooks (trackers, loggers, `PostToolUse` checks) are.",
    "Repeat the guardrails in `<dir>/.claude/settings.json`; for bans that must hold everywhere use managed settings. These remedies are not measured.",
    "The root shared `.claude/settings.json` has `permissions.deny` entries or hook events and a start directory below the root (its own `CLAUDE.md`, or a `startDirs` entry) has a shared `.claude/settings.json` that lacks some of them. One finding per start directory. Hook events that can block (`PreToolUse`, `UserPromptSubmit`, `Stop`, `PreCompact` and the others the hooks reference marks as blocking, plus `PermissionRequest`) and deny rules are guardrails: severity high. A finding that loses only other events (`PostToolUse`, `SessionStart`, `Notification` …) is severity low and says hooks, not guardrails. The root `settings.local.json` is not a source: it applied in the measurement. Deny rules are not counted when `facts.sharedDenyApplyBelowRoot` is true, hook events not when `facts.sharedSettingsApplyBelowRoot` is true. Measured on Claude Code 2.1.353 for an `InstructionsLoaded` hook and a `Read` deny rule; other rule types untested.",
    "The subdirectory is never a session start, or the team runs sessions only from the repository root."
  ),
  det(
    "PB028",
    "ancestor-import-lost",
    "medium",
    "A `CLAUDE.md` at the root or in an ancestor directory holds `@imports`, but a session started in a subdirectory does not receive them.",
    "Put what the area needs in its own `CLAUDE.md`, or route to the document with a trigger row there.",
    "A `CLAUDE.md` or `.claude/CLAUDE.md` at the root or in an ancestor of a start directory has `@imports` of existing files, and a start directory exists below it. One finding per importing file and start directory. Silent when `facts.ancestorImportsLoad` is true. Severity high when the file is a bridge (it imports the `AGENTS.md` next to it and has at most about 200 characters of text of its own): below it none of the shared instructions arrive; medium otherwise. Measured on Claude Code 2.1.353, 5 runs; the bridge case once more with an `InstructionsLoaded` hook.",
    "Nobody starts sessions in that subdirectory, the imported text is also in the area's own `CLAUDE.md`, or the user sets `instructionFiles` to `claude-md-and-agents-md` (the documentation says every `AGENTS.md` above the working directory then loads; not measured here)."
  ),
  det(
    "PB029",
    "personal-only-knowledge",
    "medium",
    "Knowledge about this repository lives only on this machine: auto-memory notes, a personal skill, rule or `~/.claude/CLAUDE.md` section that names it, `.claude/` files git does not track, local-only hooks, or an MCP server the instructions name that only this user configured. Teammates' sessions never get it.",
    "Move what the team needs into the repository: a line in `CLAUDE.md`, a rule in `.claude/rules/`, a skill in `.claude/skills/`, hooks in the shared `.claude/settings.json`, the server in `.mcp.json` (credentials from the environment, never in the file). Keep what is truly personal and record a `keep` verdict.",
    "Read on this machine only: notes in `~/.claude/projects/<project>/memory/` (index `MEMORY.md` excluded), counted by type and by class (team, security, personal), with the notes that name repository paths that no longer exist; a personal skill, rule or `~/.claude/CLAUDE.md` section that names the repository (its folder, remote or root package name, or two of its distinctive paths and npm scripts); a personal rule whose `paths` glob is rooted in a non-generic folder of the repository; files under `.claude/{skills,rules,commands,agents}` that git neither tracks nor ignores; hook events in an untracked `.claude/settings.local.json` that the shared settings lack; an MCP server in `~/.claude.json` (user or local scope) that an instruction file names and `.mcp.json` lacks. Only names, counts, lines and the matched repository identifiers are reported, never personal text. `check` does not run it: the result depends on the machine.",
    "The note, skill or rule is about you, not the repository (preferences, your own shortcuts), or it holds a credential: keep it personal."
  ),
  det(
    "PB030",
    "ignored-instruction-file",
    "high",
    "An instruction file (a rule, skill, command, subagent, `CLAUDE.md`, `AGENTS.md` or the shared `.claude/settings.json`) exists on this machine, but git ignores it: teammates and CI never get it.",
    "Add a `.gitignore` exception for the folder (`!**/.claude/rules/`) and commit the files, or move what is personal to `~/.claude/` or `CLAUDE.local.md`.",
    "Read on this machine only: Markdown files under `<dir>/.claude/{rules,skills,commands,agents}` (not in `node_modules`, `__pycache__`, `.venv`, `.cache`, `dist` or `build`), and `<dir>/CLAUDE.md`, `<dir>/.claude/CLAUDE.md`, `<dir>/AGENTS.md`, `<dir>/.claude/settings.json`, for the root and each start directory, that are on disk and that `git ls-files --others --ignored --exclude-standard` lists. One finding per folder or single file, with the `.gitignore` line that ignores it. The scan result also lists, in `gitignored.dirs`, the `.claude/rules` and `.claude/skills` folders where a new file would be ignored. `check` does not run it: the files exist only on this machine.",
    "The file is personal on purpose: move it to `~/.claude/` or `CLAUDE.local.md`, or record a `keep` verdict."
  ),
  det(
    "PB031",
    "dead-glob",
    "medium",
    'A scope matches no file: the `paths` of a path rule, or the "Applies to" / "Scope" cell of a decision or a rule. A renamed folder is the usual cause: the path rule stops loading and nothing says so.',
    "Point the glob at the folder the code moved to, or delete the rule or the row when the code is gone.",
    "A glob in the `paths` of a `.claude/rules` file, or in the scope column of the first table with an ID column in the decision index or the rule registry, matches no tracked or new file. One finding per glob: medium when no glob of that rule or row matches, low otherwise. Decisions no longer in force, files git ignores, submodules, and negated or escaped patterns are not reported. A folder that moved only in part still matches, so it is not found.",
    "The files do not exist yet (a starter repository, a planned folder)."
  ),
  llm(
    "PB101",
    "lint-leakage",
    "medium",
    "Prose states a rule a linter or formatter could enforce.",
    "Enforce it with the tool and delete the prose, or keep one line that names the command.",
    "A mechanical style rule (naming, formatting, import order) in an instruction file.",
    "No tool in the stack can express the rule."
  ),
  llm(
    "PB102",
    "skill-leakage",
    "medium",
    "A step-by-step procedure sits in an always-on file instead of a skill.",
    "Move the procedure into a user- or model-invocable skill and keep a one-line pointer.",
    "A numbered procedure of several steps in a startup file.",
    "The procedure is two or three lines that every session uses."
  ),
  llm(
    "PB103",
    "conflicting-instructions",
    "high",
    "Two loaded instructions contradict each other; the model may follow either.",
    "Keep one, delete the other, or scope each to where it applies.",
    "Two rules in files that load together give opposite directions.",
    "The rules apply to different paths and the files say so."
  ),
  llm(
    "PB104",
    "no-op-instruction",
    "low",
    'An instruction the model follows anyway ("write clean code") costs context and changes nothing.',
    "Delete it.",
    "A generic quality statement with no project-specific content.",
    "The line carries a project-specific twist."
  ),
  llm(
    "PB105",
    "rule-without-reason",
    "low",
    "A hard rule gives no reason, so the agent cannot judge edge cases.",
    "Add the reason in one clause or a pointer to the decision.",
    'A "never/always" rule without a because, a link or an ADR id.',
    "The reason is obvious from the rule itself."
  ),
  llm(
    "PB106",
    "task-only-material-always-on",
    "medium",
    "A section that only some tasks need loads in every session.",
    "Move it to a topic document behind a routing row, a path rule or a nested `CLAUDE.md`.",
    "A large section of a startup file about one area or one kind of work.",
    "Most sessions touch that area."
  ),
  llm(
    "PB107",
    "duplication",
    "low",
    "The same instruction appears in several loaded files.",
    "Keep it in one place and point to it.",
    "Near-identical rules in files that load together.",
    "The copies load in different sessions and never together."
  ),
  llm(
    "PB108",
    "blind-reference",
    "low",
    "A pointer names a file but not when to read it, so nothing in the pointer tells the agent which work needs it.",
    'Add the trigger: "When <kind of work> → <file> §section".',
    'A pointer line in a startup file without a trigger word or a "When to read" column.',
    "The pointer is a citation inside a rule that already states its scope."
  ),
  llm(
    "PB109",
    "legacy-pattern-unmarked",
    "medium",
    "Code follows an old pattern that new code must not copy, and no instruction says so.",
    'Add one line: "<pattern> in <area> is legacy; new code uses <pattern>".',
    "A deprecated pattern that is still common in the code.",
    "The pattern is not deprecated."
  ),
  llm(
    "PB110",
    "missing-review-step",
    "low",
    "Judgement rules exist but nothing applies them before commit or merge.",
    "Add a diff-scoped review step (skill or CI job) that checks the judgement rules.",
    "Judgement rules in instruction files and no review step documented.",
    "A human review step already checks those rules."
  ),
  llm(
    "PB111",
    "dead-rule-config-overlap",
    "low",
    "A prose rule restates what a formatter or compiler setting already enforces.",
    "Delete the prose rule; the tool already enforces it.",
    "A rule that matches a setting of prettier, editorconfig, tsconfig or a project file (scanner candidate).",
    "The setting differs from the prose (then it is a conflict, not a duplicate)."
  ),
  llm(
    "PB112",
    "rule-violated-in-sessions",
    "high",
    "Session history shows the agent acting against a rule.",
    "Classify the cause (absence, conflict, defiance) and fix accordingly: make the rule reachable, resolve the contradiction (another instruction, or a legacy marker against the dominant code pattern), or enforce it with a hook or permission.",
    "Session events that contradict a rule in the instruction files.",
    "The rule was changed after those sessions."
  ),
  llm(
    "PB113",
    "rule-misses-named-files",
    "medium",
    "A path rule names files its own `paths` globs do not match, so the rule does not load while those files are edited.",
    "Widen the globs to the files the rule is about, or move the part about the other files to a rule whose globs match them.",
    "A `.claude/rules` file with `paths` names, in backticks, repository files (by path, or by a file name shared by at most three files, none of them matched) that none of its globs match, relative to the folder that holds `.claude/`.",
    "The rule names the file as an example, as something it does not cover, or as a file to read rather than to edit."
  )
]);
var byId = (id) => CATALOG.find((c) => c.id === id) ?? null;

// src/files.mjs
import { execFileSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync as readFileSync2, realpathSync, statSync } from "node:fs";
import { isAbsolute, join as join2, relative, sep } from "node:path";
var MAX_TEXT_BYTES = 4 * 1024 * 1024;
var WALK_SKIP = /* @__PURE__ */ new Set([".git", "node_modules", ".agent-setup"]);
function git(root, args) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"]
  });
}
function isGitRepo(root) {
  try {
    return git(root, ["rev-parse", "--is-inside-work-tree"]).trim() === "true";
  } catch {
    return false;
  }
}
function splitZ(out) {
  return out.split("\0").filter((f) => f && !f.split("/").some((s) => WALK_SKIP.has(s)));
}
function exists(root, rel) {
  try {
    lstatSync(join2(root, rel));
    return true;
  } catch {
    return false;
  }
}
function walk(root, dir, out) {
  for (const entry of readdirSync(join2(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!WALK_SKIP.has(entry.name)) walk(root, rel, out);
    } else if (entry.isFile()) {
      out.add(rel);
    }
  }
}
function listFiles(root) {
  if (isGitRepo(root)) {
    const tracked = new Set(splitZ(git(root, ["ls-files", "-z"])).filter((f) => exists(root, f)));
    const untracked = splitZ(git(root, ["ls-files", "-z", "-o", "--exclude-standard"]));
    const all2 = new Set(tracked);
    for (const f of untracked) if (exists(root, f)) all2.add(f);
    return { git: true, tracked, all: all2 };
  }
  const all = /* @__PURE__ */ new Set();
  walk(root, "", all);
  return { git: false, tracked: /* @__PURE__ */ new Set(), all };
}
function scopePaths(root) {
  if (!isGitRepo(root)) return { files: [...listFiles(root).all], opaque: [] };
  const files = [];
  const opaque = [];
  for (const entry of git(root, ["ls-files", "-s", "-z"]).split("\0")) {
    const tab = entry.indexOf("	");
    if (tab === -1) continue;
    files.push(entry.slice(tab + 1));
    if (/^(?:160000|120000) /.test(entry)) opaque.push(entry.slice(tab + 1));
  }
  files.push(...git(root, ["ls-files", "-z", "-o", "--exclude-standard"]).split("\0").filter(Boolean));
  return { files, opaque };
}
function isIgnored(root, rel) {
  try {
    execFileSync("git", ["check-ignore", "-q", "--", rel], { cwd: root, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
var linksOutside = /* @__PURE__ */ new Set();
function takeLinksOutside() {
  const out = [...linksOutside].sort();
  linksOutside.clear();
  return out;
}
function resolvesOutside(abs, within) {
  const rel = relative(realpathSync(within), realpathSync(abs));
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}
function isInstructionPath(rel) {
  const parts = rel.replaceAll("\\", "/").split("/");
  return ["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md", ".mcp.json"].includes(parts.at(-1)) || parts.slice(0, -1).includes(".claude");
}
function readTextState(root, rel, { within = isInstructionPath(rel) ? root : null } = {}) {
  const abs = join2(root, rel);
  try {
    const st = statSync(abs);
    if (!st.isFile()) return { state: "missing" };
    if (within !== null && resolvesOutside(abs, within)) {
      linksOutside.add(abs);
      return { state: "outside" };
    }
    if (st.size > MAX_TEXT_BYTES) return { state: "skipped" };
    return { state: "ok", text: readFileSync2(abs, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n") };
  } catch {
    return { state: "missing" };
  }
}
function readText(root, rel, opts) {
  const r = readTextState(root, rel, opts);
  return r.state === "ok" ? r.text : null;
}

// src/config.mjs
var CONFIG_FILE = ".agent-setup.json";
var DEFAULTS = {
  standardVersion: "0.1",
  class: null,
  budgets: { S: 2e3, M: 3500, L: 5e3, XL: 6e3 },
  lazyCharWarn: 3e4,
  contextWindow: 1e6,
  truncationLimit: 15e4,
  truncationLimit200k: 4e4,
  claudeMdLineWarn: 200,
  hookOutputWarn: 2e3,
  skillDescWarn: 400,
  startDirs: null,
  adrDirs: [],
  rulesIndex: "docs/rules/INDEX.md",
  registries: [],
  locales: ["en", "uk"],
  ignore: [],
  checks: {},
  verdicts: [],
  cost: {
    model: "claude-opus-5-5",
    developers: 10,
    sessionsPerDevDay: 6,
    turnsPerSession: 40,
    workDaysPerMonth: 21,
    cacheExpiriesPerSession: 2,
    prices: {}
  },
  facts: {
    inheritDotClaudeFromAncestors: true,
    grepTriggersPathRules: false,
    globTriggersPathRules: false,
    startupFilesTruncated: false,
    ancestorImportsLoad: false,
    sharedSettingsApplyBelowRoot: false,
    sharedDenyApplyBelowRoot: false
  },
  // Where `facts` were measured: {claudeVersion, model, date}, written by `agent-setup verify --write`. null: the
  // defaults above, measured by agent-setup on Claude Code FACTS_VERSION.
  factsMeasured: null
};
var isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function clone(v) {
  return structuredClone(v);
}
function merge(base, over) {
  const out = clone(base);
  for (const [k, v] of Object.entries(over)) {
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? merge(out[k], v) : clone(v);
  }
  return out;
}
var ConfigError = class extends Error {
  constructor(reason) {
    super(`${CONFIG_FILE}: ${reason}`);
    this.name = "ConfigError";
    this.reason = reason;
  }
};
var NUMBER_KEYS = ["lazyCharWarn", "contextWindow", "truncationLimit", "truncationLimit200k", "claudeMdLineWarn", "hookOutputWarn", "skillDescWarn"];
var STRING_KEYS = ["standardVersion", "rulesIndex"];
var STRING_ARRAY_KEYS = ["adrDirs", "locales", "ignore"];
var ARRAY_KEYS = ["registries"];
var CLASSES = ["S", "M", "L", "XL"];
var CHECK_MODES = ["off", "warn", "enforce"];
var isNumber = (v) => typeof v === "number" && Number.isFinite(v);
var describe = (v) => v === null ? "null" : Array.isArray(v) ? "an array" : typeof v;
var PRICE_KEYS = ["input", "cacheWrite5m", "cacheRead"];
function pricesProblem(prices) {
  if (!isPlainObject(prices)) return `cost.prices must be an object, got ${describe(prices)}`;
  for (const [model, p] of Object.entries(prices)) {
    if (!isPlainObject(p)) return `cost.prices.${model} must be an object, got ${describe(p)}`;
    for (const [k, v] of Object.entries(p)) {
      if (!PRICE_KEYS.includes(k)) return `cost.prices.${model}.${k} is not a price key (use ${PRICE_KEYS.join(", ")})`;
      if (!(isNumber(v) && v >= 0)) return `cost.prices.${model}.${k} must be a number of 0 or more, got ${describe(v)}`;
    }
  }
  return null;
}
var SCANNER_IDS = new Set(CATALOG.filter((c) => c.kind === "det").map((c) => c.id));
function globVerdictProblem(v, i) {
  if (v.smell === void 0 && v.paths === void 0) return `verdicts[${i}] needs a fingerprint, or smell and paths`;
  if (v.smell === void 0 || v.paths === void 0) return `verdicts[${i}] needs both smell and paths for a verdict by path glob`;
  if (typeof v.smell !== "string" || !SCANNER_IDS.has(v.smell)) return `verdicts[${i}].smell must be a scanner finding id (PB0xx), got ${describe(v.smell)}`;
  if (DEFAULT_ENFORCE.includes(v.smell)) return `verdicts[${i}].smell: ${v.smell} is enforced by default (it loses or leaks instructions); keep it by fingerprint, one finding at a time`;
  const globs = typeof v.paths === "string" ? [v.paths] : v.paths;
  if (!Array.isArray(globs) || globs.length === 0 || globs.some((g) => typeof g !== "string" || g.trim() === "")) return `verdicts[${i}].paths must be a glob or a non-empty list of globs, got ${describe(v.paths)}`;
  if (typeof v.reason !== "string" || v.reason.trim() === "") return `verdicts[${i}].reason must say why the team keeps these findings`;
  return null;
}
function configProblem(user) {
  for (const k of NUMBER_KEYS) {
    if (k in user && !(isNumber(user[k]) && user[k] > 0)) return `${k} must be a positive number, got ${describe(user[k])}`;
  }
  for (const k of STRING_KEYS) {
    if (k in user && typeof user[k] !== "string") return `${k} must be a string, got ${describe(user[k])}`;
  }
  for (const k of STRING_ARRAY_KEYS) {
    if (!(k in user)) continue;
    if (!Array.isArray(user[k])) return `${k} must be an array, got ${describe(user[k])}`;
    const i = user[k].findIndex((x) => typeof x !== "string");
    if (i !== -1) return `${k}[${i}] must be a string, got ${describe(user[k][i])}`;
  }
  for (const k of ARRAY_KEYS) if (k in user && !Array.isArray(user[k])) return `${k} must be an array, got ${describe(user[k])}`;
  if ("class" in user && user.class !== null && !CLASSES.includes(user.class)) return `class must be one of S, M, L, XL or null`;
  if ("startDirs" in user && user.startDirs !== null) {
    if (!Array.isArray(user.startDirs)) return `startDirs must be an array or null, got ${describe(user.startDirs)}`;
    const i = user.startDirs.findIndex((x) => typeof x !== "string");
    if (i !== -1) return `startDirs[${i}] must be a string, got ${describe(user.startDirs[i])}`;
  }
  if ("budgets" in user) {
    if (!isPlainObject(user.budgets)) return `budgets must be an object, got ${describe(user.budgets)}`;
    for (const [k, v] of Object.entries(user.budgets)) if (!(isNumber(v) && v > 0)) return `budgets.${k} must be a positive number, got ${describe(v)}`;
  }
  if ("checks" in user) {
    if (!isPlainObject(user.checks)) return `checks must be an object, got ${describe(user.checks)}`;
    for (const [k, v] of Object.entries(user.checks)) if (!CHECK_MODES.includes(v)) return `checks.${k} must be "off", "warn" or "enforce"`;
  }
  if ("verdicts" in user) {
    if (!Array.isArray(user.verdicts)) return `verdicts must be an array, got ${describe(user.verdicts)}`;
    for (let i = 0; i < user.verdicts.length; i++) {
      const v = user.verdicts[i];
      if (!isPlainObject(v)) return `verdicts[${i}] must be an object, got ${describe(v)}`;
      if (v.fingerprint === void 0 || v.smell !== void 0 || v.paths !== void 0) {
        const problem = globVerdictProblem(v, i);
        if (problem) return problem;
      }
      if (v.fingerprint !== void 0 && typeof v.fingerprint !== "string") return `verdicts[${i}].fingerprint must be a string`;
      if (typeof v.decision !== "string") return `verdicts[${i}].decision must be a string`;
    }
  }
  if ("cost" in user) {
    if (!isPlainObject(user.cost)) return `cost must be an object, got ${describe(user.cost)}`;
    for (const [k, v] of Object.entries(user.cost)) {
      if (k === "model") {
        if (typeof v !== "string") return `cost.model must be a string, got ${describe(v)}`;
      } else if (k === "prices") {
        const problem = pricesProblem(v);
        if (problem) return problem;
      } else if (!(isNumber(v) && v >= 0)) return `cost.${k} must be a number, got ${describe(v)}`;
    }
  }
  if ("facts" in user) {
    if (!isPlainObject(user.facts)) return `facts must be an object, got ${describe(user.facts)}`;
    for (const [k, v] of Object.entries(user.facts)) if (typeof v !== "boolean") return `facts.${k} must be true or false, got ${describe(v)}`;
  }
  if ("factsMeasured" in user && user.factsMeasured !== null) {
    if (!isPlainObject(user.factsMeasured)) return `factsMeasured must be an object or null, got ${describe(user.factsMeasured)}`;
    for (const k of ["claudeVersion", "model", "date"]) {
      if (k in user.factsMeasured && typeof user.factsMeasured[k] !== "string") return `factsMeasured.${k} must be a string, got ${describe(user.factsMeasured[k])}`;
    }
  }
  return null;
}
function loadConfig(root) {
  const text2 = readText(root, CONFIG_FILE);
  if (text2 === null) return clone(DEFAULTS);
  let user;
  try {
    user = JSON.parse(text2);
  } catch (e) {
    throw new ConfigError(`invalid JSON (${e.message})`);
  }
  if (!isPlainObject(user)) throw new ConfigError("must be a JSON object");
  const problem = configProblem(user);
  if (problem) throw new ConfigError(problem);
  const cfg = merge(DEFAULTS, user);
  if (user.contextWindow !== void 0 && user.truncationLimit === void 0 && cfg.contextWindow <= 2e5) {
    cfg.truncationLimit = cfg.truncationLimit200k;
  }
  return cfg;
}

// src/check.mjs
import { lstatSync as lstatSync2, mkdirSync, writeFileSync } from "node:fs";
import { dirname as dirname2, join as join10, resolve as resolve4 } from "node:path";

// src/maturity.mjs
import { existsSync as existsSync3, readdirSync as readdirSync3, statSync as statSync4 } from "node:fs";
import { join as join5 } from "node:path";

// src/paths.mjs
var EXCLUDED_DIRS = /* @__PURE__ */ new Set(["node_modules", "vendor", "dist", "build", ".git", ".agent-setup"]);
var isExcluded = (rel) => rel.split("/").some((s) => EXCLUDED_DIRS.has(s));
var TEMPLATE_DIR = /^(?:_?templates?|skeletons?|scaffold(?:s|ing)?|blueprints?|boilerplates?)$/i;
var isTemplatePath = (rel) => rel.split("/").slice(0, -1).some((s) => TEMPLATE_DIR.test(s));
var dirOf = (rel) => rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
var showDir = (d) => d === "" ? "." : d;
var joinPath = (dir, name) => dir ? `${dir}/${name}` : name;
function chainOf(dir) {
  const out = [""];
  let cur = "";
  for (const part of dir ? dir.split("/") : []) {
    cur = joinPath(cur, part);
    out.push(cur);
  }
  return out;
}
var chainUp = (dir) => chainOf(dir).reverse();
function areaOf(rel) {
  const d = dirOf(rel);
  return d === ".claude" ? "" : d.endsWith("/.claude") ? d.slice(0, -"/.claude".length) : d;
}

// src/settings.mjs
import { execFileSync as execFileSync2, spawnSync as spawnSync2 } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync as existsSync2, realpathSync as realpathSync2, statSync as statSync3 } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { isAbsolute as isAbsolute3, join as join4, relative as relative3, resolve as resolve2 } from "node:path";

// src/globs.mjs
var MIXED_EXTENSIONS = /* @__PURE__ */ new Set(["vue", "svelte", "astro", "tsx", "jsx", "html", "cshtml", "razor", "php", "erb", "cs"]);
function normalize(path) {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}
function globToRegExp(glob) {
  const g = normalize(glob);
  let re = "";
  let braceDepth = 0;
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*") {
      if (g[i + 1] === "*") {
        i++;
        if (g[i + 1] === "/") {
          i++;
          re += "(?:[^/]+/)*";
        } else {
          re += ".*";
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else if (c === "{") {
      braceDepth++;
      re += "(?:";
    } else if (c === "}" && braceDepth > 0) {
      braceDepth--;
      re += ")";
    } else if (c === "," && braceDepth > 0) {
      re += "|";
    } else if (c === "[") {
      const close = g.indexOf("]", i + 2);
      if (close === -1) {
        re += "\\[";
      } else {
        let cls = g.slice(i + 1, close);
        if (cls[0] === "!") cls = `^${cls.slice(1)}`;
        re += `[${cls.replace(/\\/g, "\\\\")}]`;
        i = close;
      }
    } else {
      re += c.replace(/[.+^$()|\\\]}]/g, "\\$&");
    }
  }
  while (braceDepth-- > 0) re += ")";
  return new RegExp(`^${re}$`);
}
function matchesAny(rel, globs) {
  const path = normalize(rel);
  return (globs ?? []).some((g) => globToRegExp(g).test(path));
}
function isMixedConcern(glob) {
  const last = normalize(glob).split("/").pop();
  const m = /^\*\.([A-Za-z0-9]+)$/.exec(last);
  return m !== null && MIXED_EXTENSIONS.has(m[1].toLowerCase());
}
function ignoreMatcher(patterns) {
  const compiled = (patterns ?? []).map((g) => {
    const n = normalize(g);
    return n.endsWith("/") ? { prefix: n } : { re: globToRegExp(n) };
  });
  return (rel) => {
    const path = normalize(rel);
    return compiled.some((p) => p.prefix ? `${path}/`.startsWith(p.prefix) : p.re.test(path));
  };
}

// src/loadmodel.mjs
import { readdirSync as readdirSync2, statSync as statSync2 } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute as isAbsolute2, join as join3, relative as relative2, resolve, sep as sep2 } from "node:path";

// src/tokens.mjs
var CYRILLIC = new RegExp("\\p{Script=Cyrillic}", "u");
function charCount(text2) {
  let n = 0;
  for (const _ of text2) n++;
  return n;
}
function estimateTokens(text2) {
  let cyrillic = 0;
  let other = 0;
  for (const ch of text2) {
    if (CYRILLIC.test(ch)) cyrillic++;
    else other++;
  }
  return Math.ceil((14 * cyrillic + 10 * other) / 35);
}

// src/frontmatter.mjs
var KEY = /^([A-Za-z0-9_.-]+):(?:\s+(.*)|\s*)$/;
var BLOCK_HEADER = /^[>|](?:[1-9][+-]?|[+-][1-9]?)?(?:\s+#.*)?$/;
function fail(error, body) {
  return { data: null, body, error };
}
function commentStart(s) {
  let quote2 = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote2) {
      if (c === "\\" && quote2 === '"') i++;
      else if (c === quote2) quote2 = null;
    } else if (c === '"' || c === "'") {
      if (i === 0 || /[\s,[]/.test(s[i - 1])) quote2 = c;
    } else if (c === "#" && (i === 0 || /\s/.test(s[i - 1]))) {
      return i;
    }
  }
  return -1;
}
function quoteEnd(s) {
  const q = s[0];
  for (let i = 1; i < s.length; i++) {
    if (q === '"' && s[i] === "\\") i++;
    else if (s[i] === q) {
      if (q === "'" && s[i + 1] === "'") i++;
      else return i;
    }
  }
  return -1;
}
function foldLines(first, rest) {
  let out = first.trimEnd();
  let blanks = 0;
  for (const line of rest) {
    const t = line.trim();
    if (t === "") {
      blanks++;
      continue;
    }
    out += (blanks ? "\n".repeat(blanks) : " ") + t;
    blanks = 0;
  }
  return out;
}
function unquote(s) {
  const q = s[0];
  let i = 1;
  for (; i < s.length; i++) {
    if (q === '"' && s[i] === "\\") i++;
    else if (s[i] === q) {
      if (q === "'" && s[i + 1] === "'") i++;
      else break;
    }
  }
  if (i >= s.length) throw new Error("unterminated quoted string");
  const tail = s.slice(i + 1).trim();
  if (tail !== "" && !tail.startsWith("#")) throw new Error("unexpected text after closing quote");
  const inner = s.slice(1, i);
  if (q === "'") return inner.replace(/''/g, "'");
  return inner.replace(/\\(["\\/nrt])/g, (_, ch) => ({ n: "\n", r: "\r", t: "	" })[ch] ?? ch);
}
function scalar(raw) {
  const s = raw.trim();
  if (s === "") return null;
  if (s[0] === '"' || s[0] === "'") return unquote(s);
  const cut = commentStart(s);
  const v = (cut === -1 ? s : s.slice(0, cut)).trim();
  if (v === "" || v === "~" || v === "null") return null;
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}
function splitFlow(inner) {
  const parts = [];
  let depth = 0;
  let quote2 = null;
  let cur = "";
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (quote2) {
      cur += c;
      if (c === "\\" && quote2 === '"') cur += inner[++i] ?? "";
      else if (c === quote2) quote2 = null;
    } else if ((c === '"' || c === "'") && cur.trim() === "") {
      quote2 = c;
      cur += c;
    } else if (c === "{" || c === "[") {
      depth++;
      cur += c;
    } else if (c === "}" || c === "]") {
      depth--;
      cur += c;
    } else if (c === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  if (quote2 || depth !== 0) throw new Error("unbalanced flow list");
  parts.push(cur);
  return parts;
}
function gatherFlow(first, more) {
  let depth = 0;
  let quote2 = null;
  let text2 = "";
  let used = -1;
  let line = first;
  for (; ; ) {
    used++;
    let kept = line;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote2) {
        if (c === "\\" && quote2 === '"') i++;
        else if (c === quote2) quote2 = null;
      } else if (c === '"' || c === "'") {
        if (i === 0 || /[\s,[{]/.test(line[i - 1])) quote2 = c;
      } else if (c === "[" || c === "{") {
        depth++;
      } else if (c === "]" || c === "}") {
        depth--;
      } else if (c === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
        kept = line.slice(0, i);
        break;
      }
    }
    text2 += (text2 === "" ? "" : " ") + kept.trim();
    if (depth <= 0 && !quote2) return { text: text2, used };
    if (used >= more.length) return { text: text2, used: more.length };
    line = more[used];
  }
}
function flowList(value) {
  let s = value.trim();
  const cut = commentStart(s);
  if (cut !== -1) s = s.slice(0, cut).trim();
  if (s[s.length - 1] !== "]") throw new Error('flow list is not closed with "]"');
  const inner = s.slice(1, -1);
  if (inner.trim() === "") return [];
  return splitFlow(inner).map((p) => p.trim()).filter((p, i, all) => p !== "" || i < all.length - 1).map(scalar);
}
function blockScalar(header, lines) {
  const style = header[0];
  const chomp = header.includes("-") ? "strip" : header.includes("+") ? "keep" : "clip";
  const explicit = /[1-9]/.exec(header);
  let used = 0;
  while (used < lines.length && (lines[used].trim() === "" || /^\s/.test(lines[used]))) used++;
  const block = lines.slice(0, used);
  const firstText = block.find((l) => l.trim() !== "");
  const indent = explicit ? Number(explicit[0]) : firstText ? /^ */.exec(firstText)[0].length : 0;
  const rows = block.map((l) => l.trim() === "" ? "" : l.slice(Math.min(indent, /^ */.exec(l)[0].length)));
  while (rows.length && rows[rows.length - 1] === "") rows.pop();
  let text2;
  if (style === "|") {
    text2 = rows.join("\n");
  } else {
    text2 = "";
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (i === 0) {
        text2 = row;
      } else if (row === "") {
        text2 += "\n";
      } else if (rows[i - 1] === "") {
        text2 += row;
      } else if (/^\s/.test(row) || /^\s/.test(rows[i - 1])) {
        text2 += `
${row}`;
      } else {
        text2 += ` ${row}`;
      }
    }
  }
  if (chomp === "clip" && text2 !== "") text2 += "\n";
  if (chomp === "keep") text2 += "\n";
  return { value: text2, used };
}
function parseFrontmatter(input) {
  const text2 = input.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const lines = text2.split("\n");
  if (lines[0].trimEnd() !== "---") return { data: null, body: text2, error: null };
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trimEnd() === "---") {
      end = i;
      break;
    }
  }
  if (end === -1) return fail('frontmatter is not closed with "---"', text2);
  const body = lines.slice(end + 1).join("\n");
  const fm = lines.slice(1, end);
  const data = {};
  for (let i = 0; i < fm.length; i++) {
    const line = fm[i];
    const lineNo = i + 2;
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    if (/^\s/.test(line)) return fail(`line ${lineNo}: unexpected indentation`, body);
    const m = KEY.exec(line);
    if (!m) return fail(`line ${lineNo}: expected "key: value"`, body);
    const key = m[1];
    const rest = (m[2] ?? "").trim();
    try {
      if (BLOCK_HEADER.test(rest)) {
        const { value, used } = blockScalar(rest.split(/\s/)[0], fm.slice(i + 1));
        data[key] = value;
        i += used;
      } else if (rest === "" || rest[0] === "#") {
        let j = i + 1;
        while (j < fm.length && (fm[j].trim() === "" || fm[j].trim().startsWith("#"))) j++;
        const next = fm[j];
        if (next !== void 0 && /^\s*-(\s|$)/.test(next)) {
          const items = [];
          for (; j < fm.length; j++) {
            const l = fm[j];
            if (l.trim() === "" || l.trim().startsWith("#")) continue;
            const item = /^\s*-(?:\s+(.*))?$/.exec(l);
            if (!item) break;
            items.push(scalar(item[1] ?? ""));
          }
          data[key] = items;
          i = j - 1;
        } else if (next !== void 0 && /^\s+\S/.test(next)) {
          let k = i + 1;
          while (k < fm.length && (fm[k].trim() === "" || /^\s/.test(fm[k]))) k++;
          data[key] = null;
          i = k - 1;
        } else {
          data[key] = null;
        }
      } else if (rest[0] === "[") {
        const { text: flow, used } = gatherFlow(rest, fm.slice(i + 1));
        data[key] = flowList(flow);
        i += used;
      } else if (rest[0] === '"' || rest[0] === "'") {
        let used = 0;
        let value = rest;
        while (quoteEnd(value) === -1 && i + 1 + used < fm.length) {
          used++;
          value = foldLines(rest, fm.slice(i + 1, i + 1 + used));
        }
        data[key] = unquote(value);
        i += used;
      } else {
        const more = [];
        while (i + 1 + more.length < fm.length && /^\s+\S/.test(fm[i + 1 + more.length]) && !fm[i + 1 + more.length].trim().startsWith("#")) {
          more.push(fm[i + 1 + more.length]);
        }
        data[key] = scalar(more.length ? foldLines(rest, more) : rest);
        i += more.length;
      }
    } catch (e) {
      return fail(`line ${lineNo}: ${key}: ${e.message}`, body);
    }
  }
  return { data, body, error: null };
}

// src/loadmodel.mjs
var MAX_HOPS = 4;
var RULES_DIR = ".claude/rules";
var RULES_DEPTH = 5;
var FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
var IMPORT = /(?<![^\s(["'])@([^\s()[\]]+)/g;
function extractImports(text2) {
  const out = [];
  let fence = null;
  const lines = text2.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len && f[2].trim() === "") fence = null;
      continue;
    }
    if (f && !(f[1][0] === "`" && f[2].includes("`"))) {
      fence = { char: f[1][0], len: f[1].length };
      continue;
    }
    const visible = line.replace(/(`+)(.+?)\1(?!`)/g, (m) => " ".repeat(m.length));
    for (const m of visible.matchAll(IMPORT)) {
      const target = m[1].replace(/[.,;:!?)\]}>"'`]+$/, "");
      if (target !== "" && /[/.]/.test(target)) out.push({ target, line: i + 1 });
    }
  }
  return out;
}
var toPosix = (p) => p.split(sep2).join("/");
function normDir(dir) {
  const d = String(dir ?? "").replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
  return d === "." ? "" : d;
}
function lineCount(text2) {
  return text2 === "" ? 0 : text2.replace(/\n$/, "").split("\n").length;
}
function stripHtmlCommentsMapped(text2) {
  const lines = text2.split("\n");
  const out = [];
  const lineMap = [];
  const keep = (i) => {
    out.push(lines[i]);
    lineMap.push(i + 1);
  };
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len && f[2].trim() === "") fence = null;
      keep(i);
      continue;
    }
    if (f && !(f[1][0] === "`" && f[2].includes("`"))) {
      fence = { char: f[1][0], len: f[1].length };
      keep(i);
      continue;
    }
    if (/^ {0,3}<!--/.test(line)) {
      let end = -1;
      for (let j = i; j < lines.length; j++) {
        const from = j === i ? line.indexOf("<!--") + 4 : 0;
        const k = lines[j].indexOf("-->", from);
        if (k !== -1) {
          if (lines[j].slice(k + 3).trim() === "") end = j;
          break;
        }
      }
      if (end !== -1) {
        i = end;
        continue;
      }
    }
    keep(i);
  }
  return { text: out.join("\n"), lineMap };
}
function stripHtmlComments(text2) {
  return stripHtmlCommentsMapped(text2).text;
}
function readAbs(abs, within) {
  return readTextState(dirname(abs), basename(abs), { within });
}
function loaded(path, { reason, status = "ok", personal = false, text: text2 = "", disk = text2, importedBy, hop, skipReason }) {
  const f = {
    path,
    reason,
    chars: charCount(text2),
    diskChars: charCount(disk),
    tokens: estimateTokens(text2),
    lines: lineCount(text2),
    personal,
    status
  };
  if (importedBy !== void 0) f.importedBy = importedBy;
  if (hop !== void 0) f.hop = hop;
  if (skipReason !== void 0) f.skipReason = skipReason;
  return f;
}
var tooLarge = (path, opts) => loaded(path, { ...opts, status: "skipped", skipReason: "too-large" });
var linkedOutside = (path, opts) => loaded(path, { ...opts, status: "skipped", skipReason: "outside-link" });
function resolveTarget(root, parentRel, target, home) {
  if (target.startsWith("~/")) return { kind: "personal", abs: join3(home, target.slice(2)), path: target };
  const abs = isAbsolute2(target) ? target : resolve(root, dirname(parentRel), target);
  const rel = toPosix(relative2(root, abs));
  const external = rel === ".." || rel.startsWith("../") || isAbsolute2(rel);
  return { kind: external ? "external" : "repo", abs, path: rel };
}
var looksLikePath = (target) => /^(\.{1,2}\/|~\/|\/)/.test(target) || (target.includes("/") ? /\.[A-Za-z0-9]{1,8}$/ : /\.(md|mdx|txt|json|ya?ml)$/i).test(target);
function expandImports(root, parents, seen, ctx, out, texts) {
  const home = ctx.home ?? homedir();
  const queue = parents.map((p) => ({ ...p, hop: 0 }));
  for (let q = 0; q < queue.length; q++) {
    const parent = queue[q];
    const hop = parent.hop + 1;
    for (const { target } of extractImports(parent.text)) {
      const r = resolveTarget(root, parent.path, target, home);
      if (seen.has(r.path)) continue;
      const res = readAbs(r.abs, r.kind === "repo" ? root : null);
      const meta = { reason: "import", importedBy: parent.path, hop };
      if (res.state === "missing" && r.kind === "repo" && !looksLikePath(target)) continue;
      seen.add(r.path);
      if (r.kind !== "repo") {
        const personal = r.kind === "personal";
        if (res.state === "skipped") out.push(tooLarge(r.path, { ...meta, personal }));
        else {
          const text2 = res.state === "ok" ? stripHtmlComments(res.text) : "";
          out.push(loaded(r.path, { ...meta, personal, status: r.kind, text: text2, disk: res.state === "ok" ? res.text : "" }));
        }
      } else if (res.state === "outside") {
        out.push(linkedOutside(r.path, meta));
      } else if (res.state === "missing") {
        out.push(loaded(r.path, { ...meta, status: "missing" }));
      } else if (hop > MAX_HOPS) {
        out.push(loaded(r.path, { ...meta, status: "skipped", skipReason: "max-hops" }));
      } else if (res.state === "skipped") {
        out.push(tooLarge(r.path, meta));
      } else {
        const { text: text2, lineMap } = stripHtmlCommentsMapped(res.text);
        out.push(loaded(r.path, { ...meta, text: text2, disk: res.text }));
        texts?.set(r.path, { text: text2, lineMap });
        queue.push({ path: r.path, text: text2, hop });
      }
    }
  }
}
function walkRules(abs, rel, depth, out) {
  let entries;
  try {
    entries = readdirSync2(abs, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  for (const e of entries) {
    const childAbs = join3(abs, e.name);
    const childRel = `${rel}/${e.name}`;
    let isDir = e.isDirectory();
    let isFile = e.isFile();
    if (e.isSymbolicLink()) {
      try {
        const st = statSync2(childAbs);
        isDir = st.isDirectory();
        isFile = st.isFile();
      } catch {
        continue;
      }
    }
    if (isDir) {
      if (depth < RULES_DEPTH) walkRules(childAbs, childRel, depth + 1, out);
    } else if (isFile && e.name.endsWith(".md")) {
      out.push(childRel);
    }
  }
}
function splitGlobs(value) {
  const parts = [];
  let depth = 0;
  let cur = "";
  for (const c of value) {
    if (c === "{") depth++;
    else if (c === "}") depth = Math.max(0, depth - 1);
    if (c === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}
function ruleGlobs(data) {
  const v = data?.paths;
  let list3 = null;
  if (Array.isArray(v)) list3 = v.filter((x) => x !== null && x !== "").map(String);
  else if (typeof v === "string") list3 = splitGlobs(v);
  return list3 && list3.length > 0 ? list3 : null;
}
function readRules(root, dir, { within = root } = {}) {
  const rels = [];
  walkRules(join3(root, joinPath(dir, RULES_DIR)), joinPath(dir, RULES_DIR), 0, rels);
  const rules = [];
  for (const rel of rels) {
    const res = readAbs(join3(root, rel), within);
    if (res.state === "missing" || res.state === "outside") continue;
    if (res.state === "skipped") {
      rules.push({ rel, skipped: true });
      continue;
    }
    const fm = parseFrontmatter(res.text);
    const globs = fm.error ? null : ruleGlobs(fm.data);
    rules.push({ rel, text: res.text, body: stripHtmlComments(fm.error ? res.text : fm.body), error: fm.error, globs });
  }
  return rules;
}
function ruleDirs(dir, ctx) {
  return ctx.config.facts.inheritDotClaudeFromAncestors ? chainOf(dir) : [dir];
}
var MEMORY_FILES = [
  ["CLAUDE.md", "ancestor", false],
  [".claude/CLAUDE.md", "ancestor", false],
  ["CLAUDE.local.md", "personal", true]
];
function loadMemoryFiles(root, d, { out, seen, parents, texts, follow }) {
  for (const [name, reason, personal] of MEMORY_FILES) {
    const rel = joinPath(d, name);
    const res = readAbs(join3(root, rel), root);
    if (res.state === "missing") continue;
    seen.add(rel);
    if (res.state === "skipped" || res.state === "outside") {
      out.push((res.state === "skipped" ? tooLarge : linkedOutside)(rel, { reason, personal }));
      continue;
    }
    const { text: text2, lineMap } = stripHtmlCommentsMapped(res.text);
    out.push(loaded(rel, { reason, personal, status: personal ? "personal" : "ok", text: text2, disk: res.text }));
    texts?.set(rel, { text: text2, lineMap });
    if (follow) parents.push({ path: rel, text: text2 });
  }
}
function startupSet(root, startDir, ctx) {
  const dir = normDir(startDir);
  const facts = ctx.config.facts;
  const importsLoad = (d) => d === dir || facts.ancestorImportsLoad;
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const parents = [];
  for (const d of chainOf(dir)) loadMemoryFiles(root, d, { out, seen, parents, texts: null, follow: importsLoad(d) });
  for (const d of ruleDirs(dir, ctx)) {
    for (const rule of readRules(root, d)) {
      if (rule.skipped) {
        seen.add(rule.rel);
        out.push(tooLarge(rule.rel, { reason: "rule" }));
      } else if (rule.globs === null) {
        seen.add(rule.rel);
        out.push(loaded(rule.rel, { reason: "rule", text: rule.body, disk: rule.text }));
        if (importsLoad(d)) parents.push({ path: rule.rel, text: rule.body });
      }
    }
  }
  expandImports(root, parents, seen, ctx, out, null);
  return out;
}
function trackedList(files) {
  return [...files.git ? files.tracked : files.all];
}
function literalDirPrefix(glob) {
  const segs = glob.replace(/\\/g, "/").replace(/^\.\//, "").split("/");
  const out = [];
  for (let i = 0; i < segs.length - 1; i++) {
    if (/[*?[\]{}]/.test(segs[i])) break;
    out.push(segs[i]);
  }
  return out;
}
function commonPrefix(globs) {
  const all = globs.map(literalDirPrefix);
  const first = all[0] ?? [];
  let n = 0;
  while (n < first.length && all.every((p) => p[n] === first[n])) n++;
  return first.slice(0, n).join("/");
}
function pathRules(root, startDir, ctx) {
  const dir = normDir(startDir);
  const tracked = trackedList(ctx.files);
  const out = [];
  for (const d of ruleDirs(dir, ctx)) {
    const scope = d === "" ? tracked : tracked.filter((f) => f.startsWith(`${d}/`)).map((f) => f.slice(d.length + 1));
    for (const rule of readRules(root, d)) {
      if (rule.skipped) continue;
      const base = { path: rule.rel, chars: charCount(rule.body), tokens: estimateTokens(rule.body) };
      if (rule.error) {
        out.push({ ...base, globs: [], matchCount: 0, matchShare: 0, mixedConcern: false, parseError: rule.error });
      } else if (rule.globs !== null) {
        const res = rule.globs.map(globToRegExp);
        const matchCount = scope.filter((f) => res.some((re) => re.test(f))).length;
        const prefix = commonPrefix(rule.globs);
        const under = prefix === "" ? scope.length : scope.filter((f) => f.startsWith(`${prefix}/`)).length;
        out.push({
          ...base,
          globs: rule.globs,
          matchCount,
          matchShare: under === 0 ? 0 : matchCount / under,
          mixedConcern: rule.globs.some(isMixedConcern),
          parseError: null
        });
      }
    }
  }
  return out;
}
function truncation(text2, limit, safety3 = []) {
  const total = charCount(text2);
  if (total <= limit) return null;
  const parts = text2.split("\n");
  const endsWithNewline = parts[parts.length - 1] === "";
  if (endsWithNewline) parts.pop();
  let used = 0;
  let cut = 0;
  for (; cut < parts.length; cut++) {
    const len = charCount(parts[cut]) + (cut < parts.length - 1 || endsWithNewline ? 1 : 0);
    if (used + len > limit) break;
    used += len;
  }
  if (cut === 0) {
    cut = 1;
    used = limit;
  }
  const patterns = safety3.map((re) => re.global || re.sticky ? new RegExp(re.source, re.flags.replace(/[gy]/g, "")) : re);
  const lostSafetyHits = [];
  for (let i = cut; i < parts.length; i++) {
    for (const re of patterns) {
      const m = re.exec(parts[i]);
      if (m) lostSafetyHits.push({ line: i + 1, word: m[0] });
    }
  }
  return { cutLine: cut, lostChars: total - used, lostSafetyHits };
}
function lazyAreas(root, startDir, ctx) {
  const dir = normDir(startDir);
  const cfg = ctx.config;
  const safety3 = ctx.loc?.safety ?? [];
  const below2 = (d) => d !== "" && d !== dir && (dir === "" || d.startsWith(`${dir}/`));
  const dirs = /* @__PURE__ */ new Set();
  for (const f of ctx.files.all) {
    if (basename(f) === "CLAUDE.md") {
      const area = areaOf(f);
      if (below2(area)) dirs.add(area);
    }
    if (ctx.listSkills) {
      const m = /^(.+?)\/\.claude\/skills\//.exec(f);
      if (m && below2(m[1])) dirs.add(m[1]);
    }
  }
  const limits = [{ limit: cfg.truncationLimit, window: cfg.contextWindow <= 2e5 ? "200K" : "1M" }];
  if (cfg.truncationLimit200k < cfg.truncationLimit) limits.push({ limit: cfg.truncationLimit200k, window: "200K" });
  const atStartup = startupSet(root, dir, ctx).map((f) => f.path);
  const areas = [];
  for (const d of [...dirs].sort()) {
    const files = [];
    const texts = /* @__PURE__ */ new Map();
    const seen = new Set(atStartup);
    const parents = [];
    loadMemoryFiles(root, d, { out: files, seen, parents, texts, follow: true });
    expandImports(root, parents, seen, ctx, files, texts);
    for (const s of ctx.listSkills ? ctx.listSkills(root, d) : []) {
      if (!s.modelInvocable) continue;
      files.push({ path: s.path, reason: "skill-listing", chars: s.descChars, diskChars: s.descChars, tokens: s.tokens, lines: 1, personal: false, status: "ok" });
    }
    const cuts = [];
    for (const [path, { text: text2, lineMap }] of texts) {
      for (const { limit, window } of limits) {
        const t = truncation(text2, limit, safety3);
        if (!t) continue;
        t.cutLine = lineMap[t.cutLine - 1] ?? t.cutLine;
        for (const h of t.lostSafetyHits) h.line = lineMap[h.line - 1] ?? h.line;
        cuts.push({ path, t, window });
      }
    }
    areas.push({
      dir: d,
      files,
      chars: files.reduce((n, f) => n + f.chars, 0),
      tokens: files.reduce((n, f) => n + f.tokens, 0),
      truncation: cuts
    });
  }
  return areas;
}

// src/settings.mjs
var SETTINGS = ".claude/settings.json";
var SETTINGS_LOCAL = ".claude/settings.local.json";
function normDir2(dir) {
  const d = String(dir ?? "").replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
  return d === "." ? "" : d;
}
var at = (dir, name) => dir ? `${dir}/${name}` : name;
function readJson(root, rel) {
  const text2 = readText(root, rel);
  if (text2 === null) return { data: null, error: null };
  try {
    const data = JSON.parse(text2);
    if (data === null || typeof data !== "object" || Array.isArray(data)) return { data: null, error: "settings file is not a JSON object" };
    return { data, error: null };
  } catch (e) {
    const pos = /position (\d+)/.exec(String(e?.message));
    return { data: null, error: pos ? `invalid JSON at position ${pos[1]}` : "invalid JSON" };
  }
}
function isTracked(root, rel) {
  try {
    execFileSync2("git", ["ls-files", "--error-unmatch", "--", rel], { cwd: root, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
function readSettings(root, dir) {
  const d = normDir2(dir);
  const sharedPath = at(d, SETTINGS);
  const localPath = at(d, SETTINGS_LOCAL);
  const shared = readJson(root, sharedPath);
  const local = readJson(root, localPath);
  return {
    shared: shared.data,
    local: local.data,
    sharedPath,
    localPath,
    sharedError: shared.error,
    localError: local.error,
    localTracked: local.data !== null && isTracked(root, localPath)
  };
}
var SECRET_PATTERNS = [
  ["figma", /figd_[A-Za-z0-9_-]{20,}/g],
  ["github", /gh[pousr]_[A-Za-z0-9]{30,}/g],
  ["github-pat", /github_pat_[A-Za-z0-9_]{40,}/g],
  ["gitlab", /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{20,}/g],
  ["npm", /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36}(?![A-Za-z0-9])/g],
  ["google", /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g],
  ["stripe", /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g],
  ["sk", /(?<![A-Za-z0-9])sk-[A-Za-z0-9-_]{20,}/g],
  ["slack", /xox[abpr]-[A-Za-z0-9-]{10,}/g],
  ["slack-app", /(?<![A-Za-z0-9])xapp-[A-Za-z0-9-]{10,}/g],
  ["aws", /AKIA[0-9A-Z]{16}/g],
  ["jwt", /(?<![A-Za-z0-9_-])eyJ[\w-]+\.[\w-]+\.[\w-]+/g],
  ["bearer", /\b[Bb]earer\s+[A-Za-z0-9._~+/=-]{20,}/g],
  ["private-key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/g]
];
var maskToken = (kind, text2) => kind === "bearer" ? `${text2.slice(0, text2.search(/\s/))} …` : `${text2.slice(0, 4)}…`;
var ASSIGNMENT = /(?<![A-Za-z0-9])(?<key>(?:[A-Za-z0-9]+[_.-])*(?<name>password|passwd|pwd|pass|api[_-]?key|access[_-]?key|private[_-]?key|secret|token|credentials?)(?:[_-]?key)?["']?\s*[=:]\s*["']?)(?<value>[^\s"'`,;()]{8,})/gi;
var EXPLICIT_SECRET = /^(?:password|passwd|pwd|pass|secret|private[_-]?key|access[_-]?key|credentials?)$/i;
function secretValue(v, name) {
  if (/^[$<{%[]/.test(v) || v.includes("://") || /^(?:\.{0,2}\/|~\/)/.test(v) || /\.[A-Za-z]{1,5}$/.test(v)) return false;
  if (/^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/.test(v)) return false;
  if (/[0-9]/.test(v) && /[A-Za-z]/.test(v)) return true;
  return EXPLICIT_SECRET.test(name) && v.length >= 12;
}
var URL_PASSWORD = /(?<keep>\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)(?<value>[^\s/@]+)(?=@)/gi;
var CURL_USER = /(?<keep>\bcurl\b[^\n]*?\s(?:-u|--user)(?:\s+|=)["']?[^\s:"']+:)(?<value>[^\s"']+)/g;
var isReference = (v) => /^[$<{%]/.test(v);
function redactSecrets(str) {
  let out = String(str);
  for (const [kind, re] of SECRET_PATTERNS) out = out.replace(re, (m) => maskToken(kind, m));
  out = out.replace(ASSIGNMENT, (m, ...args) => {
    const { key, name, value } = args.at(-1);
    return secretValue(value, name) ? `${key}…` : m;
  });
  for (const re of [URL_PASSWORD, CURL_USER]) out = out.replace(re, (m, ...args) => isReference(args.at(-1).value) ? m : `${args.at(-1).keep}…`);
  return out;
}
var TOKEN_FRAGMENT = /(?<![A-Za-z0-9])(?:(?:gh[pousr]_|github_pat_|glpat-|AIza|[sr]k_(?:live|test)_|figd_|sk-|xox[abpr]-|xapp-|eyJ|AKIA)[A-Za-z0-9_-]{8,}|npm_[A-Za-z0-9]{30,})/g;
function redactSecretsStrict(str) {
  return redactSecrets(str).replace(TOKEN_FRAGMENT, (m) => `${m.slice(0, 4)}…`);
}
function findSecrets(value, where2 = "") {
  if (typeof value === "string") {
    const found = [];
    for (const [kind, re] of SECRET_PATTERNS) {
      for (const m of value.matchAll(re)) {
        found.push({ where: where2, kind, masked: maskToken(kind, m[0]), digest: createHash("sha256").update(m[0]).digest("hex").slice(0, 12) });
      }
    }
    return found;
  }
  if (Array.isArray(value)) return value.flatMap((v, i) => findSecrets(v, `${where2}[${i}]`));
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => findSecrets(v, where2 ? `${where2}.${k}` : k));
  }
  return [];
}
function parseRule(raw) {
  const m = /^([^(]+?)\s*(?:\(([\s\S]*)\))?$/.exec(String(raw).trim());
  return m ? { raw: String(raw), tool: m[1], spec: m[2] ?? null } : { raw: String(raw), tool: String(raw), spec: null };
}
var familyOf = (tool) => tool === "Write" ? "Edit" : tool;
var PATH_TOOLS = /* @__PURE__ */ new Set(["Read", "Edit", "Write", "MultiEdit", "NotebookEdit"]);
function specCovers(general, specific, pathTool) {
  if (general === specific) return true;
  if (pathTool) {
    if (general.endsWith("**") && !/[*?[{]/.test(general.slice(0, -2))) return specific.startsWith(general.slice(0, -2));
    return !/[*?[{]/.test(specific) && globToRegExp(general).test(specific);
  }
  if (general.endsWith(":*")) {
    const prefix = general.slice(0, -2);
    return specific === prefix || specific.startsWith(`${prefix} `) || specific.startsWith(`${prefix}:`);
  }
  if (general.endsWith("*") && !general.slice(0, -1).includes("*")) return specific.startsWith(general.slice(0, -1));
  return false;
}
function covers(g, s) {
  if (familyOf(g.tool) !== familyOf(s.tool)) return false;
  return g.spec === null || s.spec !== null && specCovers(g.spec, s.spec, PATH_TOOLS.has(g.tool));
}
var rulesOf = (settings, list3) => {
  const raw = settings?.permissions?.[list3];
  if (!Array.isArray(raw)) return [];
  const sources = settings?.sources?.[list3];
  const out = [];
  raw.forEach((r, i) => {
    if (typeof r === "string") out.push({ ...parseRule(r), source: sources?.[i] ?? null });
  });
  return out;
};
function mergePermissions(shared, local) {
  const permissions = { allow: [], ask: [], deny: [] };
  const sources = { allow: [], ask: [], deny: [] };
  for (const [source, settings] of [["shared", shared], ["local", local]]) {
    for (const list3 of Object.keys(permissions)) {
      for (const rule of Array.isArray(settings?.permissions?.[list3]) ? settings.permissions[list3] : []) {
        permissions[list3].push(rule);
        sources[list3].push(source);
      }
    }
  }
  return { permissions, sources };
}
var where = (list3, r) => r.source ? `${list3} (${r.source})` : list3;
function settingsGotchas(settings) {
  const out = [];
  const allow = rulesOf(settings, "allow");
  const ask = rulesOf(settings, "ask");
  const deny = rulesOf(settings, "deny");
  const q = (r) => `"${redactSecrets(r.raw)}"`;
  const gotcha = (kind, rule, detail) => out.push({ kind, rule: redactSecrets(rule), detail });
  for (const a of allow) {
    const d = deny.find((r) => covers(r, a));
    if (d) {
      gotcha("allow-shadowed-by-deny", a.raw, `${q(a)} in ${where("allow", a)} never applies: ${q(d)} in ${where("deny", d)} covers it (deny > ask > allow).`);
      continue;
    }
    const k = ask.find((r) => covers(r, a));
    if (k) {
      gotcha("allow-shadowed-by-ask", a.raw, `${q(a)} in ${where("allow", a)} never applies: ${q(k)} in ${where("ask", k)} covers it, so Claude Code still asks (deny > ask > allow).`);
    }
  }
  for (const [list3, rules] of [["allow", allow], ["ask", ask], ["deny", deny]]) {
    for (const w of rules.filter((r) => r.tool === "Write")) {
      const e = rules.find((r) => r.tool === "Edit" && covers(r, w) && r.source === w.source);
      if (e) {
        gotcha("edit-covers-write", w.raw, `${q(w)} in ${where(list3, w)} is redundant: ${q(e)} already applies to every built-in tool that edits files, Write included.`);
      }
    }
  }
  return out;
}
function hooksOf(settings) {
  const out = [];
  const hooks = settings?.hooks;
  if (hooks === null || typeof hooks !== "object" || Array.isArray(hooks)) return out;
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (group === null || typeof group !== "object" || !Array.isArray(group.hooks)) continue;
      for (const h of group.hooks) {
        if (h && typeof h.command === "string" && (h.type === void 0 || h.type === "command")) {
          const hook = { event, matcher: typeof group.matcher === "string" ? group.matcher : "", command: redactSecrets(h.command) };
          Object.defineProperty(hook, "rawCommand", { value: h.command, enumerable: false });
          out.push(hook);
        }
      }
    }
  }
  return out;
}
var CAT_FILE = /(?:^|[\s;&|(])cat\s+(?!<<)(?:-\S+\s+)*[^\s;&|<>]+/;
var BOUNDED = /(?:^|[|;&(])\s*(?:(?:head|tail)\b|cut\s+-c)/;
function unboundedOutputHooks(hooks) {
  const out = [];
  for (const h of hooks) {
    if (h.event !== "SessionStart" && h.event !== "UserPromptSubmit") continue;
    const command = h.rawCommand ?? h.command;
    if (CAT_FILE.test(command) && !BOUNDED.test(command)) {
      out.push({ command: redactSecrets(h.command), reason: `${h.event} runs \`cat\` on a file with no limit (head, tail or -c): every run puts the whole file into context.` });
    }
  }
  return out;
}
var startupMatches = (matcher) => {
  if (matcher === "" || matcher === "*") return true;
  try {
    return new RegExp(`^(?:${matcher})$`).test("startup");
  } catch {
    return false;
  }
};
function runSessionStartHooks(root, dir, { timeoutMs = 3e4 } = {}) {
  try {
    const absRoot = resolve2(root);
    const cwd = resolve2(absRoot, normDir2(dir));
    const back = relative3(absRoot, cwd);
    if (back.startsWith("..") || isAbsolute3(back)) return [];
    const s = readSettings(root, dir);
    const seen = /* @__PURE__ */ new Set();
    const hooks = [];
    for (const h of [...hooksOf(s.shared), ...hooksOf(s.local)]) {
      if (h.event !== "SessionStart" || !startupMatches(h.matcher) || seen.has(h.rawCommand)) continue;
      seen.add(h.rawCommand);
      hooks.push(h);
    }
    return hooks.map((h) => {
      const result = { command: h.command, outChars: 0, outTokens: 0, exitCode: null, timedOut: false, outputTruncated: false };
      try {
        const r = spawnSync2(h.rawCommand, {
          cwd,
          shell: true,
          detached: process.platform !== "win32",
          // own process group, so a timeout can kill the children too
          timeout: timeoutMs,
          killSignal: "SIGKILL",
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          maxBuffer: 16 * 1024 * 1024,
          windowsHide: true,
          env: { ...process.env, CLAUDE_PROJECT_DIR: absRoot }
        });
        const out = typeof r.stdout === "string" ? r.stdout : "";
        result.outChars = charCount(out);
        result.outTokens = estimateTokens(out);
        result.exitCode = r.status;
        result.timedOut = r.error?.code === "ETIMEDOUT" && r.status === null;
        result.outputTruncated = r.error?.code === "ENOBUFS";
        if ((result.timedOut || result.outputTruncated) && r.pid) killTree(r.pid);
      } catch {
      }
      return result;
    });
  } catch {
    return [];
  }
}
function killTree(pid) {
  try {
    if (process.platform === "win32") spawnSync2("taskkill", ["/T", "/F", "/PID", String(pid)], { stdio: "ignore", windowsHide: true });
    else process.kill(-pid, "SIGKILL");
  } catch {
  }
}
var MEMORY_MAX_LINES = 200;
var MEMORY_MAX_BYTES = 25 * 1024;
function capMemory(text2) {
  const lines = text2.replace(/\n$/, "").split("\n").slice(0, MEMORY_MAX_LINES);
  const kept = [];
  let bytes = 0;
  for (const line of lines) {
    bytes += Buffer.byteLength(line) + 1;
    if (bytes > MEMORY_MAX_BYTES) break;
    kept.push(line);
  }
  return kept.join("\n");
}
function memorySlugs(root) {
  const paths = /* @__PURE__ */ new Set([resolve2(root)]);
  try {
    paths.add(realpathSync2(root));
  } catch {
  }
  const slugs = /* @__PURE__ */ new Set();
  for (const p of paths) {
    for (const re of [/[/\\:.\s]/g, /[^A-Za-z0-9]/g]) {
      const slug = p.replace(re, "-");
      slugs.add(slug);
      slugs.add(slug.replace(/^-/, ""));
    }
  }
  return [...slugs];
}
function personalLayer(root, { home = homedir2() } = {}) {
  const out = [];
  const add = (path, text2, disk = text2) => out.push(loaded(path, { reason: "personal", personal: true, status: "personal", text: text2, disk }));
  const claudeMd = readText(home, ".claude/CLAUDE.md", { within: null });
  if (claudeMd !== null) add("~/.claude/CLAUDE.md", stripHtmlComments(claudeMd), claudeMd);
  for (const rule of readRules(home, "", { within: null })) {
    const path = `~/${rule.rel}`;
    if (rule.skipped) out.push(loaded(path, { reason: "personal", personal: true, status: "skipped", skipReason: "too-large" }));
    else if (rule.globs === null) add(path, rule.body, rule.text);
  }
  for (const slug of memorySlugs(root)) {
    const rel = `.claude/projects/${slug}/memory/MEMORY.md`;
    const abs = join4(home, rel);
    if (!existsSync2(abs) || !statSync3(abs).isFile()) continue;
    const full = readText(home, rel, { within: null });
    if (full === null) continue;
    add(`~/${rel}`, capMemory(full), full);
    break;
  }
  return out;
}

// src/adr.mjs
import { basename as basename2, posix } from "node:path";
var CANDIDATE_DIRS = ["docs/adr", "doc/adr", "docs/decisions", "docs/architecture/decisions", "adr"];
var INDEX_NAMES = ["readme.md", "index.md", "decisions.md"];
var EMBEDDED_MIN = 3;
var INDEX_SHARE = 0.5;
var REJECTED_ALTERNATIVES = /alternatives|options considered|considered options|rejected options|other options|альтернатив|розглянуті варіанти|варіанти/i;
var HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
var FENCE2 = /^\s{0,3}(`{3,}|~{3,})/;
var STATUS_LINE = /^\s*(?:[-*>]\s+)?(?:status|статус)\s*:\s*(.+?)\s*$/i;
var STATUS_HEADING = /^#{1,6}\s*(?:status|статус)\s*:?\s*$/i;
var EMPHASIS = /\*\*|__/g;
var BOLD_LABEL = /^\s*(?:[-*+]\s+)?(?:\*\*|__)(.+?)(?:\*\*|__)(.*)$/;
var normDir3 = (d) => String(d ?? "").trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
var adrId = (digits) => `ADR-${String(parseInt(digits, 10)).padStart(4, "0")}`;
function proseLines(text2, offset = 0) {
  const out = [];
  let fence = null;
  text2.split("\n").forEach((line, i) => {
    const f = FENCE2.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len && line.slice(f[0].length).trim() === "") fence = null;
      return;
    }
    if (f && !(f[1][0] === "`" && line.slice(f[0].length).includes("`"))) {
      fence = { char: f[1][0], len: f[1].length };
      return;
    }
    out.push({ n: i + 1 + offset, text: line });
  });
  return out;
}
function rawStatus(lines) {
  for (let i = 0; i < lines.length; i++) {
    const text2 = lines[i].text.replace(EMPHASIS, "");
    const m = STATUS_LINE.exec(text2);
    if (m) return m[1];
    if (STATUS_HEADING.test(text2)) {
      const under = [];
      for (let j = i + 1; j < lines.length && !HEADING.test(lines[j].text); j++) {
        const t = lines[j].text.replace(EMPHASIS, "").trim();
        if (t !== "") under.push(t);
      }
      return under.find((t) => /^(superseded|замінен|заміщен)/iu.test(t)) ?? under[0] ?? null;
    }
  }
  return null;
}
function normaliseStatus(raw) {
  if (raw === null) return null;
  const s = raw.toLowerCase().replace(/[`*_]/g, "").trim();
  if (new RegExp("^(rejected|відхилен\\p{L}*)", "u").test(s)) return "rejected";
  if (new RegExp("^(deprecated|застарі\\p{L}*|скасован\\p{L}*)", "u").test(s)) return "deprecated";
  if (new RegExp("^(proposed|запропонован\\p{L}*)", "u").test(s)) return "proposed";
  const LINK2 = "(?:adr[-\\s]?|\\[\\s*(?:adr[-\\s]?)?)?(\\d+)";
  const by = new RegExp(`\\b(?:superseded|replaced)\\s+by\\s+${LINK2}|(?:замінен\\p{L}*|заміщен\\p{L}*)\\s+(?:на\\s+|ким\\s+)?${LINK2}`, "u").exec(s);
  if (by) return `superseded by ${by[1] ?? by[2]}`;
  if (new RegExp("^(?:superseded|replaced|замінен\\p{L}*|заміщен\\p{L}*)(?:\\s+by\\b.*)?$", "u").test(s)) return "superseded";
  if (new RegExp("^(accepted|approved|прийнят\\p{L}*|затверджен\\p{L}*)", "u").test(s)) return "accepted";
  return s;
}
var isInactiveStatus = (status) => typeof status === "string" && /^(rejected|deprecated|superseded)/.test(status);
function hasRejectedAlternatives(lines) {
  return lines.some(({ text: text2 }) => {
    const h = HEADING.exec(text2);
    if (h && REJECTED_ALTERNATIVES.test(h[2])) return true;
    const b = BOLD_LABEL.exec(text2);
    if (b === null) return false;
    const rest = b[2].trim();
    return (rest === "" || rest.startsWith(":") || b[1].trimEnd().endsWith(":")) && REJECTED_ALTERNATIVES.test(b[1]);
  });
}
var cleanTitle = (s) => s.replace(/^[\s:.)\-–—]+/, "").replace(/^\d+[.)]\s+/, "").trim();
function recordFromFile(root, path, adrHeading) {
  const text2 = readText(root, path);
  if (text2 === null) return null;
  const fm = parseFrontmatter(text2);
  const offset = fm.data === null ? 0 : text2.split("\n").length - fm.body.split("\n").length;
  const lines = proseLines(fm.data === null ? text2 : fm.body, offset);
  const heading = lines.map((l) => ({ n: l.n, h: /^#\s+(.*?)\s*#*\s*$/.exec(l.text) })).find((x) => x.h);
  const name = basename2(path, ".md");
  if (/template/i.test(name)) return null;
  const isDated = /^\d{4}-\d{2}-\d{2}/.test(name);
  const titleNumber = /^(\d+)[.)]\s/.exec(heading?.h[1] ?? "")?.[1];
  let digits = titleNumber ?? (isDated ? void 0 : /^(?:adr[-_ ]?)?(\d{1,4})(?:[-_ .]|$)/i.exec(name)?.[1]);
  let title = heading ? heading.h[1] : name.replace(/^(?:adr[-_ ]?)?\d+[-_ ]*/i, "").replace(/[-_]+/g, " ");
  const inTitle = adrHeading.exec(heading ? `# ${heading.h[1]}` : "");
  if (inTitle) {
    digits ??= inTitle[1];
    title = inTitle[2];
  }
  if (digits === void 0) return null;
  const raw = fm.data !== null && typeof fm.data.status === "string" ? fm.data.status : rawStatus(lines);
  return {
    record: {
      id: adrId(digits),
      title: cleanTitle(title),
      status: normaliseStatus(raw),
      path,
      line: heading ? heading.n : 1,
      hasRejectedAlternatives: hasRejectedAlternatives(lines)
    },
    raw
  };
}
function recordsFromDocument(path, text2, adrHeading) {
  const lines = proseLines(text2);
  const starts = [];
  lines.forEach((l, idx) => {
    const m = adrHeading.exec(l.text);
    if (m) starts.push({ idx, level: /^#+/.exec(l.text)[0].length, digits: m[1], title: m[2] });
  });
  return starts.map((s) => {
    let end = lines.length;
    for (let j = s.idx + 1; j < lines.length; j++) {
      const h = HEADING.exec(lines[j].text);
      if (h && h[1].length <= s.level) {
        end = j;
        break;
      }
    }
    const section = lines.slice(s.idx + 1, end);
    const raw = rawStatus(section);
    return {
      record: {
        id: adrId(s.digits),
        title: cleanTitle(s.title),
        status: normaliseStatus(raw),
        path,
        line: lines[s.idx].n,
        hasRejectedAlternatives: hasRejectedAlternatives(section)
      },
      raw
    };
  });
}
function mentions(text2, record, byFile) {
  const n = parseInt(record.id.slice(4), 10);
  if (new RegExp(`\\bADR[-\\s]?0*${n}\\b`, "i").test(text2)) return true;
  return byFile && text2.includes(basename2(record.path));
}
function detectAdrs(root, files, config, loc) {
  const adrHeading = new RegExp(loc.adrHeading.source);
  const dirs = [];
  const addDir = (d) => {
    const n = normDir3(d);
    if (n !== "" && n !== "." && !dirs.includes(n)) dirs.push(n);
  };
  CANDIDATE_DIRS.forEach(addDir);
  const adrDirFile = readText(root, ".adr-dir");
  if (adrDirFile !== null) addDir(adrDirFile.split("\n")[0]);
  (config.adrDirs ?? []).forEach(addDir);
  const all = [...files.all].sort();
  const claimed = /* @__PURE__ */ new Set();
  const locations = [];
  const found = [];
  const dirOf2 = /* @__PURE__ */ new Map();
  for (const dir of dirs) {
    let any = false;
    for (const path of all) {
      if (claimed.has(path) || !path.startsWith(`${dir}/`) || !path.endsWith(".md")) continue;
      const r = recordFromFile(root, path, adrHeading);
      if (r === null) continue;
      claimed.add(path);
      found.push(r);
      dirOf2.set(path, dir);
      any = true;
    }
    if (any) locations.push(dir);
  }
  const embedded = [];
  for (const path of [...files.git ? files.tracked : files.all].sort()) {
    if (!path.endsWith(".md") || dirs.some((d) => path.startsWith(`${d}/`))) continue;
    const text2 = readText(root, path);
    if (text2 === null || !text2.includes("ADR")) continue;
    const here = recordsFromDocument(path, text2, adrHeading);
    if (here.length < EMBEDDED_MIN) continue;
    embedded.push({ path, count: here.length, chars: charCount(text2) });
    found.push(...here);
  }
  const records = found.map((f) => f.record);
  const statusVocab = [...new Set(found.map((f) => f.raw).filter((r) => r !== null).map((r) => r.trim()))];
  return { locations, records, embedded, statusVocab, decisionsView: findDecisionsView(root, all, config, records, locations, dirOf2) };
}
function findDecisionsView(root, all, config, records, locations, dirOf2) {
  if (records.length === 0) return null;
  const rules = normDir3(config.rulesIndex);
  if (rules !== "" && all.includes(rules)) {
    const text2 = readText(root, rules) ?? "";
    if (records.some((r) => mentions(text2, r, dirOf2.has(r.path)))) return rules;
  }
  for (const dir of locations) {
    const mine = records.filter((r) => dirOf2.get(r.path) === dir);
    for (const path of all) {
      if (posix.dirname(path) !== dir || !INDEX_NAMES.includes(basename2(path).toLowerCase())) continue;
      const text2 = readText(root, path) ?? "";
      const listed = mine.filter((r) => mentions(text2, r, true)).length;
      if (mine.length > 0 && listed / mine.length >= INDEX_SHARE) return path;
    }
  }
  return null;
}

// src/registry.mjs
var FENCE3 = /^\s{0,3}(`{3,}|~{3,})/;
var SEPARATOR = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
var COLUMNS = [
  ["id", /^(?:rule\s*)?(?:id|#|№)$/],
  ["rule", /rule|правило/],
  ["scope", /scope|applies to|область|охоплення|стосується|застосов/],
  ["tier", /tier|рівень/],
  ["enforcedBy", /enforce|check|перевірка|забезпеч/],
  ["source", /source|adr|джерело/],
  ["status", /^(?:status|статус)$/]
];
var PROSE_WORD = /^(?:manual|ci|tests?|code[- ]?review|ревʼю|рев'ю|рев’ю|людина|вручну)$/iu;
var ALWAYS_VALID = /^(?:review|human)$/i;
var EMPTY_CHECK = /^(?:-+|—|–|n\/a)$/i;
function cellsOf(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
}
function parseRulesIndex(text2, { idColumn = null } = {}) {
  const lines = text2.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").split("\n");
  const rows = [];
  const errors = [];
  let fence = null;
  let found = false;
  for (let i = 0; i < lines.length; i++) {
    const f = FENCE3.exec(lines[i]);
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len) fence = null;
      continue;
    }
    if (f) {
      fence = { char: f[1][0], len: f[1].length };
      continue;
    }
    if (!lines[i].includes("|") || !SEPARATOR.test(lines[i + 1] ?? "")) continue;
    const header = cellsOf(lines[i]).map((h) => h.toLowerCase().replace(/[*_`]/g, ""));
    const at2 = {};
    const own = idColumn === null ? -1 : header.findIndex((h) => idColumn.test(h.trim()));
    if (own !== -1) at2.id = own;
    header.forEach((h, idx) => {
      if (idx === own) return;
      const col = COLUMNS.find(([name, re]) => at2[name] === void 0 && re.test(h));
      if (col) at2[col[0]] = idx;
    });
    if (at2.id === void 0) continue;
    found = true;
    let j = i + 2;
    for (; j < lines.length && lines[j].trim() !== "" && lines[j].includes("|"); j++) {
      const cells = cellsOf(lines[j]);
      const line = j + 1;
      if (cells.length !== header.length) errors.push({ line, detail: `expected ${header.length} columns, found ${cells.length}` });
      const cell = (name) => at2[name] === void 0 ? "" : cells[at2[name]] ?? "";
      const id = cell("id");
      if (id === "") {
        errors.push({ line, detail: "row has no id" });
        continue;
      }
      rows.push({ id, rule: cell("rule"), scope: cell("scope"), tier: cell("tier"), enforcedBy: cell("enforcedBy"), source: cell("source"), ...idColumn === null ? {} : { status: cell("status") }, line });
    }
    break;
  }
  if (!found) errors.push({ line: 1, detail: "no table with an ID column found" });
  return { rows, errors };
}
var escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function checkNames(cell) {
  const quoted = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  const bare = quoted.length === 0;
  const raw = bare ? cell.split(/\s*(?:,|;|\+)\s*|\s+and\s+/i).filter((t) => !/\s/.test(t.trim())) : quoted;
  return raw.map(
    (t) => t.trim().replace(/^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?/, "").replace(/\s+--.*$/, "").replace(/^\.\//, "")
  ).filter((t) => t !== "" && !EMPTY_CHECK.test(t) && !(bare && PROSE_WORD.test(t)));
}
function isCiFile(p) {
  const first = p.split("/")[0];
  return p.startsWith(".github/workflows/") || first.startsWith(".gitlab-ci") || first === "gitlab-ci" && p.includes("/");
}
function checkSources(root, files) {
  const scriptNames = /* @__PURE__ */ new Set();
  const text2 = [];
  const pkg = readText(root, "package.json");
  if (pkg !== null) {
    try {
      const scripts = JSON.parse(pkg)?.scripts;
      if (scripts !== null && typeof scripts === "object") {
        for (const [name, cmd] of Object.entries(scripts)) {
          scriptNames.add(name);
          if (typeof cmd === "string") text2.push(cmd);
        }
      }
    } catch {
    }
  }
  for (const p of [...files.all].sort()) {
    if (!isCiFile(p)) continue;
    const t = readText(root, p);
    if (t !== null) text2.push(t);
  }
  for (const h of hooksOf(readSettings(root, "").shared)) text2.push(h.command);
  return { scriptNames, text: text2.join("\n") };
}
var tokenRe = (name) => new RegExp(`(?<![\\w:.-])${escapeRe(name)}(?![\\w:-])`);
function validateRegistry(rows, { root, files, adr }) {
  const issues = [];
  const byNumber = /* @__PURE__ */ new Map();
  for (const r of adr.records) {
    const n = parseInt(r.id.slice(4), 10);
    if (!byNumber.has(n)) byNumber.set(n, r);
  }
  const sources = checkSources(root, files);
  const firstLine = /* @__PURE__ */ new Map();
  const isFound = (name) => sources.scriptNames.has(name) || files.all.has(name) || tokenRe(name).test(sources.text);
  for (const row of rows) {
    if (firstLine.has(row.id)) issues.push({ code: "dup-id", id: row.id, line: row.line, detail: `${row.id} is already defined on line ${firstLine.get(row.id)}` });
    else firstLine.set(row.id, row.line);
    const seen = /* @__PURE__ */ new Set();
    for (const m of row.source.matchAll(/\bADR[-\s]?(\d+)\b/gi)) {
      const n = parseInt(m[1], 10);
      if (seen.has(n)) continue;
      seen.add(n);
      const record = byNumber.get(n);
      const label = `ADR-${String(n).padStart(4, "0")}`;
      if (!record) {
        if (adr.records.length > 0) issues.push({ code: "missing-adr", id: row.id, line: row.line, detail: `${label} has no record` });
      } else if (isInactiveStatus(record.status)) issues.push({ code: "inactive-adr", id: row.id, line: row.line, detail: `${record.id} is ${record.status}` });
    }
    for (const name of checkNames(row.enforcedBy)) {
      if (ALWAYS_VALID.test(name) || isFound(name)) continue;
      issues.push({ code: "missing-check", id: row.id, line: row.line, detail: `check "${name}" is not a package.json script, a CI step, a hook command or a file` });
    }
  }
  return issues;
}

// src/maturity.mjs
var REACH_PERCENT = 80;
var REASON_NO_ROOT = "repository path required";
var CHECK_REFERENCE = /agent-setup-check\b|\bagent-setup(?:@\S+)?\s+(?:--?\S+\s+)*check\b/;
var INSTRUCTION_FILE = /(?:^|\/)(?:CLAUDE\.md|\.claude\/rules\/.+\.md|\.claude\/skills\/[^/]+\/SKILL\.md)$/;
var REVIEW_COMMAND = /(?<![\w./-])\/(?:code-review|agent-setup:review)\b|\bagent-setup\s+review\b/;
var REVIEW_LINE = /review/i;
var RULES_INDEX = /rules?[ -]index|\bINDEX\.md\b/i;
var CLAUDE_HEADLESS = /\bclaude\s+(?:-p|--print)\b/;
var EDIT_TIME_EVENTS = /* @__PURE__ */ new Set(["PreToolUse", "PostToolUse"]);
var hasStartupFile = (d) => d.startup.some((f) => f.status === "ok" && !f.personal) || d.pathRules.length > 0 || d.lazy.some((a) => a.files.some((f) => f.status === "ok" && !f.personal));
var enforcedByReview = (cell) => checkNames(String(cell ?? "")).some((t) => t.toLowerCase() === "review");
function checkInCi(root) {
  const files = listFiles(root).all;
  if (files.has("tools/agent-setup-check.mjs")) return true;
  return [...files].some((p) => isCiFile(p) && CHECK_REFERENCE.test(readText(root, p) ?? ""));
}
function reviewStepInFiles(root) {
  const files = listFiles(root);
  const tracked = files.git ? files.tracked : files.all;
  for (const p of [...tracked].sort()) {
    if (isExcluded(p)) continue;
    if (INSTRUCTION_FILE.test(p)) {
      const text2 = readText(root, p) ?? "";
      if (REVIEW_COMMAND.test(text2) || text2.split("\n").some((l) => REVIEW_LINE.test(l) && RULES_INDEX.test(l))) return true;
    } else if (isCiFile(p)) {
      const text2 = readText(root, p) ?? "";
      if (CLAUDE_HEADLESS.test(text2) && /review/i.test(text2)) return true;
    }
  }
  return false;
}
function reviewStep(rows, root) {
  if (rows.some((r) => enforcedByReview(r.enforcedBy))) return true;
  return root === null ? null : reviewStepInFiles(root);
}
var nonEmptyFile = (path) => {
  try {
    const st = statSync4(path);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
};
function retroTraces(dir) {
  try {
    return readdirSync3(dir).filter((n) => n.startsWith("retro"));
  } catch {
    return [];
  }
}
function maturity(scan2, { root = null, judged } = {}) {
  const findings = scan2.findings ?? [];
  const has = (id) => findings.some((f) => f.id === id);
  const wasJudged = judged ?? findings.some((f) => /^PB1\d\d$/.test(f.id));
  const rows = scan2.registry?.rows ?? [];
  const adrCount = scan2.adr?.records?.length ?? 0;
  const agentDir = root === null ? null : join5(root, ".agent-setup");
  const L1 = [["Instruction files exist", scan2.startDirs.some(hasStartupFile)]];
  const L2 = [
    ["Every start directory fits its token budget", scan2.startDirs.every((d) => !d.budget.over)],
    ["No instructions lost to truncation or unshared pointers (PB003, PB008)", !has("PB003") && !has("PB008")]
  ];
  const L3 = [
    ["Rule registry is consistent (no PB019)", scan2.registry?.path ? !has("PB019") : null],
    ["Decisions view exists when there are 3 or more ADRs", adrCount >= 3 ? scan2.adr.decisionsView != null : null],
    ["No confirmed rule a linter could enforce (PB101)", wasJudged ? !has("PB101") : null]
  ];
  const L4 = [
    ["The agent-setup check is vendored or runs in CI", root === null ? null : checkInCi(root)],
    ["A review step checks changes against the rules", reviewStep(rows, root)],
    ["An edit-time hook (PreToolUse or PostToolUse) is in shared settings", (scan2.hooks ?? []).some((h) => h.source === "shared" && EDIT_TIME_EVENTS.has(h.event))]
  ];
  const L5 = [
    ["Load log .agent-setup/loads.jsonl has entries", agentDir === null ? null : nonEmptyFile(join5(agentDir, "loads.jsonl"))],
    ["A measure or retro trace exists", agentDir === null ? null : existsSync3(join5(agentDir, "measure.json")) || retroTraces(agentDir).length > 0]
  ];
  const names = ["Instructions exist", "Start fits the budget, nothing truncated", "Rules have one tier and enforcement, decisions are findable", "Review and CI gate changes", "Measured and learning"];
  const levels = [L1, L2, L3, L4, L5].map((list3, i) => {
    const checks = list3.map(([name, pass]) => ({ name, pass }));
    const passed = checks.filter((c) => c.pass === true).length;
    const total = checks.filter((c) => c.pass !== null).length;
    const reached = total === 0 ? null : passed * 100 >= total * REACH_PERCENT;
    return { n: i + 1, name: names[i], passed, total, reached, checks };
  });
  if (L1[0][1] === false) return { level: 0, levels, next: nextLevel(levels, 0) };
  if (root === null) return { level: null, reason: REASON_NO_ROOT, levels, next: null };
  let level = 0;
  for (const l of levels) {
    if (l.reached === false) break;
    if (l.reached === true) level = l.n;
  }
  return { level, levels, next: nextLevel(levels, level) };
}
function nextLevel(levels, level) {
  const l = levels.find((x) => x.n > level && x.reached === false);
  return l ? { n: l.n, name: l.name, missing: l.checks.filter((c) => c.pass === false).map((c) => c.name) } : null;
}

// src/safe-text.mjs
var stripControls = (s) => String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
var SPLIT_TOKEN = /((?<![A-Za-z0-9])(?:gh[pousr]_|github_pat_|figd_|sk-|xox[abpr]-|AKIA)[A-Za-z0-9_-]*)[\u0000-\u001f\u007f-\u009f]+(?=[A-Za-z0-9_-])/g;
function safeText(s, { oneLine: oneLine2 = false } = {}) {
  let t = String(s ?? "");
  for (let prev = null; prev !== t; ) {
    prev = t;
    t = t.replace(SPLIT_TOKEN, "$1");
  }
  t = redactSecretsStrict(t);
  if (oneLine2) t = t.replace(/[\t\n\r]/g, " ");
  return redactSecretsStrict(stripControls(t));
}

// src/scan.mjs
import { homedir as homedir3 } from "node:os";
import { basename as basename9, posix as posix8 } from "node:path";

// src/package.mjs
var PACKAGE = { "name": "@maxkarasha/agent-setup", "cli": "agent-setup", "version": "0.6.0", "homepage": "https://github.com/MaxKarasha/agent-setup" };

// src/locales/en.mjs
var en_exports = {};
__export(en_exports, {
  overBroad: () => overBroad,
  safety: () => safety
});
var safety = [
  /\bgit (commit|push|add|checkout|reset)\b/,
  /\bnever\b/i,
  /\bdo not\b/i,
  /\bprod(uction)?\b/i,
  /\b(secret|token|password)s?\b/i,
  /\b(delete|drop)\b/i,
  /--force\b/
];
var overBroad = [
  /before (editing|changing|touching) any (file|code)/i,
  /always read/i,
  /before (any|every) (change|edit|task)/i,
  /before planning/i
];

// src/locales/uk.mjs
var uk_exports = {};
__export(uk_exports, {
  overBroad: () => overBroad2,
  safety: () => safety2
});
var NOT_LETTER_BEFORE = "(?<![\\p{L}\\p{N}_])";
var NOT_LETTER_AFTER = "(?![\\p{L}\\p{N}_])";
var PROD = new RegExp(`${NOT_LETTER_BEFORE}(?:прод(?:[аиіу]|ом|ові|ів)?|продакш(?:е?н)\\p{L}*)${NOT_LETTER_AFTER}`, "iu");
var safety2 = [/ніколи/i, /не можна/i, /заборон/i, PROD, /(секрет|пароль|токен)/i];
var overBroad2 = [
  /перед (будь-яким|будь-якою|кожним|кожною) (редагуванням|правкою|зміною|задачею)/i,
  /завжди (читай|прочитай)/i,
  /перед плануванням/i
];

// src/locales/index.mjs
var PACKS = { en: en_exports, uk: uk_exports };
var ADR_HEADING = /^#{1,4}\s*ADR[-\s]?(\d+)\b(.*)$/gm;
var PLACEHOLDER = /⚠️ TODO ⚠️|\bTODO\b|\bTBD\b|<fill[^>]*>/;
var ARCHIVE = /(^|\/)(archive|archived|handoffs?|old|deprecated)\/|\d{4}-\d{2}-\d{2}-[^/]*\.(md)$/i;
var copy = (re) => new RegExp(re.source, re.flags);
function locales(names) {
  const overBroad3 = [];
  const safety3 = [];
  const unknown = [];
  for (const name of names ?? []) {
    const pack = PACKS[name];
    if (!pack) {
      unknown.push(name);
      continue;
    }
    overBroad3.push(...pack.overBroad.map(copy));
    safety3.push(...pack.safety.map(copy));
  }
  return {
    overBroad: overBroad3,
    safety: safety3,
    adrHeading: copy(ADR_HEADING),
    placeholder: copy(PLACEHOLDER),
    archive: copy(ARCHIVE),
    unknown
  };
}

// src/skills.mjs
import { readdirSync as readdirSync4, statSync as statSync5 } from "node:fs";
import { join as join6 } from "node:path";
var SKILLS_DIR = ".claude/skills";
function normDir4(dir) {
  const d = String(dir ?? "").replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
  return d === "." ? "" : d;
}
var text = (v) => v === null || v === void 0 ? "" : String(v).trim();
function firstParagraph(body) {
  return (body.trim().split(/\n\s*\n/)[0] ?? "").trim();
}
function listSkills(root, dir) {
  const base = normDir4(dir);
  const skillsRel = base ? `${base}/${SKILLS_DIR}` : SKILLS_DIR;
  let names;
  try {
    names = readdirSync4(join6(root, skillsRel)).sort();
  } catch {
    return [];
  }
  const out = [];
  for (const folder of names) {
    const path = `${skillsRel}/${folder}/SKILL.md`;
    try {
      if (!statSync5(join6(root, path)).isFile()) continue;
    } catch {
      continue;
    }
    const raw = readText(root, path);
    if (raw === null) continue;
    const fm = parseFrontmatter(raw);
    if (fm.error) {
      out.push({ name: folder, path, modelInvocable: true, descChars: 0, tokens: estimateTokens(folder), parseError: fm.error });
      continue;
    }
    const data = fm.data ?? {};
    const name = text(data.name) || folder;
    const description = text(data.description) || firstParagraph(fm.body);
    const whenToUse = text(data["when_to_use"]);
    const modelInvocable = data["disable-model-invocation"] !== true;
    out.push({
      name,
      path,
      modelInvocable,
      descChars: charCount(description) + charCount(whenToUse),
      tokens: modelInvocable ? estimateTokens([name, description, whenToUse].filter(Boolean).join(" ")) : 0,
      parseError: null
    });
  }
  return out;
}

// src/personal-knowledge.mjs
import { existsSync as existsSync4, readdirSync as readdirSync5, readFileSync as readFileSync3, realpathSync as realpathSync3, statSync as statSync6 } from "node:fs";
import { basename as basename3, join as join7, resolve as resolve3 } from "node:path";
import { execFileSync as execFileSync3 } from "node:child_process";
var GENERIC = new Set(`src lib libs test tests spec specs e2e docs doc bin scripts script tools tool build dist out
public assets static config configs conf app apps packages package pkg internal cmd examples example vendor
node_modules github vscode idea claude ci types typings utils util helpers common shared core api web ui server client
frontend backend data fixtures mocks mock tmp temp cache logs log res resources include includes main java kotlin go
python js ts css styles images img fonts i18n locales migrations db sql deploy infra docker k8s scripts tasks jobs
components pages views models controllers services service handlers routes middleware hooks store stores plugins
plugin modules module features feature layouts templates template site website www home index readme changelog
license notes archive old new misc other extra local dev prod test-utils testing benchmark benchmarks bench`.split(/\s+/));
var GENERIC_SCRIPTS = /* @__PURE__ */ new Set(["test", "build", "lint", "dev", "start", "format", "prepare", "serve", "watch", "clean", "check", "typecheck", "preview", "release", "deploy", "ci", "coverage", "e2e", "fmt", "install", "postinstall", "pretest", "posttest", "prebuild", "postbuild"]);
var MAX_IDS = 400;
var NOTE_TYPES = ["project", "reference", "feedback", "user"];
var esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function gitOut(root, args) {
  try {
    return execFileSync3("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}
function safeReaddir(abs, opts) {
  try {
    return readdirSync5(abs, opts);
  } catch {
    return [];
  }
}
function readJsonFile(abs) {
  try {
    return JSON.parse(readFileSync3(abs, "utf8"));
  } catch {
    return null;
  }
}
function repoIdentifiers(root, files) {
  const names = /* @__PURE__ */ new Set();
  const addName = (n) => {
    const v = String(n ?? "").replace(/^@[^/]+\//, "").trim();
    if (v.length >= 4 && !GENERIC.has(v.toLowerCase())) names.add(v);
  };
  let real = root;
  try {
    real = realpathSync3(root);
  } catch {
  }
  addName(basename3(real));
  const remote = gitOut(root, ["remote", "get-url", "origin"]);
  const m = /[/:]([^/:]+?)(?:\.git)?$/.exec(remote);
  if (m) addName(m[1]);
  const scripts = /* @__PURE__ */ new Set();
  const pkg = readJsonFile(join7(root, "package.json"));
  if (pkg?.name) addName(pkg.name);
  if (pkg?.scripts && typeof pkg.scripts === "object") {
    for (const s of Object.keys(pkg.scripts)) if (!GENERIC_SCRIPTS.has(s) && s.length >= 4) scripts.add(s);
  }
  const pool = files.git ? files.tracked : files.all;
  const paths = /* @__PURE__ */ new Set();
  for (const rel of pool) {
    if (paths.size >= MAX_IDS) break;
    const parts = rel.split("/");
    if (parts.length >= 2 && !parts[0].startsWith(".")) {
      const top = parts[0];
      if (!GENERIC.has(top.toLowerCase()) && top.length >= 4) paths.add(`${top}/`);
      if (parts.length >= 3 && !parts[1].startsWith(".")) {
        const two = `${parts[0]}/${parts[1]}`;
        if (!(GENERIC.has(parts[0].toLowerCase()) && GENERIC.has(parts[1].toLowerCase()))) paths.add(two);
      }
    }
  }
  return { names: [...names].sort(), paths: [...paths].sort().slice(0, MAX_IDS), scripts: [...scripts].sort() };
}
function matchIdentifiers(text2, ids) {
  const hits = /* @__PURE__ */ new Set();
  for (const n of ids.names) if (new RegExp(`(?<![\\w-])${esc(n)}(?![\\w-])`, "i").test(text2)) hits.add(n);
  for (const p of ids.paths) {
    const re = p.endsWith("/") ? `(?<![\\w./-])${esc(p)}` : `(?<![\\w./-])${esc(p)}(?:/|(?![\\w.-]))`;
    if (new RegExp(re).test(text2)) hits.add(p);
  }
  for (const s of ids.scripts) if (new RegExp(`\\b(?:npm|pnpm|yarn|bun)\\s+(?:run\\s+)?${esc(s)}(?![\\w:-])`).test(text2)) hits.add(`npm run ${s}`);
  return [...hits].sort();
}
function namesRepo(hits, ids) {
  const nameHits = hits.filter((h) => ids.names.includes(h));
  return nameHits.length > 0 || hits.length - nameHits.length >= 2;
}
function sections(text2) {
  const out = [];
  let cur = { line: 1, lines: [] };
  out.push(cur);
  text2.split("\n").forEach((line, i) => {
    if (/^#{1,3}\s+\S/.test(line)) {
      cur = { line: i + 1, lines: [] };
      out.push(cur);
    }
    cur.lines.push(line);
  });
  return out.map((s) => ({ line: s.line, heading: (s.lines[0] ?? "").trim(), text: s.lines.join("\n") })).filter((s) => s.text.trim() !== "");
}
function noteType(text2) {
  const fm = parseFrontmatter(text2);
  if (typeof fm.data?.type === "string") return fm.data.type.toLowerCase();
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text2.replace(/^\uFEFF/, ""));
  if (!head) return "";
  let inMeta = false;
  for (const line of head[1].split(/\r?\n/)) {
    if (/^metadata:\s*$/.test(line)) inMeta = true;
    else if (/^\S/.test(line)) inMeta = false;
    else if (inMeta) {
      const m = /^\s+type:\s*["']?([A-Za-z]+)["']?\s*(?:#.*)?$/.exec(line);
      if (m) return m[1].toLowerCase();
    }
  }
  return "";
}
var CODE_SPAN = /`([^`\n]+)`/g;
var FILE_EXT = /\.(?:md|mdx|txt|json|jsonc|ya?ml|toml|xml|ini|env|mjs|cjs|js|jsx|ts|tsx|vue|svelte|css|scss|less|html|cs|csproj|sln|props|fs|vb|py|rb|go|rs|java|kt|kts|swift|php|sh|ps1|sql|graphql|gql|proto|dockerfile|lock)$/i;
var PATTERN_CHARS = /[*?<>{}()[\],|]/;
var SECURITY = /\b(?:incidents?|passwords?|passwd|secrets?|credentials?|vulnerab\w*|leak(?:s|ed|age)?|(?:private|ssh|signing)[ _-]?keys?|(?:api|access|auth|bearer|refresh|deploy)[ _-]?(?:tokens?|keys?))\b|інцидент|инцидент|парол|секрет|облікові дані|учетн\S* данн|витік|утечк|ключ\S* доступ|токен\S* доступ|приватн\S* ключ|ssh-ключ/i;
var MAX_STALE_NAMES = 5;
function notePaths(text2, folderNames) {
  const out = [];
  for (const m of text2.matchAll(CODE_SPAN)) {
    const t = m[1].trim().replace(/^\.\//, "").replace(/#[\w-]*$/, "").replace(/:\d+(?::\d+)?$/, "").replace(/\/+$/, "");
    if (!t || /\s/.test(t) || PATTERN_CHARS.test(t) || /^(?:[~/$@]|\.\.\/)/.test(t) || /^[a-z][a-z0-9+.-]*:/i.test(t)) continue;
    if (t.split("/").some((seg) => EXCLUDED_DIRS.has(seg))) continue;
    if (!t.includes("/")) continue;
    const first = t.split("/")[0];
    if (first.startsWith(".") && !folderNames.has(first)) continue;
    if (FILE_EXT.test(t) || folderNames.has(first)) out.push(t);
  }
  return out;
}
function pathIndex(root, files) {
  const known = /* @__PURE__ */ new Set();
  const folderNames = /* @__PURE__ */ new Set();
  for (const f of files?.all ?? []) {
    const parts = f.split("/");
    for (let i = 0; i < parts.length; i++) {
      known.add(parts.slice(i).join("/"));
      for (let j = 0; j < i; j++) known.add(parts.slice(j, i).join("/"));
      if (i < parts.length - 1) folderNames.add(parts[i]);
    }
  }
  return { has: (path) => known.has(path) || existsSync4(join7(root, ...path.split("/"))), folderNames };
}
function memoryNotes(root, home, files) {
  const { has, folderNames } = pathIndex(root, files);
  for (const slug of memorySlugs(root)) {
    const dir = join7(home, ".claude", "projects", slug, "memory");
    if (!existsSync4(dir) || !statSync6(dir).isDirectory()) continue;
    const byType = Object.fromEntries([...NOTE_TYPES, "other"].map((t) => [t, 0]));
    const classes = { team: 0, security: 0, personal: 0 };
    const stale = [];
    let chars = 0;
    for (const name of safeReaddir(dir).sort()) {
      if (!name.endsWith(".md") || name === "MEMORY.md") continue;
      const text2 = readText(dir, name, { within: null });
      if (text2 === null) continue;
      chars += text2.length;
      const type = noteType(text2);
      byType[NOTE_TYPES.includes(type) ? type : "other"] += 1;
      if (type === "user") continue;
      const paths = notePaths(text2, folderNames);
      const present = paths.filter(has);
      if (paths.length > present.length) stale.push(name);
      if (SECURITY.test(text2)) classes.security += 1;
      else if (type === "feedback" && present.length === 0) classes.personal += 1;
      else classes.team += 1;
    }
    const total = Object.values(byType).reduce((a, b) => a + b, 0);
    if (total === 0) continue;
    return { path: "~/.claude/projects/<project>/memory/", byType, total, chars, classes, stale: { count: stale.length, names: stale.slice(0, MAX_STALE_NAMES) } };
  }
  return null;
}
function personalSkills(home, ids) {
  const base = join7(home, ".claude", "skills");
  if (!existsSync4(base)) return [];
  const out = [];
  for (const name of safeReaddir(base).sort()) {
    if (name === "synced") continue;
    const text2 = readText(base, `${name}/SKILL.md`, { within: null });
    if (text2 === null) continue;
    const hits = matchIdentifiers(text2, ids);
    if (namesRepo(hits, ids)) out.push({ kind: "skill", path: `~/.claude/skills/${name}/SKILL.md`, name, matched: hits.slice(0, 3) });
  }
  return out;
}
function ownsGlob(glob, dirs) {
  const segs = [];
  for (const seg of glob.replace(/^\.\//, "").split("/").slice(0, -1)) {
    if (/[*?[{]/.test(seg)) break;
    segs.push(seg);
  }
  return segs.length > 0 && dirs.has(segs.join("/")) && segs.some((s) => !GENERIC.has(s.toLowerCase()));
}
function folders(pool) {
  const out = /* @__PURE__ */ new Set();
  for (const rel of pool) {
    const parts = rel.split("/");
    for (let n = 1; n < parts.length; n++) out.add(parts.slice(0, n).join("/"));
  }
  return out;
}
function personalRules(home, files, ids) {
  const pool = [...files.git ? files.tracked : files.all];
  const dirs = folders(pool);
  const out = [];
  for (const rule of readRules(home, "", { within: null })) {
    if (rule.skipped) continue;
    const path = `~/${rule.rel}`;
    const own = rule.globs?.filter((g) => ownsGlob(g, dirs)) ?? [];
    if (own.length) {
      const hit = pool.find((rel) => matchesAny(rel, own));
      if (hit) {
        out.push({ kind: "rule-paths", path, matched: [hit], globs: own.slice(0, 3) });
        continue;
      }
    }
    const hits = matchIdentifiers(rule.body ?? "", ids);
    if (namesRepo(hits, ids)) out.push({ kind: "rule", path, matched: hits.slice(0, 3) });
  }
  return out;
}
function personalClaudeMd(home, ids) {
  const text2 = readText(home, ".claude/CLAUDE.md", { within: null });
  if (text2 === null) return [];
  const out = [];
  const seen = /* @__PURE__ */ new Map();
  for (const s of sections(text2)) {
    const nth = (seen.get(s.heading) ?? 0) + 1;
    seen.set(s.heading, nth);
    const hits = matchIdentifiers(s.text, ids);
    if (namesRepo(hits, ids)) out.push({ kind: "claude-md", path: "~/.claude/CLAUDE.md", line: s.line, section: `${s.heading}#${nth}`, matched: hits.slice(0, 3) });
  }
  return out;
}
var CLAUDE_DIRS = ["skills", "rules", "commands", "agents"];
function untrackedClaudeFiles(files, dirs) {
  if (!files.git) return [];
  const out = [];
  for (const d of dirs) {
    for (const sub of CLAUDE_DIRS) {
      const rel = joinPath(d, `.claude/${sub}`);
      const found = [...files.all].filter((f) => f.startsWith(`${rel}/`) && !files.tracked.has(f)).sort();
      if (found.length) out.push({ kind: "untracked", path: rel, count: found.length, matched: found.slice(0, 3) });
    }
  }
  return out;
}
function localOnlyHooks(settings) {
  const out = [];
  for (const s of settings) {
    const local = Object.keys(s.local?.hooks ?? {});
    const shared = new Set(Object.keys(s.shared?.hooks ?? {}));
    const only = local.filter((e) => !shared.has(e)).sort();
    if (only.length && !s.localTracked) out.push({ kind: "local-hooks", path: s.localPath, matched: only.slice(0, 5) });
  }
  return out;
}
function namesServer(text2, name) {
  if (new RegExp(`mcp__${esc(name)}(?:__|(?![\\w-]))`, "i").test(text2)) return true;
  const word = new RegExp(`(?<![\\w-])${esc(name)}(?![\\w-])`, "i");
  for (const m of text2.matchAll(/(?<![\w.])MCP(?![\w])/g)) {
    const lineStart = text2.lastIndexOf("\n", m.index) + 1;
    const lineEnd = text2.indexOf("\n", m.index) === -1 ? text2.length : text2.indexOf("\n", m.index);
    const window = text2.slice(Math.max(lineStart, m.index - 30 - name.length), Math.min(lineEnd, m.index + 3 + 30 + name.length));
    if (word.test(window)) return true;
  }
  return false;
}
function personalMcp(root, home, texts) {
  const user = readJsonFile(join7(home, ".claude.json"));
  if (!user || typeof user !== "object") return [];
  const names = new Set(Object.keys(user.mcpServers ?? {}));
  for (const key of [resolve3(root), (() => {
    try {
      return realpathSync3(root);
    } catch {
      return root;
    }
  })()]) {
    for (const n of Object.keys(user.projects?.[key]?.mcpServers ?? {})) names.add(n);
  }
  const shared = new Set(Object.keys(readJsonFile(join7(root, ".mcp.json"))?.mcpServers ?? {}));
  const out = [];
  for (const name of [...names].sort()) {
    if (shared.has(name) || name.length < 3) continue;
    const where2 = [...texts.keys()].sort().find((p) => namesServer(texts.get(p), name));
    if (where2) out.push({ kind: "mcp", path: "~/.claude.json", name, matched: [where2] });
  }
  return out;
}
function personalKnowledge(root, { home, files, dirs, settings, texts }) {
  if (!home) return { ids: null, items: [] };
  const ids = repoIdentifiers(root, files);
  const items = [];
  const memory = memoryNotes(root, home, files);
  if (memory) items.push({ kind: "memory", ...memory });
  items.push(...personalSkills(home, ids), ...personalRules(home, files, ids), ...personalClaudeMd(home, ids));
  items.push(...untrackedClaudeFiles(files, dirs), ...localOnlyHooks(settings), ...personalMcp(root, home, texts));
  return { ids: { names: ids.names.length, paths: ids.paths.length, scripts: ids.scripts.length }, items };
}

// src/ignored-instructions.mjs
import { execFileSync as execFileSync4 } from "node:child_process";
var CLAUDE_DIRS2 = ["rules", "skills", "commands", "agents"];
var SINGLE_FILES = ["CLAUDE.md", ".claude/CLAUDE.md", "AGENTS.md", ".claude/settings.json"];
var PROBES = [
  ["rules", "agent-setup-probe.md"],
  ["skills", "agent-setup-probe/SKILL.md"]
];
function gitOut2(root, args, input) {
  try {
    return execFileSync4("git", args, { cwd: root, encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024, stdio: ["pipe", "pipe", "ignore"] });
  } catch (e) {
    return e.status === 1 && typeof e.stdout === "string" ? e.stdout : "";
  }
}
var splitZ2 = (out) => out.split("\0").filter(Boolean);
var JUNK_DIRS = /* @__PURE__ */ new Set(["node_modules", "__pycache__", ".venv", "venv", ".cache", "dist", "build"]);
function isInstruction(path) {
  const segments = path.split("/");
  if (segments.some((seg) => JUNK_DIRS.has(seg))) return false;
  return /\.md$/i.test(path) || /(?:^|\/)\.claude\/settings\.json$/.test(path);
}
function patternsOf(root, rels) {
  const out = /* @__PURE__ */ new Map();
  if (rels.length === 0) return out;
  const parts = splitZ2(gitOut2(root, ["check-ignore", "-v", "-z", "--stdin"], `${rels.join("\0")}\0`));
  for (let i = 0; i + 3 < parts.length; i += 4) {
    const [source, line, pattern, path] = parts.slice(i, i + 4);
    out.set(path, `${source}:${line}: ${pattern}`);
  }
  return out;
}
function groupOf(path, dirs) {
  for (const d of dirs) {
    for (const sub of CLAUDE_DIRS2) {
      const folder = joinPath(d, `.claude/${sub}`);
      if (path.startsWith(`${folder}/`)) return folder;
    }
  }
  return path;
}
function ignoredInstructions(root, files, dirs) {
  const none = { dirs: [], files: [], groups: [] };
  if (!files.git) return none;
  const starts = [...new Set(dirs)].sort();
  const probes2 = starts.flatMap((d) => PROBES.map(([sub, name]) => ({ dir: joinPath(d, `.claude/${sub}`), probe: joinPath(d, `.claude/${sub}/${name}`) })));
  const hit = new Set(splitZ2(gitOut2(root, ["check-ignore", "-z", "--stdin"], probes2.map((p) => p.probe).join("\0") + "\0")));
  const ignoredDirs = probes2.filter((p) => hit.has(p.probe)).map((p) => p.dir);
  const specs = starts.flatMap((d) => [...CLAUDE_DIRS2.map((sub) => joinPath(d, `.claude/${sub}`)), ...SINGLE_FILES.map((f) => joinPath(d, f))]);
  const found = [...new Set(splitZ2(gitOut2(root, ["ls-files", "-z", "-o", "-i", "--exclude-standard", "--", ...specs])))].filter(isInstruction).sort();
  const byGroup = /* @__PURE__ */ new Map();
  for (const path of found) {
    const g = groupOf(path, starts);
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(path);
  }
  const patterns = patternsOf(root, found);
  const groups = [...byGroup].sort(([a], [b]) => a < b ? -1 : 1).map(([path, list3]) => ({ path, count: list3.length, files: list3, pattern: patterns.get(list3[0]) ?? null }));
  return { dirs: ignoredDirs, files: found.map((path) => ({ path, pattern: patterns.get(path) ?? null })), groups };
}

// src/pointers.mjs
import { readdirSync as readdirSync6, statSync as statSync7 } from "node:fs";
import { join as join8, posix as posix2 } from "node:path";
var LINK = /(!?)\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
var CODE = /(`+)(.+?)\1(?!`)/g;
var URL_LIKE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
var FILE_EXT2 = /\.(?:md|mdx|txt|json|yaml|yml|mjs|js|ts|sh)$/i;
var NOT_A_PATH = /[\s<>*?{}|"']/;
function proseLines2(text2) {
  const { text: kept, lineMap } = stripHtmlCommentsMapped(text2.replace(/\r\n/g, "\n"));
  const out = [];
  let fence = null;
  kept.split("\n").forEach((line, i) => {
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len && f[2].trim() === "") fence = null;
      return;
    }
    if (f && !(f[1][0] === "`" && f[2].includes("`"))) {
      fence = { char: f[1][0], len: f[1].length };
      return;
    }
    out.push({ line: lineMap[i], text: line });
  });
  return out;
}
function* proseLinesOf(texts) {
  for (const [path, entry] of texts ?? []) {
    const { text: text2, lineMap } = typeof entry === "string" ? { text: entry, lineMap: null } : entry;
    for (const l of proseLines2(text2)) yield { path, line: lineMap?.[l.line - 1] ?? l.line, text: l.text };
  }
}
function cleanTarget(raw, { backticked, topLevel }) {
  let t = raw.trim().replace(/^<|>$/g, "");
  if (backticked) t = t.replace(/:\d+(?:[-:]\d+)*$/, "");
  t = t.replace(/[#?].*$/, "");
  if (t === "" || URL_LIKE.test(t) || t.startsWith("~")) return null;
  if (!backticked) {
    try {
      t = decodeURI(t);
    } catch {
    }
    return t;
  }
  if (NOT_A_PATH.test(t) || t.startsWith("@") || /^\.[A-Za-z0-9]+$/.test(t)) return null;
  if (FILE_EXT2.test(t) || t.startsWith("./") || t.startsWith("../")) return t;
  return t.includes("/") && topLevel.has(t.split("/")[0]) ? t : null;
}
function extractPointers(text2, files) {
  const topLevel = new Set([...files?.all ?? []].map((f) => f.split("/")[0]));
  const out = [];
  for (const { line, text: lineText } of proseLines2(text2)) {
    const codes = [...lineText.matchAll(CODE)].map((m) => [m.index, m.index + m[0].length, m[2]]);
    const inCode = (i) => codes.some(([s, e]) => i > s && i < e);
    const links = [];
    const targets = [];
    for (const m of lineText.matchAll(LINK)) {
      links.push([m.index, m.index + m[0].length]);
      if (inCode(m.index)) continue;
      const t = m[1] === "!" ? null : cleanTarget(m[2], { backticked: false, topLevel });
      if (t !== null) targets.push(t);
    }
    for (const [s, e, body] of codes) {
      if (links.some(([ls, le]) => s < le && e > ls)) continue;
      const t = cleanTarget(body, { backticked: true, topLevel });
      if (t !== null) targets.push(t);
    }
    for (const target of new Set(targets)) out.push({ line, target, lineText });
  }
  return out;
}
function onDiskExact(root, rel) {
  try {
    statSync7(join8(root, rel));
  } catch {
    return false;
  }
  let dir = "";
  for (const seg of rel.split("/")) {
    try {
      if (!readdirSync6(join8(root, dir)).includes(seg)) return false;
    } catch {
      return false;
    }
    dir = dir ? `${dir}/${seg}` : seg;
  }
  return true;
}
function hasUnder(set, rel) {
  const prefix = rel === "" ? "" : `${rel}/`;
  for (const f of set) if (f.startsWith(prefix)) return true;
  return false;
}
function statusOf(root, rel, files) {
  const shared = files.git ? files.tracked : files.all;
  if (shared.has(rel) || hasUnder(shared, rel)) return "ok";
  if (!files.git) return rel !== "" && onDiskExact(root, rel) ? "ok" : "missing";
  return files.all.has(rel) || rel !== "" && onDiskExact(root, rel) ? "unshared" : "missing";
}
function resolvePointerPath(root, fromFile, target, files) {
  const t = target.replace(/\\/g, "/");
  const candidates = t.startsWith("/") ? [t.slice(1)] : [posix2.join(dirOf(fromFile), t), t];
  let best = null;
  let first = null;
  for (const raw of new Set(candidates)) {
    const rel = posix2.normalize(raw).replace(/^(\.\/)+/, "").replace(/\/+$/, "");
    if (rel === ".." || rel.startsWith("../") || rel.startsWith("/")) continue;
    const path = rel === "." ? "" : rel;
    first ??= path;
    const status = statusOf(root, path, files);
    if (status === "ok") return { status, path };
    if (status === "unshared" && best === null) best = { status, path };
  }
  return best ?? { status: "missing", path: first };
}
function isOverBroad(lineText, loc) {
  return loc.overBroad.some((re) => {
    re.lastIndex = 0;
    return re.test(lineText);
  });
}
function isArchivePointer(target, loc) {
  loc.archive.lastIndex = 0;
  return loc.archive.test(target.replace(/\\/g, "/"));
}
function placeholders(text2, loc) {
  const out = [];
  for (const { line, text: lineText } of proseLines2(text2)) {
    const visible = lineText.replace(CODE, (m) => " ".repeat(m.length));
    loc.placeholder.lastIndex = 0;
    if (loc.placeholder.test(visible)) out.push({ line, text: lineText.trim() });
  }
  return out;
}

// src/profile.mjs
import { execFileSync as execFileSync5 } from "node:child_process";
import { readFileSync as readFileSync4, statSync as statSync8 } from "node:fs";
import { basename as basename4, join as join9, posix as posix3 } from "node:path";
var CLASS_THRESHOLDS = Object.freeze({
  M: Object.freeze({ files: 300, workspaces: 2, areas: 2 }),
  L: Object.freeze({ files: 3e3, workspaces: 4 }),
  XL: Object.freeze({ workspaces: 15 })
});
var CLASSES2 = ["S", "M", "L", "XL"];
var SAMPLE_DIRS = /* @__PURE__ */ new Set(["fixtures", "examples", "samples", "test", "tests", "__tests__"]);
var SHORTLOG_TIMEOUT_MS = 5e3;
var LOC_BUDGET_BYTES = 50 * 1024 * 1024;
var FALLBACK_BYTES_PER_LINE = 40;
var MANIFESTS = /* @__PURE__ */ new Set(["package.json", "go.mod", "Cargo.toml", "pyproject.toml", "pom.xml", "build.gradle", "build.gradle.kts"]);
var MANIFEST_EXT = /\.(?:csproj|fsproj)$/;
var LANGUAGES = {
  ".ts": "TypeScript",
  ".tsx": "TypeScript",
  ".mts": "TypeScript",
  ".cts": "TypeScript",
  ".js": "JavaScript",
  ".jsx": "JavaScript",
  ".mjs": "JavaScript",
  ".cjs": "JavaScript",
  ".vue": "Vue",
  ".svelte": "Svelte",
  ".astro": "Astro",
  ".cs": "C#",
  ".fs": "F#",
  ".vb": "Visual Basic",
  ".py": "Python",
  ".go": "Go",
  ".rs": "Rust",
  ".rb": "Ruby",
  ".php": "PHP",
  ".java": "Java",
  ".kt": "Kotlin",
  ".kts": "Kotlin",
  ".scala": "Scala",
  ".swift": "Swift",
  ".c": "C",
  ".h": "C",
  ".cc": "C++",
  ".cpp": "C++",
  ".hpp": "C++",
  ".dart": "Dart",
  ".ex": "Elixir",
  ".exs": "Elixir",
  ".lua": "Lua",
  ".sh": "Shell",
  ".ps1": "PowerShell",
  ".sql": "SQL",
  ".css": "CSS",
  ".scss": "SCSS",
  ".html": "HTML",
  ".razor": "Razor"
};
var isSampleDir = (dir) => dir.split("/").some((s) => SAMPLE_DIRS.has(s));
function codeLines(buf) {
  let n = 0;
  let content = false;
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b === 0) return null;
    if (b === 10) {
      if (content) n++;
      content = false;
    } else if (b !== 32 && b !== 9 && b !== 13) {
      content = true;
    }
  }
  return content ? n + 1 : n;
}
function contributors(root, isGit) {
  if (!isGit) return null;
  try {
    const out = execFileSync5("git", ["shortlog", "-sn", "HEAD"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
      timeout: SHORTLOG_TIMEOUT_MS
    });
    const n = out.split("\n").filter((l) => l.trim() !== "").length;
    return n > 0 ? n : null;
  } catch {
    return null;
  }
}
function profile(root, files, config, { locBudgetBytes = LOC_BUDGET_BYTES } = {}) {
  const locByLang = /* @__PURE__ */ new Map();
  const workspaces = /* @__PURE__ */ new Set();
  const areas = /* @__PURE__ */ new Set();
  let maxDepth = 0;
  let instructionChars = 0;
  let bytesRead = 0;
  let linesRead = 0;
  const estimate = [];
  for (const rel of files.all) {
    if (isExcluded(rel)) continue;
    const name = basename4(rel);
    if (name === "CLAUDE.md" || /(?:^|\/)\.claude\/rules\//.test(rel) && name.endsWith(".md")) {
      const text2 = readText(root, rel);
      if (text2 !== null) instructionChars += charCount(text2);
      if (name === "CLAUDE.md" && areaOf(rel) !== "") areas.add(areaOf(rel));
    }
    maxDepth = Math.max(maxDepth, rel.split("/").length - 1);
    const dir = dirOf(rel);
    if ((MANIFESTS.has(name) || MANIFEST_EXT.test(name)) && dir !== "" && !isSampleDir(dir)) workspaces.add(dir);
    const ext = posix3.extname(name).toLowerCase();
    const lang = LANGUAGES[ext];
    if (lang && !name.toLowerCase().endsWith(`.min${ext}`)) {
      let size;
      try {
        size = statSync8(join9(root, rel)).size;
      } catch {
        continue;
      }
      if (size === 0 || size > MAX_TEXT_BYTES) continue;
      if (bytesRead + size > locBudgetBytes) {
        estimate.push([lang, size]);
        continue;
      }
      let buf;
      try {
        buf = readFileSync4(join9(root, rel));
      } catch {
        continue;
      }
      bytesRead += buf.length;
      const n = codeLines(buf);
      if (n) {
        linesRead += n;
        locByLang.set(lang, (locByLang.get(lang) ?? 0) + n);
      }
    }
  }
  const bytesPerLine = linesRead > 0 ? bytesRead / linesRead : FALLBACK_BYTES_PER_LINE;
  for (const [lang, size] of estimate) locByLang.set(lang, (locByLang.get(lang) ?? 0) + Math.ceil(size / bytesPerLine));
  const p = {
    files: files.all.size,
    locExact: estimate.length === 0,
    locByLang: Object.fromEntries([...locByLang].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))),
    workspaces: workspaces.size,
    maxDepth,
    contributors: contributors(root, files.git),
    instructionChars,
    areas: areas.size
  };
  return { ...p, class: classify(p, config) };
}
function classify(p, config) {
  if (CLASSES2.includes(config?.class)) return config.class;
  const { M, L, XL } = CLASS_THRESHOLDS;
  if (p.workspaces >= XL.workspaces || (config?.registries?.length ?? 0) > 0) return "XL";
  if (p.files >= L.files || p.workspaces >= L.workspaces) return "L";
  if (p.files >= M.files || p.workspaces >= M.workspaces || p.areas >= M.areas) return "M";
  return "S";
}

// src/drift.mjs
import { basename as basename5 } from "node:path";
var VERSION = String.raw`\s+v?(\d+)((?:\.(?:\d+|x))*)(?![\w.]*\w)`;
var mk = (name) => new RegExp(String.raw`(?<![\w.-])${name}${VERSION}`, "gi");
var CLAIMS = [
  { name: "nuxt", pkg: "nuxt", re: mk(String.raw`Nuxt(?:\.js)?`) },
  { name: "vue", pkg: "vue", re: mk(String.raw`Vue(?:\.js)?`) },
  { name: "react", pkg: "react", re: mk("React") },
  { name: "next", pkg: "next", re: mk(String.raw`Next(?:\.js|JS)`) },
  { name: "@angular/core", pkg: "@angular/core", re: mk("Angular") },
  { name: "typescript", pkg: "typescript", re: mk("TypeScript") },
  { name: "vite", pkg: "vite", re: mk("Vite") },
  { name: ".NET", pkg: null, re: /(?<![\w])\.NET\s+(\d+)((?:\.\d+)*)(?![\w.]*\w)/g }
];
var RANGE_AFTER = /^(?:\s*\+|\s*[/|&–—-]\s*v?\d|\s*(?:,\s*)?(?:and|or|to)\s+v?\d|\s*,\s*\d)/i;
var MAX_MAJOR = 99;
var HISTORY = /\bfrom\b.*\bto\b|\b(?:migrat\w*|upgrad\w*|legacy|deprecated|previously|formerly|instead of|moved (?:off|away from)|any ?more|no longer|(?<!\b(?:is|are|be|being|been|was|were)\s)used to)\b|→|->|=>|міграц|мігру|оновлен|застар|раніше|замість|більше не|вже не|перейшли з|переїхали з/i;
var NEGATED = /\b(?:not|never|no longer|without|avoid|avoiding)\s+(?:use\s+|using\s+)?(?:the\s+)?$/i;
var DEP_FIELDS = ["dependencies", "devDependencies", "optionalDependencies"];
var MIN_DOTNET = 5;
var inside = (dir, base) => base === "" ? dir !== "" : dir.startsWith(`${base}/`);
function rangeMajor(range) {
  const m = /^(?:[\^~=]|v)?\s*(\d+)(?:\.(?:\d+|x|\*))*(?:[-+][\w.-]+)?$/i.exec(String(range).trim());
  return m ? Number(m[1]) : null;
}
function manifestsOf(root, files) {
  const npm = /* @__PURE__ */ new Map();
  const dotnet = /* @__PURE__ */ new Map();
  for (const rel of files.all) {
    if (isExcluded(rel)) continue;
    const name = basename5(rel);
    if (name === "package.json") {
      try {
        const json = JSON.parse(readText(root, rel));
        if (json && typeof json === "object") npm.set(dirOf(rel), json);
      } catch {
      }
    } else if (name.endsWith(".csproj")) {
      const m = /<TargetFrameworks?>([^<]+)</.exec(readText(root, rel) ?? "");
      const majors = (m?.[1] ?? "").split(";").map((t) => /^net(\d+)\.\d+/.exec(t.trim())).filter(Boolean).map((x) => Number(x[1])).filter((n) => n >= MIN_DOTNET);
      if (majors.length) dotnet.set(dirOf(rel), [...dotnet.get(dirOf(rel)) ?? [], ...majors]);
    }
  }
  return { npm, dotnet };
}
function npmMajor(root, dir, pkg, range) {
  for (const d of chainUp(dir)) {
    try {
      const v = JSON.parse(readText(root, joinPath(d, `node_modules/${pkg}/package.json`)) ?? "null")?.version;
      const m = /^\d+/.exec(String(v ?? ""));
      if (m) return Number(m[0]);
    } catch {
    }
  }
  return rangeMajor(range);
}
function actualMajors(root, m, dir, claim) {
  if (claim.pkg === null) {
    for (const d of chainUp(dir)) if (m.dotnet.has(d)) return [...new Set(m.dotnet.get(d))];
    return [...new Set([...m.dotnet].filter(([d]) => inside(d, dir)).flatMap(([, v]) => v))];
  }
  const declared = (d) => {
    const json = m.npm.get(d);
    const field = DEP_FIELDS.find((f) => typeof json?.[f]?.[claim.pkg] === "string");
    return field ? npmMajor(root, d, claim.pkg, json[field][claim.pkg]) : void 0;
  };
  for (const d of chainUp(dir)) {
    const v = declared(d);
    if (v !== void 0) return v === null ? [] : [v];
  }
  const below2 = [...m.npm.keys()].filter((d) => inside(d, dir)).map(declared);
  return [...new Set(below2.filter((v) => v != null))];
}
function frameworkDrift(root, files, texts) {
  const m = manifestsOf(root, files);
  const cache = /* @__PURE__ */ new Map();
  const actualFor = (dir, claim) => {
    const key = `${dir}\0${claim.name}`;
    if (!cache.has(key)) cache.set(key, actualMajors(root, m, dir, claim));
    return cache.get(key);
  };
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const { path, line, text: text2 } of proseLinesOf(texts)) {
    if (HISTORY.test(text2)) continue;
    for (const claim of CLAIMS) {
      for (const hit of text2.matchAll(claim.re)) {
        const end = hit.index + hit[0].length;
        if (RANGE_AFTER.test(text2.slice(end)) || NEGATED.test(text2.slice(0, hit.index))) continue;
        const claimed = Number(hit[1]);
        if (claimed > MAX_MAJOR || claim.pkg === null && claimed < MIN_DOTNET) continue;
        const majors = actualFor(dirOf(path), claim);
        if (majors.length === 0 || majors.includes(claimed)) continue;
        const id = `${path}:${line}:${claim.name}:${claimed}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ path, line, name: claim.name, claimed, actual: Math.max(...majors) });
      }
    }
  }
  return out.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line);
}

// src/interop.mjs
import { basename as basename6 } from "node:path";
var INSTRUCTION_NAMES = /* @__PURE__ */ new Set(["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md", "GEMINI.md", "copilot-instructions.md"]);
var AGENT_DIRS = /(?:^|\/)\.(?:claude|cursor|windsurf|gemini|codex|clinerules|roo|kilocode|amazonq|augment|junie|github|opencode)\//;
var RULE_EXT = /\.(?:md|mdc|txt)$/i;
var HEADER_LINES = 5;
var GENERATOR_WORD = /\b(?:generated|auto-?generated|managed|synced|synchroni[sz]ed|created|produced|written|source|do not edit|don'?t edit)\b/i;
var TOOLS = { ruler: /\bruler\b/i, rulesync: /\brulesync\b/i };
var TOOL_PACKAGES = { ruler: "@intellectronica/ruler", rulesync: "rulesync" };
function isInstructionFile(rel) {
  if (rel.startsWith(".ruler/") || rel.startsWith(".rulesync/")) return false;
  return INSTRUCTION_NAMES.has(basename6(rel)) || AGENT_DIRS.test(rel) && RULE_EXT.test(rel);
}
function generatorOf(text2) {
  for (const line of text2.split("\n", HEADER_LINES)) {
    if (!GENERATOR_WORD.test(line)) continue;
    for (const [tool, re] of Object.entries(TOOLS)) if (re.test(line)) return tool;
  }
  return null;
}
function declaredInRootPackage(root, files, tool) {
  if (!files.all.has("package.json")) return false;
  try {
    const json = JSON.parse(readText(root, "package.json"));
    return ["dependencies", "devDependencies"].some((f) => json?.[f]?.[TOOL_PACKAGES[tool]] !== void 0);
  } catch {
    return false;
  }
}
function interop(root, files) {
  const used = { ruler: false, rulesync: false };
  const generated = [];
  const claudeDirs = /* @__PURE__ */ new Set();
  const agents = [];
  for (const rel of files.all) {
    if (isExcluded(rel)) continue;
    if (rel.startsWith(".ruler/") || basename6(rel) === "ruler.toml") used.ruler = true;
    if (rel.startsWith(".rulesync/") || /^rulesync\.jsonc?$/.test(rel)) used.rulesync = true;
    const name = basename6(rel);
    if (name === "CLAUDE.md") claudeDirs.add(areaOf(rel));
    if (name === "AGENTS.md") agents.push(rel);
    if (!isInstructionFile(rel)) continue;
    const tool = generatorOf(readText(root, rel) ?? "");
    if (tool) {
      generated.push(rel);
      used[tool] = true;
    }
  }
  for (const tool of Object.keys(used)) if (!used[tool] && declaredInRootPackage(root, files, tool)) used[tool] = true;
  const covered = (rel) => chainUp(dirOf(rel)).some((d) => claudeDirs.has(d));
  return {
    ruler: used.ruler,
    rulesync: used.rulesync,
    generated: generated.sort(),
    agentsMdEffective: agents.filter((rel) => !covered(rel)).sort()
  };
}

// src/overlap.mjs
var PRETTIER_FILES = [
  "package.json",
  ".prettierrc",
  ".prettierrc.json",
  ".prettierrc.yaml",
  ".prettierrc.yml",
  ".prettierrc.json5",
  ".prettierrc.toml",
  ".prettierrc.js",
  ".prettierrc.cjs",
  ".prettierrc.mjs",
  ".prettierrc.ts",
  ".prettierrc.cts",
  ".prettierrc.mts",
  "prettier.config.js",
  "prettier.config.cjs",
  "prettier.config.mjs",
  "prettier.config.ts",
  "prettier.config.cts",
  "prettier.config.mts"
];
var PRETTIER_KEYS = ["semi", "singleQuote", "tabWidth", "trailingComma", "printWidth"];
var EDITORCONFIG_KEYS = ["indent_size", "max_line_length"];
var TSCONFIG_FILES = ["tsconfig.json", "tsconfig.base.json"];
var CSPROJ_FILES = /(?:\.csproj|^Directory\.Build\.props)$/;
var TOPICS = [
  { re: /\bindent\w*|\b(?:\d+|two|four)[-\s]?(?:space|tab)s?\b|\buse\s+(?:spaces|tabs)\b|\b(?:spaces|tabs)\s+(?:for|instead|over|not)\b|відступ/i, keys: [["editorconfig", "indent_size"], ["prettier", "tabWidth"]] },
  { re: /\bsemi-?colons?\b|крапк\w*\s+з\s+комою/i, keys: [["prettier", "semi"]] },
  { re: /\b(?:single|double)[-\s]quotes?\b|\bquote\s+style\b|лапк/i, keys: [["prettier", "singleQuote"]] },
  { re: (line) => /\bstrict\b/i.test(line) && /\b(?:typescript|tsconfig|ts)\b|strict mode/i.test(line), keys: [["tsconfig", "strict"]] },
  { re: /\btrailing[-\s]commas?\b/i, keys: [["prettier", "trailingComma"]] },
  { re: /\bline[-\s]?(?:length|width)\b|\b\d+\s*(?:chars|characters|columns?)\s*(?:per|a|\/)\s*line\b|\bmax[-\s]line\b|довжин\w+\s+рядка/i, keys: [["editorconfig", "max_line_length"], ["prettier", "printWidth"]] },
  { re: /\bnullab/i, keys: [["csproj", "Nullable"]] }
];
function literal(raw) {
  const v = raw.replace(/\s*(?:\/\/|#).*$/, "").trim().replace(/,$/, "");
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(v)) return Number(v);
  const q = /^(['"`])(.*)\1$/.exec(v);
  return q ? q[2] : v;
}
var show = (v) => typeof v === "string" ? JSON.stringify(v) : String(v);
function fromLines(text2, keys) {
  const out = {};
  for (const k of keys) {
    const m = new RegExp(`^\\s*"?${k}"?\\s*[:=]\\s*(.+)$`, "m").exec(text2);
    if (m) out[k] = literal(m[1]);
  }
  return out;
}
function fromObjectLiteral(text2, keys) {
  const out = {};
  for (const k of keys) {
    const m = new RegExp(`(?:^|[\\s{,])['"]?${k}['"]?\\s*:\\s*([^,}\\n]+)`).exec(text2);
    if (m) out[k] = literal(m[1]);
  }
  return out;
}
function fromJson(obj, keys) {
  const out = {};
  for (const k of keys) if (obj && typeof obj === "object" && ["boolean", "number", "string"].includes(typeof obj[k])) out[k] = obj[k];
  return out;
}
function configOverlap(root, files, texts) {
  const cache = /* @__PURE__ */ new Map();
  const memo = (key, make) => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key);
  };
  const has = (rel) => files.all.has(rel);
  const prettierAt = (dir) => memo(`prettier:${dir}`, () => {
    for (const name of PRETTIER_FILES) {
      const rel = joinPath(dir, name);
      if (!has(rel)) continue;
      const text2 = readText(root, rel);
      if (text2 === null) continue;
      let values;
      if (name === "package.json") {
        let obj = null;
        try {
          obj = JSON.parse(text2).prettier;
        } catch {
        }
        if (!obj || typeof obj !== "object") continue;
        values = fromJson(obj, PRETTIER_KEYS);
      } else if (/\.(?:[cm]?[jt]s)$/.test(name)) {
        values = fromObjectLiteral(text2, PRETTIER_KEYS);
      } else if (/(?:ya?ml|toml)$/.test(name)) {
        values = fromLines(text2, PRETTIER_KEYS);
      } else {
        try {
          values = fromJson(JSON.parse(text2), PRETTIER_KEYS);
        } catch {
          values = fromLines(text2, PRETTIER_KEYS);
        }
      }
      return { path: rel, values };
    }
    return null;
  });
  const editorconfigAt = (dir) => memo(`ec:${dir}`, () => {
    const rel = joinPath(dir, ".editorconfig");
    const text2 = has(rel) ? readText(root, rel) : null;
    if (text2 === null) return null;
    const values = {};
    for (const k of EDITORCONFIG_KEYS) {
      const m = new RegExp(`^\\s*${k}\\s*=\\s*(\\S+)`, "mi").exec(text2);
      if (m && !/^(?:off|unset)$/i.test(m[1])) values[k] = literal(m[1]);
    }
    return { path: rel, values };
  });
  const tsconfigAt = (dir) => memo(
    `ts:${dir}`,
    () => TSCONFIG_FILES.filter((n) => has(joinPath(dir, n))).map((n) => {
      const rel = joinPath(dir, n);
      const text2 = (readText(root, rel) ?? "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      const m = /"strict"\s*:\s*(true|false)/.exec(text2);
      return { path: rel, values: m ? { strict: m[1] === "true" } : {} };
    })
  );
  const nullableCandidates = (dir) => memo(`cs:${dir}`, () => {
    const dirs = chainUp(dir);
    const below2 = [...files.all].filter((f) => (dir === "" || f.startsWith(`${dir}/`)) && !dirs.includes(dirOf(f))).sort();
    const inChain = [...files.all].filter((f) => dirs.includes(dirOf(f)) && CSPROJ_FILES.test(f.split("/").pop()));
    const order = [
      ...dirs.flatMap((d) => inChain.filter((f) => dirOf(f) === d).sort()),
      ...below2.filter((f) => CSPROJ_FILES.test(f.split("/").pop()))
    ];
    for (const rel of order) {
      const m = /<Nullable>\s*([^<\s]+)\s*<\/Nullable>/i.exec(readText(root, rel) ?? "");
      if (m) return { path: rel, values: { Nullable: m[1] } };
    }
    return null;
  });
  const resolve6 = (dir, kind, key) => {
    if (kind === "csproj") {
      const c = nullableCandidates(dir);
      return c ? `${c.path} ${key} = ${c.values[key]}` : null;
    }
    for (const d of chainUp(dir)) {
      if (kind === "prettier") {
        const c = prettierAt(d);
        if (c) return key in c.values ? `${c.path} ${key} = ${show(c.values[key])}` : null;
        continue;
      }
      const cands = kind === "editorconfig" ? [editorconfigAt(d)] : tsconfigAt(d);
      for (const c of cands) if (c && key in c.values) return `${c.path} ${key} = ${show(c.values[key])}`;
    }
    return null;
  };
  const out = [];
  for (const { path, line, text: text2 } of proseLinesOf(texts)) {
    const ruleText = text2.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").trim();
    if (ruleText === "") continue;
    for (const topic of TOPICS) {
      if (!(typeof topic.re === "function" ? topic.re(text2) : topic.re.test(text2))) continue;
      const by = topic.keys.map(([kind, key]) => resolve6(dirOf(path), kind, key)).filter(Boolean);
      if (by.length) out.push({ path, line, ruleText, enforcedBy: by.join("; ") });
    }
  }
  return out.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line);
}

// src/verdicts.mjs
function keptBy(config) {
  const keeps = (config?.verdicts ?? []).filter((v) => v && v.decision === "keep");
  const fingerprints = new Set(keeps.filter((v) => typeof v.fingerprint === "string").map((v) => v.fingerprint));
  const enforced = (id) => (config?.checks?.[id] ?? (DEFAULT_ENFORCE.includes(id) ? "enforce" : "warn")) === "enforce";
  const globs = keeps.filter((v) => typeof v.smell === "string" && v.paths !== void 0 && !enforced(v.smell)).map((v) => ({ smell: v.smell, match: ignoreMatcher(typeof v.paths === "string" ? [v.paths] : v.paths) }));
  const targets = (f) => [f.file, typeof f.startDir === "string" ? f.startDir === "" ? "." : f.startDir : null].filter((t) => typeof t === "string");
  return (f) => fingerprints.has(f.fingerprint) || globs.some((g) => g.smell === f.id && targets(f).some((t) => g.match(t)));
}

// src/findings/common.mjs
import { createHash as createHash2 } from "node:crypto";
var BUILD_DIRS = /* @__PURE__ */ new Set(["dist", "build", "out", ".next", "coverage", "node_modules"]);
var underBuildDir = (path) => typeof path === "string" && path.split("/").slice(0, -1).some((s) => BUILD_DIRS.has(s));
var PROSE_EXT = /\.(?:md|mdx|markdown|txt)$/i;
var ARCHIVE_DIR = /(?:^|\/)(?:archive|archived|handoffs?|old|deprecated)\//i;
var permissionCount = (settings, list3) => Array.isArray(settings?.permissions?.[list3]) ? settings.permissions[list3].length : 0;
function fingerprint(id, file, key) {
  return createHash2("sha1").update(`${id}|${file}|${key}`).digest("hex").slice(0, 12);
}
function finding(id, { file, line = null, key, message, evidence, tokens = null, label = "estimated", confidence = "high", severity }) {
  const c = byId(id);
  if (!c) throw new Error(`unknown finding id ${id}`);
  if (key === void 0 || key === null) throw new Error(`finding ${id} needs a key`);
  const f = {
    id,
    smell: c.name,
    severity: severity ?? c.severity,
    confidence,
    file: file ?? null,
    line: line ?? null,
    message: redactSecretsStrict(message),
    evidence: redactSecretsStrict(evidence),
    tokens,
    label
  };
  f.fingerprint = fingerprint(id, f.file, String(key));
  return f;
}
var fmt = (n) => Number(n).toLocaleString("en-US");
function quote(text2) {
  const t = redactSecretsStrict(String(text2 ?? "")).trim();
  return `"${t.length > 160 ? `${t.slice(0, 157)}…` : t}"`;
}
function lineOf(text2, re) {
  const i = String(text2 ?? "").split("\n").findIndex((l) => re.test(l));
  return i === -1 ? null : i + 1;
}
var lineAt = (text2, n) => String(text2 ?? "").split("\n")[n - 1] ?? "";
var plural = (n, one, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;
var inTemplateDir = (core, path) => typeof path === "string" && (core.templateDirs ?? []).some((d) => path === d || path.startsWith(`${d}/`));
function atStartDir(f, dir) {
  Object.defineProperty(f, "startDir", { value: dir, enumerable: false });
  return f;
}

// src/findings/loading.mjs
import { posix as posix4 } from "node:path";
var BIG_IMPORT_TOKENS = 1e3;
var LATE_SHARE = 0.7;
var NEAR_CAP_SHARE = 0.5;
function importSite(root, importer, path) {
  const disk = readText(root, importer);
  if (disk === null) return { line: null, target: path };
  const { text: text2, lineMap } = stripHtmlCommentsMapped(disk);
  for (const { target, line } of extractImports(text2)) {
    if (target.startsWith("~/") || target.startsWith("/")) continue;
    if (posix4.normalize(posix4.join(dirOf(importer), target)) === path) return { line: lineMap[line - 1] ?? line, target };
  }
  return { line: null, target: path };
}
var configuredWindow = (config) => config.contextWindow <= 2e5 ? "200K" : "1M";
function cutsByPath(core) {
  const { config, loc, root } = core;
  const out = /* @__PURE__ */ new Map();
  const add = (path, chars, window, limit, t) => {
    if (!out.has(path)) out.set(path, { chars, cuts: [] });
    const e = out.get(path);
    if (!e.cuts.some((c) => c.window === window)) e.cuts.push({ window, limit, t });
  };
  const limitOf = (w) => w === configuredWindow(config) ? config.truncationLimit : config.truncationLimit200k;
  for (const d of core.startDirs) {
    for (const a of d.lazy) {
      for (const c of a.truncation) {
        const f = a.files.find((x) => x.path === c.path);
        add(c.path, f?.chars ?? 0, c.window, limitOf(c.window), c.t);
      }
    }
    for (const r of d.pathRules) {
      if (r.parseError || r.chars <= Math.min(config.truncationLimit, config.truncationLimit200k)) continue;
      const disk = readText(root, r.path);
      if (disk === null) continue;
      const fm = parseFrontmatter(disk);
      const offset = disk.split("\n").length - fm.body.split("\n").length;
      const { text: text2, lineMap } = stripHtmlCommentsMapped(fm.body);
      const limits = [{ limit: config.truncationLimit, window: configuredWindow(config) }];
      if (config.truncationLimit200k < config.truncationLimit) limits.push({ limit: config.truncationLimit200k, window: "200K" });
      for (const { limit, window } of limits) {
        const t = truncation(text2, limit, loc.safety);
        if (!t) continue;
        t.cutLine = (lineMap[t.cutLine - 1] ?? t.cutLine) + offset;
        for (const h of t.lostSafetyHits) h.line = (lineMap[h.line - 1] ?? h.line) + offset;
        add(r.path, r.chars, window, limit, t);
      }
    }
  }
  return out;
}
function hitLines(hits) {
  const m = /* @__PURE__ */ new Map();
  for (const h of hits) m.set(h.line, [...m.get(h.line) ?? [], h.word]);
  return [...m].map(([line, words]) => ({ line, words })).sort((a, b) => a.line - b.line);
}
function truncationFindings(core, cuts) {
  const out = [];
  const win = configuredWindow(core.config);
  for (const [path, { chars, cuts: list3 }] of cuts) {
    const disk = readText(core.root, path) ?? "";
    const main = list3.find((c) => c.window === win);
    if (main) {
      const lines = hitLines(main.t.lostSafetyHits);
      const other = list3.find((c) => c !== main);
      const line = lines.length ? lines[0].line : main.t.cutLine + 1;
      let message = `${path} is ${fmt(chars)} chars; on ${win}-window models Claude Code delivers only lines 1-${fmt(main.t.cutLine)}, so ${fmt(main.t.lostChars)} chars never reach the model`;
      message += lines.length ? `, including ${plural(lines.length, "safety rule line")}.` : ".";
      if (other) message += ` On ${other.window}-window models the cut comes after line ${fmt(other.t.cutLine)}.`;
      const evidence = lines.length ? `${path}:${lines[0].line}: ${quote(lineAt(disk, lines[0].line))} (past the cut at line ${main.t.cutLine}; limit ${fmt(main.limit)} chars)` : `${path}: ${fmt(chars)} chars delivered against a limit of ${fmt(main.limit)} (${win} window); cut after line ${main.t.cutLine}`;
      out.push(finding("PB003", { file: path, line, key: "truncation", message, evidence, severity: lines.length ? "critical" : "high" }));
    } else {
      const c = list3[0];
      const lines = hitLines(c.t.lostSafetyHits);
      let message = `${path} is ${fmt(chars)} chars; on ${c.window}-window models Claude Code cuts it after line ${fmt(c.t.cutLine)} (limit ${fmt(c.limit)} chars) and ${fmt(c.t.lostChars)} chars are lost`;
      message += lines.length ? `, including ${plural(lines.length, "safety rule line")}.` : ".";
      message += ` Models with the configured ${win} window get the whole file.`;
      const evidence = lines.length ? `${path}:${lines[0].line}: ${quote(lineAt(disk, lines[0].line))} (past the ${c.window} cut at line ${c.t.cutLine})` : `${path}: ${fmt(chars)} chars against the ${c.window}-window limit of ${fmt(c.limit)}; cut after line ${c.t.cutLine}`;
      out.push(finding("PB003", { file: path, line: c.t.cutLine + 1, key: "truncation", message, evidence, severity: "medium" }));
    }
  }
  return out;
}
function isAgentsMdBridge(importer, path) {
  if (posix4.basename(importer) !== "CLAUDE.md") return false;
  return path === joinPath(areaOf(importer), "AGENTS.md") || path === joinPath(dirOf(importer), "AGENTS.md");
}
var DATA_EXT = /\.(?:ya?ml|json)$/i;
var GENERIC_KEYS = /* @__PURE__ */ new Set(["name", "path", "type", "id", "title", "description", "value", "key", "items", "list", "data"]);
var MAX_RELYING_LINES = 5;
function dataKeys(text2) {
  const keys = /* @__PURE__ */ new Set();
  for (const m of text2.matchAll(/^[ \t-]*([A-Za-z_][\w-]{2,})\s*:(?!\/\/)/gm)) keys.add(m[1]);
  for (const m of text2.matchAll(/"([A-Za-z_][\w-]{2,})"\s*:/g)) keys.add(m[1]);
  for (const k of [...keys]) if (GENERIC_KEYS.has(k.toLowerCase())) keys.delete(k);
  return keys;
}
function linesRelyingOn(core, d, importedPath, keys) {
  const out = [];
  if (keys.size === 0) return out;
  for (const f of d.startup) {
    if (f.path === importedPath || f.status !== "ok" || f.personal || !PROSE_EXT.test(f.path)) continue;
    const text2 = readText(core.root, f.path);
    if (text2 === null) continue;
    text2.split("\n").forEach((line, i) => {
      const named = /* @__PURE__ */ new Set();
      for (const m of line.matchAll(/`([^`]+)`/g)) {
        if (/\/|:\/\//.test(m[1])) continue;
        for (const w of m[1].match(/[A-Za-z_][\w-]*/g) ?? []) if (keys.has(w)) named.add(w);
      }
      if (named.size) out.push({ file: f.path, line: i + 1, keys: [...named] });
    });
  }
  return out;
}
function importFindings(core) {
  const out = [];
  const recordPaths = new Set(core.adr.records.map((r) => r.path));
  const embedded = new Set(core.adr.embedded.map((e) => e.path));
  const seenMissing = /* @__PURE__ */ new Set();
  const seenEager = /* @__PURE__ */ new Set();
  for (const d of core.startDirs) {
    for (const f of [...d.startup, ...d.lazy.flatMap((a) => a.files)]) {
      const key = `${f.importedBy}>${f.path}`;
      if (f.reason !== "import" || f.personal || f.status !== "missing" || seenMissing.has(key) || inTemplateDir(core, f.importedBy)) continue;
      seenMissing.add(key);
      const site = importSite(core.root, f.importedBy, f.path);
      out.push(finding("PB007", {
        key: `@${f.path}`,
        file: f.importedBy,
        line: site.line,
        message: `${f.importedBy} imports @${site.target}, which does not exist in the repository.`,
        evidence: `${f.importedBy}${site.line ? `:${site.line}` : ""}: @${site.target} → ${f.path} (not found)`
      }));
    }
    for (const f of d.startup) {
      const key = `${f.importedBy}>${f.path}`;
      if (f.reason !== "import" || f.personal || f.status !== "ok" || seenEager.has(key)) continue;
      if (isAgentsMdBridge(f.importedBy, f.path)) continue;
      const data = !PROSE_EXT.test(f.path);
      const history = recordPaths.has(f.path) || embedded.has(f.path) || ARCHIVE_DIR.test(f.path);
      const big = f.tokens >= BIG_IMPORT_TOKENS;
      if (!data && !history && !big) continue;
      seenEager.add(key);
      const site = importSite(core.root, f.importedBy, f.path);
      const kind = history ? "decision history or an archive" : data ? "a data file" : "a large document";
      const relying = DATA_EXT.test(f.path) ? linesRelyingOn(core, d, f.path, dataKeys(readText(core.root, f.path) ?? "")) : [];
      const relyKeys = [...new Set(relying.flatMap((r) => r.keys))].slice(0, 3);
      const relyNote = relying.length ? ` ${plural(relying.length, "start-file line")} ${relying.length === 1 ? "names" : "name"} its keys (${relyKeys.map((k) => `\`${k}\``).join(", ")}): ${relying.length === 1 ? "it loses" : "they lose"} that data when the import goes; move what ${relying.length === 1 ? "it needs" : "they need"} into the start file.` : "";
      out.push({ ...finding("PB001", {
        key: f.path,
        file: f.importedBy,
        line: site.line,
        message: `${f.importedBy} imports ${f.path} (${kind}) with @: its ${fmt(f.tokens)} estimated tokens load at every session start, and an import does not defer loading.${relyNote}`,
        evidence: `${f.importedBy}${site.line ? `:${site.line}` : ""}: @${site.target} → ${f.path}, ${fmt(f.chars)} chars, hop ${f.hop}${relying.length ? `; relies on its keys: ${relying.slice(0, MAX_RELYING_LINES).map((r) => `${r.file}:${r.line}`).join(", ")}${relying.length > MAX_RELYING_LINES ? ` and ${relying.length - MAX_RELYING_LINES} more` : ""}` : ""}`,
        tokens: f.tokens,
        severity: big ? "high" : "medium"
      }), importedPath: f.path });
    }
  }
  return out;
}
function bloatFindings(core, cuts) {
  const out = [];
  const { claudeMdLineWarn, lazyCharWarn } = core.config;
  const startup = /* @__PURE__ */ new Map();
  const lazy = /* @__PURE__ */ new Map();
  for (const d of core.startDirs) {
    for (const f of d.startup) if (f.status === "ok" && !f.personal && PROSE_EXT.test(f.path)) startup.set(f.path, f);
    for (const a of d.lazy) for (const f of a.files) if (f.status === "ok" && !f.personal && f.reason !== "skill-listing") lazy.set(f.path, f);
  }
  const root = core.startDirs.find((d) => d.dir === "");
  const everySession = root ? new Set(root.startup.map((f) => f.path)) : new Set(startup.keys());
  const done = /* @__PURE__ */ new Set();
  for (const [path, f] of [...startup, ...lazy]) {
    if (done.has(path) || cuts.has(path)) continue;
    done.add(path);
    const isClaudeMd = path === "CLAUDE.md" || path.endsWith("/CLAUDE.md");
    if ((startup.has(path) || isClaudeMd) && f.lines > claudeMdLineWarn) {
      out.push(finding("PB002", {
        key: "lines",
        file: path,
        line: null,
        message: `${path} has ${fmt(f.lines)} lines (${fmt(f.tokens)} estimated tokens); the documented target is under ${claudeMdLineWarn} lines per CLAUDE.md file.`,
        evidence: `${path}: ${fmt(f.lines)} lines, ${fmt(f.chars)} chars as delivered${everySession.has(path) ? ", loaded at session start" : startup.has(path) ? ", loaded at session start only in its area, and on first touch of it" : ", loaded on first touch of its area"}`,
        tokens: f.tokens,
        severity: everySession.has(path) ? "medium" : "low"
      }));
    } else if (!startup.has(path) && f.chars > lazyCharWarn) {
      out.push(finding("PB002", {
        key: "lazy-size",
        file: path,
        line: null,
        message: `${path} adds ${fmt(f.chars)} chars (${fmt(f.tokens)} estimated tokens) the first time the agent touches its area.`,
        evidence: `${path}: ${fmt(f.chars)} chars as delivered, warning threshold ${fmt(lazyCharWarn)}`,
        tokens: f.tokens
      }));
    }
  }
  return out;
}
function lateSafetyFindings(core) {
  const out = [];
  const limit = core.config.truncationLimit;
  const lazyFiles = core.startDirs.flatMap((d) => d.lazy.flatMap((a) => a.files.map((f) => f.path)));
  const rules = new Set(core.startDirs.flatMap((d) => d.pathRules.filter((r) => !r.parseError).map((r) => r.path)));
  const loaded2 = /* @__PURE__ */ new Set([...lazyFiles, ...rules]);
  for (const [path, { text: text2 }] of core.texts) {
    if (!loaded2.has(path)) continue;
    const injected = stripHtmlCommentsMapped(rules.has(path) ? parseFrontmatter(text2).body : text2).text;
    const chars = charCount(injected);
    if (chars < limit * NEAR_CAP_SHARE || chars > limit) continue;
    const total = text2.replace(/\n$/, "").split("\n").length;
    if (total <= core.config.claudeMdLineWarn) continue;
    const from = Math.ceil(total * LATE_SHARE);
    const late = [];
    for (const { line, text: l } of proseLinesOf(/* @__PURE__ */ new Map([[path, text2]]))) {
      if (line <= from) continue;
      if (core.loc.safety.some((re) => re.test(l))) late.push({ line, text: l });
    }
    if (late.length === 0) continue;
    out.push(finding("PB004", {
      key: "late-safety",
      file: path,
      line: late[0].line,
      message: `${path} has ${plural(late.length, "safety rule line")} in its last 30% (after line ${fmt(from)} of ${fmt(total)}), and at ${fmt(chars)} chars it is past half of the ${fmt(limit)}-char cap that would cut that tail first.`,
      evidence: `${path}:${late[0].line}: ${quote(late[0].text)}`,
      confidence: "medium"
    }));
  }
  return out;
}
function ruleFindings(core) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const d of core.startDirs) {
    for (const r of d.pathRules) {
      if (seen.has(r.path)) continue;
      seen.add(r.path);
      const disk = readText(core.root, r.path) ?? "";
      if (r.parseError) {
        const line = Number(/^line (\d+)/.exec(r.parseError)?.[1] ?? 1);
        out.push(finding("PB010", {
          key: "frontmatter",
          file: r.path,
          line,
          message: `${r.path} has frontmatter that does not parse, so its paths are ignored and the rule loads at every session start (${fmt(r.tokens)} estimated tokens).`,
          evidence: `${r.path}:${line}: ${r.parseError.replace(/^line \d+: /, "")}`,
          tokens: r.tokens
        }));
        continue;
      }
      const pathsLine = lineOf(disk, /^paths\s*:/);
      for (const glob of r.globs.filter(isMixedConcern)) {
        out.push(finding("PB009", {
          key: `glob:${glob}`,
          file: r.path,
          line: pathsLine,
          message: `${r.path} loads on every ${glob} file; that file type mixes markup and logic, so the rule also loads for changes it is not about.`,
          evidence: `${r.path}${pathsLine ? `:${pathsLine}` : ""}: paths ${glob}, ${fmt(r.matchCount)} tracked files match`,
          confidence: "medium"
        }));
      }
      if (r.matchCount > 30 && (r.mixedConcern || r.matchShare >= 0.5)) {
        const pct = Math.round(r.matchShare * 100);
        out.push(finding("PB006", {
          key: "over-loading",
          file: r.path,
          line: pathsLine,
          message: `${r.path} (${fmt(r.tokens)} estimated tokens) loads on ${fmt(r.matchCount)} tracked files, ${pct}% of the files under its directory${r.mixedConcern ? ", through a mixed-concern glob" : ""}.`,
          evidence: `${r.path}: paths ${r.globs.join(", ")}; ${fmt(r.matchCount)} matches, share ${pct}%`,
          tokens: r.tokens,
          confidence: r.mixedConcern && r.tokens >= 500 ? "medium" : "low"
        }));
      }
    }
  }
  return out;
}
var MAX_BELOW_NAMED = 5;
var isAncestor = (dir, other) => dir !== other && (dir === "" || other.startsWith(`${dir}/`));
function budgetFindings(core) {
  const committedOf = (d) => d.startup.filter((f) => f.status === "ok" && !f.personal && (!core.files.git || core.files.tracked.has(f.path)));
  const over = core.startDirs.filter((d) => d.budget.limit !== null && d.budget.tokens > d.budget.limit);
  const parentOf = /* @__PURE__ */ new Map();
  for (const d of core.startDirs) {
    const ancestors = core.startDirs.filter((p) => isAncestor(p.dir, d.dir));
    parentOf.set(d.dir, ancestors.sort((x, y) => y.dir.length - x.dir.length)[0] ?? null);
  }
  const reported = /* @__PURE__ */ new Set();
  for (const d of over) {
    const parent = parentOf.get(d.dir);
    if (parent === null) {
      reported.add(d.dir);
      continue;
    }
    const fromParent = new Set(committedOf(parent).map((f) => f.path));
    const inherited = committedOf(d).filter((f) => fromParent.has(f.path)).reduce((n, f) => n + f.tokens, 0);
    const own = d.budget.tokens - inherited;
    if (inherited <= d.budget.limit || own > d.budget.limit) reported.add(d.dir);
  }
  const below2 = new Map([...reported].map((dir) => [dir, []]));
  for (const d of over) {
    if (reported.has(d.dir)) continue;
    let up = parentOf.get(d.dir);
    while (up !== null && !reported.has(up.dir)) up = parentOf.get(up.dir);
    if (up === null) {
      reported.add(d.dir);
      below2.set(d.dir, []);
    } else below2.get(up.dir).push(d.dir);
  }
  const byDir = new Map(over.map((d) => [d.dir, d]));
  const make = (d, dirs) => {
    const b = d.budget;
    const committed = committedOf(d);
    const own = joinPath(d.dir, "CLAUDE.md");
    const file = committed.some((f) => f.path === own) ? own : committed[0]?.path ?? null;
    const top = [...committed].sort((a, b2) => b2.tokens - a.tokens).slice(0, 3).map((f) => `${f.path} ${fmt(f.tokens)}`);
    const clearOf = (x) => x.budget.tokens > x.budget.limit * 1.2;
    const folded = dirs.map((x) => byDir.get(x));
    const clear = clearOf(d) || folded.some(clearOf);
    const largest = folded.reduce((m, x) => x.budget.tokens > (m?.budget.tokens ?? b.tokens) ? x : m, null);
    const named = dirs.slice(0, MAX_BELOW_NAMED).map(showDir).join(", ") + (dirs.length > MAX_BELOW_NAMED ? ` and ${dirs.length - MAX_BELOW_NAMED} more` : "");
    const tail = dirs.length ? ` The same files also load in ${plural(dirs.length, "start directory", "start directories")} below it (${named}), which add their own files on top${largest ? `; the largest, ${showDir(largest.dir)}, loads ${fmt(largest.budget.tokens)}` : ""}.` : "";
    return atStartDir(finding("PB018", {
      key: `start:${d.dir}`,
      file,
      line: null,
      message: `A session started in ${showDir(d.dir)} loads ${fmt(b.tokens)} estimated tokens of committed instructions before the first prompt; the class ${b.class} budget is ${fmt(b.limit)}${clearOf(d) ? "" : " (over by less than the estimate's 20% error margin)"}.${tail}`,
      evidence: `largest startup files (estimated tokens): ${top.join("; ")}`,
      tokens: b.tokens - b.limit,
      severity: clear ? "high" : "medium",
      confidence: clear ? "high" : "medium"
    }), d.dir);
  };
  const kept = keptBy(core.config);
  const out = [];
  for (const d of over) {
    if (!reported.has(d.dir)) continue;
    const dirs = (below2.get(d.dir) ?? []).sort();
    const f = make(d, dirs);
    out.push(f);
    if (dirs.length && kept(f)) for (const x of dirs) out.push(make(byDir.get(x), []));
  }
  return out;
}
function loadingFindings(core) {
  const cuts = cutsByPath(core);
  return [
    ...importFindings(core),
    ...bloatFindings(core, cuts),
    ...truncationFindings(core, cuts),
    ...lateSafetyFindings(core),
    ...ruleFindings(core),
    ...budgetFindings(core)
  ];
}

// src/findings/pointers.mjs
import { posix as posix5 } from "node:path";
var OVER_BROAD_MIN_CHARS = 1e4;
var HISTORY_WORDS = /\b(?:superseded|archived?|history|historical|previously|formerly|legacy|old|background|replaced)\b|історі|архів|застар|замінен/i;
var PLACEHOLDER2 = String.raw`(?:⚠️ TODO ⚠️|TODO|TBD|<fill[^>]*>)`;
var LINE_END = String.raw`[\s.,:;!?…)]*$`;
var PLACEHOLDER_AT_START = new RegExp(String.raw`^(?:[-*+]\s+|\d+[.)]\s+)?(?:\[[ xX]\]\s+)?${PLACEHOLDER2}(?:${LINE_END}|\s*[:—–-]\s)`);
var PLACEHOLDER_AFTER_COLON = new RegExp(String.raw`:\s*${PLACEHOLDER2}${LINE_END}`);
var PERSONAL_FILE = /(?:^|\/)(?:CLAUDE\.local\.md|\.claude\/settings\.local\.json)$/;
var CODE_SPAN2 = /(`+)(.+?)\1(?!`)/g;
var isBare = (target) => !target.replace(/^\.\//, "").includes("/");
var GENERATED_WORDS = /\b(?:generated|auto-?generated|autogenerated|gitignored|git-ignored|build output|build artifacts?)\b|\bcreated (?:by|at build)\b|\bproduced by\b/i;
var EXAMPLE_BEFORE = /(?:\be\.g\.|\bi\.e\.|\bfor (?:example|instance)|\bsuch as|\blike|\bpor ejemplo|\bzum Beispiel|наприклад|напр\.|например)[,:]?\s*(?:X(?:,\s*|\s+(?:and|or)\s+))*\W{0,2}$/i;
var OTHER_REPO = /^\W*\s+(?:in|from|of)\s+(?:`?[\w.-]+\/[\w.-]+`?(?=[\s.,;:)]|$)|(?:the\s+)?[\w.-]+\s+repo(?:sitory)?\b)/i;
var SEPARATE_REPO_BEFORE = new RegExp("(?:\\b(?:separate|another|other|different|its own)\\s+repo(?:sitory)?\\b|окрем\\p{L}*\\s+репозитор\\p{L}*|інш\\p{L}*\\s+репозитор\\p{L}*)[^;.!?]{0,60}?\\W{0,3}$", "iu");
var MD_LINK = /!?\[[^\]]*\]\([^)]*\)/g;
var ROUTE_SEGMENT = /^:[A-Za-z_]/;
var TLD = /* @__PURE__ */ new Set(["com", "org", "net", "io", "dev", "app", "design", "cloud", "ai", "co", "edu", "gov"]);
var URL_WORD = /\b(?:URL|URLs|endpoint|serves?|served|route)\b|віддає|роздає|маршрут/i;
function isHostName(seg) {
  const labels = seg.split(".");
  return labels.length >= 2 && labels.every((l) => /^[a-z0-9-]+$/.test(l)) && TLD.has(labels[labels.length - 1]);
}
var READ_CUE = new RegExp(
  String.raw`\b(?:see(?:\s+also)?|read|reads|refer(?:\s+to)?|consult|check|open|per|via|(?:details?|documented|described|defined|listed|more)\s+in|(?:is|are)\s+(?:in|at|defined\s+in|described\s+in|documented\s+in|listed\s+in)|edit|update|modify|follow|copy|add\s+to|див(?:\.|итись)?|читай)\s*(?:the\s+|file\s+)?(?:\[[^\]]*\]\()?\W{0,3}$`,
  "i"
);
var LABEL_CUE = /[a-z]{2}:\s*\W{0,2}$/;
var CREATE_CUE = /\b(?:re-?create|create|generate|scaffold|mkdir|touch)\s+(?:a\s+|the\s+|an\s+|new\s+)?\W{0,3}$/i;
var OPTIONAL_AFTER = /^\W{0,2}\s*\((?:if (?:it |the file )?(?:exists?|is present)|if present|when present|if available|optional)\)/i;
var OPTIONAL_IF_BEFORE = /\bif\s+\W{0,3}$/i;
var OPTIONAL_IF_AFTER = /^\W{0,3}\s*(?:exists?|is present|is there)\b/i;
var GONE_BEFORE = /\b(?:old|former|previous|legacy|deprecated|removed|obsolete)\s+(?:file\s+)?\W{0,3}$/i;
var GONE_AFTER = /^\W{0,3}\s*(?:(?:,|and|or)\s+X\s+)*(?:is|are|was|were|has been|have been)\s+(?:now\s+|been\s+)?(?:gone|removed|deleted|deprecated|obsolete|renamed|moved|replaced)\b/i;
var ABBREVIATED = /(?:^|\/)(?:\.\.\.|…)(?:\/|$)/;
var PLACEHOLDER_TEXT = /\[[A-Za-z]+\]|YYYY|MM-DD|<[^>]*>/;
var THIRD_PARTY = /* @__PURE__ */ new Set(["vendor", "third_party", "third-party", "node_modules", "dist", "build"]);
var REPO_DOT_DIRS = /* @__PURE__ */ new Set([".claude", ".github", ".gitlab", ".vscode", ".husky", ".devcontainer", ".circleci", ".cursor", ".idea", ".changeset", ".agents", ".codex", ".gemini"]);
var OUTPUT_DIRS = /* @__PURE__ */ new Set(["target", ".gradle", ".cache", ".turbo", ".parcel-cache"]);
var PLACEHOLDER_SEGMENT = /^(?:X{1,3}|foo|bar|baz|my-[\w-]+|your-[\w-]+|use[A-Z]\w*)$/;
var CLAUSE_END = /[;()—–]|\.\s|:\s|\s-\s/;
function clauseAround(lineText, at2, length) {
  const collapse = (t) => t.replace(CODE_SPAN2, "X");
  const beforeFull = collapse(lineText.slice(0, at2));
  let cut = -1;
  for (const m of beforeFull.matchAll(new RegExp(CLAUSE_END, "g"))) cut = m.index + m[0].length;
  const afterFull = collapse(lineText.slice(at2 + length).replace(/^`+/, ""));
  const end = afterFull.search(CLAUSE_END);
  return { before: cut === -1 ? beforeFull : beforeFull.slice(cut), after: end === -1 ? afterFull : afterFull.slice(0, end), beforeAll: beforeFull, afterAll: afterFull };
}
function suffixIndex(files) {
  const byLast = /* @__PURE__ */ new Map();
  const topLevel = /* @__PURE__ */ new Set();
  const add = (path) => {
    const last = path.slice(path.lastIndexOf("/") + 1);
    if (!byLast.has(last)) byLast.set(last, []);
    byLast.get(last).push(path);
  };
  const dirs = /* @__PURE__ */ new Set();
  for (const f of files.all) {
    topLevel.add(f.split("/")[0]);
    add(f);
    let i = f.lastIndexOf("/");
    while (i > 0) {
      const d = f.slice(0, i);
      if (dirs.has(d)) break;
      dirs.add(d);
      add(d);
      i = d.lastIndexOf("/");
    }
  }
  return { byLast, topLevel };
}
function existsBySuffix(index, target) {
  const t = target.replace(/^(?:\.\/)+/, "").replace(/^\/+/, "").replace(/\/+$/, "");
  if (t === "" || t.startsWith("../")) return false;
  const last = t.slice(t.lastIndexOf("/") + 1);
  return (index.byLast.get(last) ?? []).some((path) => path === t || path.endsWith(`/${t}`));
}
function proseReason(p, index, ctx) {
  const t = p.target.replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
  if (p.file.split("/").some((seg) => THIRD_PARTY.has(seg))) return "file of a dependency";
  if (ctx.template(p.file)) return "template to copy";
  if (t.startsWith("../") && posix5.join(posix5.dirname(p.file), t).startsWith("..")) return "outside the repository";
  const at2 = p.lineText.indexOf(p.target);
  const { before, after, beforeAll, afterAll } = at2 === -1 ? { before: "", after: "", beforeAll: "", afterAll: "" } : clauseAround(p.lineText, at2, p.target.length);
  const isLink = p.lineText.includes(`](${p.target}`) || p.lineText.includes(`](<${p.target}`);
  const segments = t.split("/");
  if (segments.includes("node_modules")) return "dependency directory";
  for (let i = 0; i < segments.length - (/\.[A-Za-z0-9]+$/.test(t) ? 1 : 0); i++) {
    const seg = segments[i];
    if (!BUILD_DIRS.has(seg) && !OUTPUT_DIRS.has(seg)) continue;
    if (i === 0 && BUILD_DIRS.has(seg) || ctx.ignored(`${segments.slice(0, i + 1).join("/")}/`)) return "build directory";
  }
  if (/[$%]|^~/.test(t)) return "environment variable or home path";
  if (/(?:^|\/)[^/]*\.local(?:\.[^/]*)?$/.test(t)) return "machine-local file";
  if (/::|\(\)$/.test(t)) return "code symbol";
  if (ABBREVIATED.test(t) || PLACEHOLDER_TEXT.test(t)) return "abbreviated path or placeholder";
  if (t.includes("/") && t.startsWith(".") && !t.startsWith("../") && !REPO_DOT_DIRS.has(segments[0]) && !index.topLevel.has(segments[0])) return "directory a tool creates at run time";
  if (segments.some((seg) => PLACEHOLDER_SEGMENT.test(seg))) return "placeholder";
  if (segments.some((seg) => ROUTE_SEGMENT.test(seg))) return "route or URL pattern";
  if (segments.length > 1 && !index.topLevel.has(segments[0]) && isHostName(segments[0])) return "host name";
  if (p.target.startsWith("/") && !p.target.startsWith("//") && URL_WORD.test(p.lineText)) return "URL path";
  if (existsBySuffix(index, p.target)) return "exists below another directory";
  const nearBefore = before.trim().split(/\s+/).slice(-6).join(" ");
  const nearAfter = after.trim().split(/\s+/).slice(0, 6).join(" ");
  if (GENERATED_WORDS.test(nearBefore) || GENERATED_WORDS.test(nearAfter)) return "generated";
  if (!isLink) {
    if (OPTIONAL_AFTER.test(afterAll) || OPTIONAL_IF_BEFORE.test(before) && OPTIONAL_IF_AFTER.test(afterAll)) return "optional file";
    if (GONE_BEFORE.test(before) || GONE_AFTER.test(after)) return "file of the past";
    if (EXAMPLE_BEFORE.test(before)) return "example";
    if (CREATE_CUE.test(before)) return "to be created";
    if (OTHER_REPO.test(p.lineText.slice(at2 + p.target.length).replace(/^[`)\]]*/, ""))) return "another repository";
    if (SEPARATE_REPO_BEFORE.test(beforeAll.replace(MD_LINK, "L"))) return "another repository";
  }
  const hasExt = /\.[A-Za-z0-9]+$/.test(t);
  if (!hasExt && !t.includes("/")) return "module specifier or name";
  if (!hasExt && t.startsWith(".")) return "user-created directory";
  if (!isLink && isBare(p.target) && !READ_CUE.test(beforeAll) && !LABEL_CUE.test(beforeAll)) return "file name in a sentence";
  return null;
}
function adrIndex(adr) {
  const records = new Map(adr.records.filter((r) => !adr.embedded.some((e) => e.path === r.path)).map((r) => [r.path, r]));
  const embedded = new Set(adr.embedded.map((e) => e.path));
  const underLocation = (path) => adr.locations.some((l) => path === l || path.startsWith(`${l}/`));
  return { records, embedded, underLocation };
}
function pointerFindings(core) {
  const out = [];
  const adr = adrIndex(core.adr);
  const ignoredByConfig = ignoreMatcher(core.config?.ignore);
  let index = null;
  const ctx = { ignored: (rel) => core.files.git && isIgnored(core.root, rel), template: (rel) => inTemplateDir(core, rel) };
  for (const p of core.pointers) {
    const at2 = `${p.file}:${p.line}`;
    const evidence = `${at2}: ${quote(p.lineText)}`;
    if (PERSONAL_FILE.test(p.path ?? p.target)) continue;
    if ((p.status === "missing" || p.status === "unshared") && p.path !== null && ignoredByConfig(p.path)) continue;
    if (p.status === "missing") {
      index ??= suffixIndex(core.files);
      if (proseReason(p, index, ctx) !== null) continue;
      const low = isBare(p.target) || underBuildDir(p.path) || core.files.git && p.path && isIgnored(core.root, p.path);
      out.push(finding("PB007", {
        key: p.target,
        file: p.file,
        line: p.line,
        message: `${p.file} points to ${p.target}, which does not exist in the repository.`,
        evidence,
        confidence: low ? "low" : "high"
      }));
      continue;
    }
    if (p.status === "unshared" && !underBuildDir(p.path)) {
      const ignored = isIgnored(core.root, p.path);
      out.push(finding("PB008", {
        key: p.target,
        file: p.file,
        line: p.line,
        message: `${p.file} points to ${p.target}, which exists only on this machine (${ignored ? "gitignored" : "untracked"}): teammates, CI and a fresh clone do not have it.`,
        evidence,
        // untracked: probably never committed (high). gitignored: kept local on purpose, perhaps made by a setup step (low).
        confidence: isBare(p.target) || ignored ? "low" : "high"
      }));
    }
    if (p.overBroad && p.targetChars !== null && p.targetChars > OVER_BROAD_MIN_CHARS) {
      out.push(finding("PB005", {
        key: p.target,
        file: p.file,
        line: p.line,
        message: `${p.file} sends the agent to ${p.target} (${fmt(p.targetChars)} chars, ${fmt(p.targetTokens)} estimated tokens) on a trigger that fires for almost any work.`,
        evidence,
        tokens: p.targetTokens
      }));
    }
    if (p.overBroad && p.path !== null && (adr.records.has(p.path) || adr.embedded.has(p.path) || adr.underLocation(p.path))) {
      const tokens = p.targetTokens ?? 0;
      out.push(finding("PB011", {
        key: `pointer:${p.target}`,
        file: p.file,
        line: p.line,
        message: `${p.file} sends the agent to decision history (${p.target}) on a trigger that fires for almost any work.`,
        evidence,
        tokens: p.targetTokens,
        severity: tokens >= 1e3 ? "high" : "medium"
      }));
    }
    if (HISTORY_WORDS.test(p.lineText)) continue;
    const record = p.path !== null ? adr.records.get(p.path) : void 0;
    if (record && isInactiveStatus(record.status)) {
      out.push(finding("PB023", {
        key: `record:${p.target}`,
        file: p.file,
        line: p.line,
        message: `${p.file} cites ${record.id} (${p.target}) as current, but its status is ${record.status}.`,
        evidence
      }));
    } else if (p.archive !== null) {
      out.push(finding("PB023", {
        key: p.target,
        file: p.file,
        line: p.line,
        message: p.archive === "dir" ? `${p.file} cites ${p.target} as current, but it lives in an archive or hand-off location.` : `${p.file} cites ${p.target} as current, but the file name is dated, which usually marks a plan or hand-off of its day.`,
        evidence,
        confidence: p.archive === "dir" ? "medium" : "low"
      }));
    }
  }
  for (const [file, { text: text2, alwaysOn }] of core.texts) {
    if (!alwaysOn) continue;
    const seen = /* @__PURE__ */ new Map();
    for (const ph of placeholders(text2, core.loc)) {
      const visible = ph.text.replace(CODE_SPAN2, (m) => " ".repeat(m.length)).trim();
      if (!PLACEHOLDER_AT_START.test(visible) && !PLACEHOLDER_AFTER_COLON.test(visible)) continue;
      const n = seen.get(ph.text) ?? 0;
      seen.set(ph.text, n + 1);
      out.push(finding("PB024", {
        key: `${ph.text}#${n}`,
        file,
        line: ph.line,
        message: `${file} loads at every session start with an unfilled placeholder: ${quote(ph.text)}.`,
        evidence: `${file}:${ph.line}: ${quote(ph.text)}`
      }));
    }
  }
  return out;
}

// src/findings/knowledge.mjs
import { execFileSync as execFileSync6 } from "node:child_process";
var KNOWN_STATUS = /^(?:accepted|proposed|rejected|deprecated|superseded)/;
var INIT_HEADER = /This file provides guidance to Claude Code \(claude\.ai\/code\) when working with code in this repository/;
var FOSSIL_LATER_COMMITS = 20;
var DRIFT_NAMES = { nuxt: "Nuxt", vue: "Vue", react: "React", next: "Next.js", "@angular/core": "Angular", typescript: "TypeScript", vite: "Vite", ".NET": ".NET" };
function historyInStartup(core) {
  const out = [];
  const records = new Set(core.adr.records.map((r) => r.path));
  const embedded = new Set(core.adr.embedded.map((e) => e.path));
  const seen = /* @__PURE__ */ new Set();
  for (const d of core.startDirs) {
    for (const f of d.startup) {
      if (f.status !== "ok" || f.personal || seen.has(f.path)) continue;
      seen.add(f.path);
      const text2 = core.texts.get(f.path)?.text ?? readText(core.root, f.path) ?? "";
      const heading = new RegExp(core.loc.adrHeading.source, "gm");
      const headings = [...stripHtmlComments(text2).matchAll(heading)].length;
      const isRecord = records.has(f.path);
      if (!isRecord && !embedded.has(f.path) && headings < 3) continue;
      const what = isRecord ? "is a decision record" : `holds ${plural(headings, "ADR heading")}`;
      out.push(finding("PB011", {
        key: "startup",
        file: f.path,
        line: null,
        message: `${f.path} ${what} and loads at every session start (${fmt(f.tokens)} estimated tokens).`,
        evidence: `${f.path}: ${f.reason === "import" ? `imported by ${f.importedBy}` : "startup file"}, ${fmt(f.chars)} chars`,
        tokens: f.tokens,
        severity: f.tokens >= 1e3 ? "high" : "medium"
      }));
    }
  }
  return out;
}
function adrFindings(core) {
  const out = [];
  const adr = core.adr;
  const embedded = new Set(adr.embedded.map((e) => e.path));
  const fileRecords = adr.records.filter((r) => !embedded.has(r.path));
  if (fileRecords.length >= 3 && adr.decisionsView === null) {
    out.push(finding("PB012", {
      key: "decisions-view",
      file: fileRecords[0].path,
      line: null,
      message: `${plural(fileRecords.length, "decision record")} in ${adr.locations.join(", ")} and no file lists them for a reader.`,
      evidence: `no index (README.md, index.md, decisions.md or ${core.config.rulesIndex}) mentions at least half of the records`,
      confidence: "medium"
    }));
  }
  const numbers = new Set(adr.records.map((r) => parseInt(r.id.slice(4), 10)));
  const withStatus = adr.records.filter((r) => r.status !== null).length;
  for (const r of adr.records) {
    if (r.status === null) {
      if (withStatus === 0) continue;
      out.push(finding("PB013", { file: r.path, line: r.line, key: `no-status:${r.id}`, message: `${r.id} (${r.title}) has no status, while ${plural(withStatus, "other record")} do.`, evidence: `${r.path}:${r.line}: no Status line or heading` }));
      continue;
    }
    const by = /^superseded by (\d+)/.exec(r.status);
    if (by && !numbers.has(parseInt(by[1], 10))) {
      out.push(finding("PB013", { file: r.path, line: r.line, key: `dangling:${r.id}`, message: `${r.id} is ${r.status}, but no record has that number.`, evidence: `${r.path}:${r.line}: status ${quote(r.status)}` }));
    } else if (!KNOWN_STATUS.test(r.status)) {
      out.push(finding("PB013", { file: r.path, line: r.line, key: `unknown:${r.id}`, message: `${r.id} has the status ${quote(r.status)}, which is not one of proposed, accepted, rejected, deprecated or superseded.`, evidence: `${r.path}:${r.line}: status ${quote(r.status)}`, confidence: "medium" }));
    }
  }
  for (const r of fileRecords) {
    if (r.hasRejectedAlternatives) continue;
    out.push(finding("PB025", {
      key: r.id,
      file: r.path,
      line: r.line,
      message: `${r.id} (${r.title}) does not list the alternatives it rejected.`,
      evidence: `${r.path}: no "Alternatives", "Options considered" or "Rejected options" heading or bold label`,
      confidence: "medium"
    }));
  }
  return out;
}
function driftFindings(core) {
  return core.drift.map((d) => {
    const name = DRIFT_NAMES[d.name] ?? d.name;
    const text2 = core.texts.get(d.path)?.text ?? readText(core.root, d.path) ?? "";
    return finding("PB014", {
      key: `${d.name}:${d.claimed}`,
      file: d.path,
      line: d.line,
      message: `${d.path} says ${name} ${d.claimed}, but the repository uses ${name} ${d.actual}.`,
      evidence: `${d.path}:${d.line}: ${quote(lineAt(text2, d.line))}`
    });
  });
}
function registryKey(reg, issue) {
  if (issue.code === "parse") return `parse:${issue.detail}`;
  const same = reg.rows.filter((r) => r.id === issue.id).map((r) => r.line).sort((a, b) => a - b);
  const subject = /check "([^"]+)"/.exec(issue.detail)?.[1] ?? /^(ADR-\d+)/.exec(issue.detail)?.[1] ?? "";
  return `${issue.id}#${same.indexOf(issue.line)}:${issue.code}:${subject}`;
}
function registryFindings(core) {
  const reg = core.registry;
  if (reg.path === null) return [];
  return reg.issues.filter((i) => i.code !== "parse" || reg.rows.length > 0).map(
    (i) => finding("PB019", {
      file: reg.path,
      line: i.line,
      key: registryKey(reg, i),
      message: `${reg.path}${i.id ? ` row ${i.id}` : ""}: ${i.detail}.`,
      evidence: `${reg.path}:${i.line}: ${quote(lineAt(readText(core.root, reg.path), i.line))}`
    })
  );
}
function git2(root, args) {
  return execFileSync6("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5e3 }).trim();
}
function fossilFindings(core) {
  if (!core.files.git || !core.files.tracked.has("CLAUDE.md")) return [];
  const text2 = readText(core.root, "CLAUDE.md") ?? "";
  if (!INIT_HEADER.test(text2)) return [];
  try {
    const commits = git2(core.root, ["log", "--format=%H", "--", "CLAUDE.md"]).split("\n").filter(Boolean);
    if (commits.length !== 1) return [];
    const later = Number(git2(core.root, ["rev-list", "--count", `${commits[0]}..HEAD`]));
    if (!(later >= FOSSIL_LATER_COMMITS)) return [];
    const line = text2.split("\n").findIndex((l) => INIT_HEADER.test(l)) + 1;
    return [
      finding("PB021", {
        key: "init",
        file: "CLAUDE.md",
        line,
        message: `CLAUDE.md still carries the /init header, has one commit in its history, and ${fmt(later)} commits came after it.`,
        evidence: `CLAUDE.md:${line}: ${quote(lineAt(text2, line))}; git log shows 1 commit for the file`,
        confidence: "medium"
      })
    ];
  } catch {
    return [];
  }
}
function knowledgeFindings(core) {
  return [...historyInStartup(core), ...adrFindings(core), ...driftFindings(core), ...registryFindings(core), ...fossilFindings(core)];
}

// src/findings/settings.mjs
import { basename as basename7 } from "node:path";
var SECRET_NAMES = {
  figma: "Figma token",
  github: "GitHub token",
  "github-pat": "GitHub token",
  gitlab: "GitLab token",
  npm: "access token (npm_…)",
  google: "Google API key",
  stripe: "Stripe key",
  sk: "API key (sk-…)",
  slack: "Slack token",
  "slack-app": "Slack app token",
  aws: "AWS access key",
  jwt: "JSON Web Token",
  bearer: "Bearer token",
  "private-key": "private key"
};
var LOCAL_ALLOW_SPRAWL = 20;
var EDIT_HOOK_EVENTS = /* @__PURE__ */ new Set(["PreToolUse", "PostToolUse"]);
var LINT_CONFIG = /^(?:\.eslintrc(?:\.\w+)?|eslint\.config\.[cm]?[jt]s|\.prettierrc(?:\.\w+)?|prettier\.config\.[cm]?[jt]s|biome\.jsonc?|\.stylelintrc(?:\.\w+)?|stylelint\.config\.[cm]?js|ruff\.toml|\.ruff\.toml|\.golangci\.ya?ml|\.rubocop\.yml|\.clang-format|rustfmt\.toml|\.rustfmt\.toml|\.swiftlint\.yml|\.php-cs-fixer(?:\.dist)?\.php|\.editorconfig-checker\.json)$/;
var LINT_SCRIPT = /^(?:lint|format|fmt|check|prettier|eslint|stylelint|biome)(?::|$)/;
var placeOf = (d) => d === "" ? "at the repository root" : `in ${d}`;
var sessionsIn = (d) => `sessions started ${placeOf(d)}`;
function sessionsInAll(dirs) {
  const places = [...dirs].sort().map(placeOf);
  return `sessions started ${places.length === 1 ? places[0] : `${places.slice(0, -1).join(", ")} and ${places[places.length - 1]}`}`;
}
function secretFindings(core) {
  return core.secrets.map((s) => {
    const where2 = !core.files.git ? "; anyone with a copy of this directory gets the credential" : s.tracked ? "; git tracks the file, so the credential is published with the repository" : "; the file is not tracked, but every tool and backup that reads it gets the credential";
    return finding("PB015", {
      file: s.file,
      line: s.line,
      key: `${s.kind}:${s.digest}`,
      message: `${s.file} holds a ${SECRET_NAMES[s.kind] ?? "credential"} (${s.masked})${where2}.`,
      evidence: `${s.file}:${s.line}: ${s.masked} (${s.kind}, masked)${s.placeholder ? "; the line has a long run of one character, which looks like a placeholder" : ""}`,
      confidence: s.placeholder ? "low" : "high"
    });
  });
}
function permissionFindings(core) {
  const out = [];
  for (const s of core.settings) {
    const localAllow = permissionCount(s.local, "allow");
    if (localAllow <= LOCAL_ALLOW_SPRAWL || permissionCount(s.shared, "allow") > 0 || permissionCount(s.shared, "deny") > 0) continue;
    out.push(finding("PB016", {
      file: s.localPath,
      line: lineOf(s.localText, /"allow"\s*:/),
      key: "sprawl",
      message: `${plural(localAllow, "allow rule")} live only in ${s.localPath}; the shared ${s.sharedPath} has no allow or deny rules, so each teammate builds the same list alone.`,
      evidence: `${s.localPath}: ${fmt(localAllow)} allow rules; ${s.sharedPath}: ${s.shared === null ? "absent" : "0 allow, 0 deny"}`
    }));
  }
  return out;
}
function skillFindings(core) {
  const out = [];
  for (const sk of core.skills) {
    if (!sk.modelInvocable || sk.descChars <= core.config.skillDescWarn) continue;
    const text2 = readText(core.root, sk.path);
    out.push(finding("PB017", {
      file: sk.path,
      line: lineOf(text2, /^description\s*:/),
      key: "description",
      message: `Skill ${sk.name} is model-invocable with a ${fmt(sk.descChars)}-char description, which sits in context on every turn (${fmt(sk.tokens)} estimated tokens).`,
      evidence: `${sk.path}: description and when_to_use ${fmt(sk.descChars)} chars, warning threshold ${fmt(core.config.skillDescWarn)}`,
      tokens: sk.tokens
    }));
  }
  return out;
}
function hookFindings(core) {
  const out = [];
  for (const h of core.hooks) {
    for (const u of unboundedOutputHooks([h])) {
      out.push(finding("PB020", {
        file: h.file,
        line: h.line,
        key: `unbounded:${h.event}:${h.rawCommand ?? h.command}`,
        message: `${h.event} hook ${quote(u.command)} of ${sessionsIn(h.startDir)} prints a whole file with no limit: its cost grows with the file, in every ${h.event === "SessionStart" ? "session" : "prompt"}.`,
        evidence: `${h.file}${h.line ? `:${h.line}` : ""}: ${u.reason}`,
        confidence: "medium"
      }));
    }
  }
  for (const r of core.hookRuns ?? []) {
    if (r.outChars <= core.config.hookOutputWarn) continue;
    const h = core.hooks.find((x) => x.startDir === r.startDir && x.event === "SessionStart" && x.command === r.command);
    out.push(finding("PB020", {
      file: h?.file ?? core.settings.find((s) => s.dir === r.startDir)?.sharedPath ?? null,
      line: h?.line ?? null,
      key: `run:${h?.rawCommand ?? r.command}`,
      message: `SessionStart hook ${quote(r.command)} printed ${fmt(r.outChars)} chars into ${sessionsIn(r.startDir)} at startup (measured by running it).`,
      evidence: `ran ${quote(r.command)} in ${showDir(r.startDir)}: ${fmt(r.outChars)} chars of stdout, exit code ${r.exitCode ?? "none"}${r.timedOut ? ", timed out" : ""}; warning threshold ${fmt(core.config.hookOutputWarn)}`,
      label: "measured"
    }));
  }
  return out;
}
function lintConfig(core) {
  for (const rel of [...core.files.all].sort()) {
    if (isExcluded(rel)) continue;
    if (LINT_CONFIG.test(basename7(rel))) return rel;
  }
  const pkg = readText(core.root, "package.json");
  if (pkg !== null) {
    try {
      const scripts = JSON.parse(pkg)?.scripts ?? {};
      const name = Object.keys(scripts).find((k) => LINT_SCRIPT.test(k));
      if (name) return `package.json (script "${name}")`;
    } catch {
    }
  }
  return null;
}
function editTimeFindings(core) {
  if (core.texts.size === 0) return [];
  const tool = lintConfig(core);
  if (tool === null) return [];
  const hasEditHook = (dir) => core.hooks.some((h) => h.startDir === dir && h.source === "shared" && EDIT_HOOK_EVENTS.has(h.event));
  if (hasEditHook("")) return [];
  const lacking = core.startDirs.map((d) => d.dir).filter((d) => !hasEditHook(d));
  if (lacking.length === 0) return [];
  const claudeMd = (d) => joinPath(d, "CLAUDE.md");
  const file = [claudeMd(lacking[0]), "CLAUDE.md"].find((f) => core.files.all.has(f)) ?? (tool.startsWith("package.json") ? "package.json" : tool);
  const where2 = sessionsInAll(lacking);
  return [
    finding("PB022", {
      file,
      line: null,
      key: "edit-time-checks",
      // one finding per repository: a keep verdict holds while the list of directories changes
      message: `${tool} configures a linter or formatter, but ${where2} have no shared PreToolUse or PostToolUse hook that runs a check when the agent edits.`,
      evidence: lacking.map((d) => {
        const st = core.settings.find((x) => x.dir === d);
        return `${st.sharedPath}: ${st.shared === null ? "absent" : "no PreToolUse or PostToolUse hook"}`;
      }).join("; "),
      confidence: "medium"
    })
  ];
}
function gotchaFindings(core) {
  const out = [];
  for (const s of core.settings) {
    for (const g of s.gotchas) {
      const local = /^ in \w+ \(local\)/.test(g.detail.slice(g.rule.length + 2));
      const file = local ? s.localPath : s.sharedPath;
      const text2 = local ? s.localText : s.sharedText;
      const needle = JSON.stringify(g.rule);
      out.push(finding("PB026", {
        file,
        line: lineOf(text2, { test: (l) => l.includes(needle) }),
        key: `${g.kind}:${g.rule}`,
        message: g.detail,
        evidence: `${file}: ${quote(g.rule)} (${g.kind})`
      }));
    }
    for (const [path, error] of [[s.sharedPath, s.sharedError], [s.localPath, s.localError]]) {
      if (error === null) continue;
      out.push(finding("PB026", { file: path, line: null, key: "invalid-json", message: `${path} does not parse (${error}), so Claude Code ignores every setting in it.`, evidence: `${path}: ${error}` }));
    }
    if (s.localTracked) {
      out.push(finding("PB026", {
        file: s.localPath,
        line: null,
        key: "local-tracked",
        message: `git tracks ${s.localPath}, the personal settings file, so one person's permissions and hooks reach everyone who clones the repository.`,
        evidence: `${s.localPath}: tracked by git`
      }));
    }
  }
  return out;
}
function settingsFindings(core) {
  return [...secretFindings(core), ...permissionFindings(core), ...skillFindings(core), ...hookFindings(core), ...editTimeFindings(core), ...gotchaFindings(core)];
}

// src/findings/subdirectory.mjs
import { posix as posix6 } from "node:path";
var MEMORY_FILES2 = ["CLAUDE.md", ".claude/CLAUDE.md"];
var MAX_LISTED = 5;
var BRIDGE_MAX_OWN_CHARS = 200;
var below = (core) => core.startDirs.map((d) => d.dir).filter((d) => d !== "");
var denyOf = (shared) => Array.isArray(shared?.permissions?.deny) ? [...new Set(shared.permissions.deny.filter((r) => typeof r === "string"))] : [];
var sharedEvents = (core, dir) => new Set(core.hooks.filter((h) => h.startDir === dir && h.source === "shared").map((h) => h.event));
var GUARDRAIL_EVENTS = /* @__PURE__ */ new Set([
  "PreToolUse",
  "PermissionRequest",
  "UserPromptSubmit",
  "UserPromptExpansion",
  "PreSkillShellCommand",
  "Stop",
  "SubagentStop",
  "TeammateIdle",
  "TaskCreated",
  "TaskCompleted",
  "ConfigChange",
  "PostToolBatch",
  "PreCompact",
  "PreModelSwitch",
  "Elicitation",
  "ElicitationResult",
  "WorktreeCreate",
  "WorktreeRemove"
]);
var list = (items) => items.length > 2 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items.join(" and ");
function guardrailFindings(core) {
  const root = core.settings.find((s) => s.dir === "");
  if (!root) return [];
  const { facts } = core.config;
  const allDeny = denyOf(root.shared);
  const allEvents = [...sharedEvents(core, "")].sort();
  const rootDeny = facts.sharedDenyApplyBelowRoot ? [] : allDeny;
  const rootEvents = facts.sharedSettingsApplyBelowRoot ? [] : allEvents;
  const uncounted = [facts.sharedDenyApplyBelowRoot && allDeny.length ? "deny rules (facts.sharedDenyApplyBelowRoot)" : null, facts.sharedSettingsApplyBelowRoot && allEvents.length ? "hooks (facts.sharedSettingsApplyBelowRoot)" : null].filter(Boolean);
  if (rootDeny.length === 0 && rootEvents.length === 0) return [];
  const out = [];
  for (const dir of below(core)) {
    const own = core.settings.find((s) => s.dir === dir);
    const ownDeny = new Set(denyOf(own?.shared));
    const ownEvents = sharedEvents(core, dir);
    const lostDeny = rootDeny.filter((r) => !ownDeny.has(r));
    const lostEvents = rootEvents.filter((e) => !ownEvents.has(e));
    if (lostDeny.length === 0 && lostEvents.length === 0) continue;
    const lostGuard = lostEvents.filter((e) => GUARDRAIL_EVENTS.has(e));
    const lostOther = lostEvents.filter((e) => !GUARDRAIL_EVENTS.has(e));
    const guardrail = lostDeny.length > 0 || lostGuard.length > 0;
    const lost = [
      lostDeny.length ? plural(lostDeny.length, "deny rule") : null,
      lostGuard.length ? plural(lostGuard.length, "blocking hook event") : null,
      lostOther.length ? plural(lostOther.length, "other hook event") : null
    ].filter(Boolean);
    const state = own?.sharedError ? "does not parse" : own?.shared === null || own === void 0 ? "absent" : "does not repeat them";
    const measured = lostDeny.some((r) => r.startsWith("Read(")) || lostEvents.includes("InstructionsLoaded");
    out.push(atStartDir(finding("PB027", {
      file: root.sharedPath,
      line: lineOf(root.sharedText, lostDeny.length ? /"deny"\s*:/ : /"hooks"\s*:/),
      key: dir,
      confidence: measured ? "high" : "medium",
      severity: guardrail ? "high" : "low",
      message: `Sessions started in ${dir} run without ${list(lost)} that ${root.sharedPath} defines: Claude Code reads the shared .claude/settings.json from the start directory only.${guardrail ? "" : " None of these events can block a tool call, a prompt or a stop, so this is a lost hook, not a lost guardrail."} Basis: measured on Claude Code 2.1.353 for an InstructionsLoaded hook and a Read deny rule; other rule types untested.`,
      evidence: `${root.sharedPath}: ${plural(allDeny.length, "deny rule")}, ${plural(allEvents.length, "hook event")}${allEvents.length ? ` (${allEvents.join(", ")})` : ""}; ${own?.sharedPath ?? joinPath(dir, ".claude/settings.json")} ${state}; lost in ${showDir(dir)}: ${lostDeny.length} deny, ${lostGuard.length} blocking hook ${lostGuard.length === 1 ? "event" : "events"}${lostGuard.length ? ` (${lostGuard.join(", ")})` : ""}, ${lostOther.length} other hook ${lostOther.length === 1 ? "event" : "events"}${lostOther.length ? ` (${lostOther.join(", ")})` : ""}${uncounted.length ? `; not counted, measured as applying below the root: ${uncounted.join(", ")}` : ""}`
    }), dir));
  }
  return out;
}
function repoTarget(file, target) {
  if (target.startsWith("~/") || target.startsWith("/") || /^[A-Za-z]:[\\/]/.test(target)) return null;
  const rel = posix6.join(posix6.dirname(file), target);
  return rel === ".." || rel.startsWith("../") ? null : rel;
}
function importsOf(core, file) {
  const text2 = readText(core.root, file);
  if (text2 === null) return { text: null, imports: [] };
  const { text: injected, lineMap } = stripHtmlCommentsMapped(text2);
  const seen = /* @__PURE__ */ new Set();
  const imports = [];
  for (const { target, line } of extractImports(injected)) {
    const path = repoTarget(file, target);
    if (path === null || seen.has(path) || !core.files.all.has(path) && readText(core.root, path) === null) continue;
    seen.add(path);
    imports.push({ path, line: lineMap[line - 1] ?? line });
  }
  return { text: text2, imports };
}
function ownChars(text2) {
  const { text: injected } = stripHtmlCommentsMapped(text2);
  return injected.replace(/(^|\s)@\S+/g, "$1").replace(/\s+/g, " ").trim().length;
}
function ownImports(core, dir, cache) {
  const have = /* @__PURE__ */ new Set();
  let level = MEMORY_FILES2.map((n) => joinPath(dir, n));
  for (let hop = 0; hop < MAX_HOPS && level.length > 0; hop++) {
    const next = [];
    for (const file of level) {
      if (!cache.has(file)) cache.set(file, importsOf(core, file));
      for (const { path } of cache.get(file).imports) if (!have.has(path)) {
        have.add(path);
        next.push(path);
      }
    }
    level = next;
  }
  return have;
}
function ancestorImportFindings(core) {
  if (core.config.facts.ancestorImportsLoad) return [];
  const cache = /* @__PURE__ */ new Map();
  const out = [];
  for (const dir of below(core)) {
    const own = ownImports(core, dir, cache);
    for (const ancestor of chainOf(dir).slice(0, -1)) {
      for (const name of MEMORY_FILES2) {
        const file = joinPath(ancestor, name);
        if (!cache.has(file)) cache.set(file, importsOf(core, file));
        const { text: text2, imports: all } = cache.get(file);
        const imports = all.filter((i) => !own.has(i.path));
        if (imports.length === 0) continue;
        const listed = imports.slice(0, MAX_LISTED).map((i) => i.path);
        const more = imports.length > MAX_LISTED ? ` and ${imports.length - MAX_LISTED} more` : "";
        const forwardsAgentsMd = imports.some((i) => isAgentsMdBridge(file, i.path)) && ownChars(text2) <= BRIDGE_MAX_OWN_CHARS;
        const bridge = forwardsAgentsMd && all.length === 1;
        const area = areaOf(file);
        const whose = area === "" ? "the root instructions" : `the instructions of ${area}`;
        const others = imports.length - 1;
        out.push(atStartDir(finding("PB028", {
          file,
          line: imports[0].line ?? lineOf(text2, /@/),
          key: `${file}|${dir}`,
          message: bridge ? `${file} is a bridge to AGENTS.md; sessions started in ${dir} get none of ${whose} (measured: AGENTS.md is not loaded for a session started below the importing file).` : forwardsAgentsMd ? `${file} imports AGENTS.md and also ${plural(others, "other file")}, and has almost no text of its own; sessions started in ${dir} get none of ${whose} (measured: imports of an ancestor CLAUDE.md are not loaded for a session started below it).` : `${file} imports ${plural(imports.length, "file")}, but sessions started in ${dir} do not receive them: Claude Code did not load the imports of an ancestor CLAUDE.md for a session started below it (measured on 2.1.353, 5 runs).`,
          evidence: `${file}: ${listed.join(", ")}${more}; start directory ${dir}${forwardsAgentsMd ? `; the file holds ${ownChars(text2)} characters besides the imports` : ""}`,
          severity: forwardsAgentsMd ? "high" : "medium"
        }), dir));
      }
    }
  }
  return out;
}
function subdirectoryFindings(core) {
  return [...guardrailFindings(core), ...ancestorImportFindings(core)];
}

// src/findings/personal.mjs
var list2 = (xs) => xs.map((x) => `\`${x}\``).join(", ");
function personalFindings(core) {
  const out = [];
  for (const it of core.personalKnowledge?.items ?? []) {
    switch (it.kind) {
      case "memory": {
        const shared = it.total - it.byType.user;
        const stale = it.stale?.count ?? 0;
        if (shared === 0) break;
        const parts = ["project", "feedback", "reference", "other"].filter((t) => it.byType[t] > 0).map((t) => `${t} ${it.byType[t]}`);
        out.push(finding("PB029", {
          file: it.path,
          key: "memory",
          severity: "medium",
          message: `${plural(shared, "note")} about this repository live only in your auto memory (${parts.join(", ")}); teammates' sessions never see them${stale ? `; ${fmt(stale)} of them ${stale === 1 ? "names" : "name"} paths the repository no longer has` : ""}.`,
          evidence: `${it.path}: ${fmt(it.total)} notes, ${fmt(it.chars)} characters; by type ${Object.entries(it.byType).filter(([, n]) => n > 0).map(([t, n]) => `${t} ${n}`).join(", ")}${it.classes ? `; classes: team ${it.classes.team}, security ${it.classes.security}, personal ${it.classes.personal}` : ""}${stale ? `; stale: ${it.stale.names.join(", ")}${stale > it.stale.names.length ? ` and ${stale - it.stale.names.length} more` : ""}` : ""}`
        }));
        break;
      }
      case "skill":
        out.push(finding("PB029", {
          file: it.path,
          key: `skill|${it.name}`,
          message: `Your personal skill \`${it.name}\` names this repository (${list2(it.matched)}), but it lives in ~/.claude/skills: only you can run it here.`,
          evidence: `matched: ${it.matched.join(", ")}`
        }));
        break;
      case "rule-paths":
        out.push(finding("PB029", {
          file: it.path,
          key: `rule-paths|${it.path}`,
          message: `Your personal rule ${it.path} loads in this repository through its paths (${list2(it.globs)} match ${list2(it.matched)}); teammates' sessions do not get it.`,
          evidence: `paths: ${it.globs.join(", ")}; first match: ${it.matched[0]}`
        }));
        break;
      case "rule":
        out.push(finding("PB029", {
          file: it.path,
          key: `rule|${it.path}`,
          message: `Your personal rule ${it.path} names this repository (${list2(it.matched)}) and loads in every session of yours, but in nobody else's.`,
          evidence: `matched: ${it.matched.join(", ")}`
        }));
        break;
      case "claude-md":
        out.push(finding("PB029", {
          file: it.path,
          line: it.line,
          key: `claude-md|${it.section}`,
          // the section's first line, hashed into the fingerprint only
          severity: "low",
          message: `The section at line ${it.line} of ~/.claude/CLAUDE.md names this repository (${list2(it.matched)}): only your sessions get it.`,
          evidence: `matched: ${it.matched.join(", ")}`
        }));
        break;
      case "untracked":
        out.push(finding("PB029", {
          file: it.path,
          key: `untracked|${it.path}`,
          message: `${plural(it.count, "file")} under ${it.path} exist on this machine but git does not track them (${list2(it.matched)}); a clone does not have them.`,
          evidence: `untracked: ${it.matched.join(", ")}${it.count > it.matched.length ? ` and ${it.count - it.matched.length} more` : ""}`
        }));
        break;
      case "local-hooks":
        out.push(finding("PB029", {
          file: it.path,
          key: `local-hooks|${it.matched.join(",")}`,
          severity: "low",
          message: `Hook events ${list2(it.matched)} are only in ${it.path}, which git does not share; teammates' sessions run without them.`,
          evidence: `local-only hook events: ${it.matched.join(", ")}`
        }));
        break;
      case "mcp":
        out.push(finding("PB029", {
          file: it.matched[0],
          key: `mcp|${it.name}`,
          message: `${it.matched[0]} names the MCP server \`${it.name}\`, which only your ~/.claude.json configures (user or local scope) and .mcp.json does not; teammates' sessions do not have it.`,
          evidence: `server ${it.name}: in ~/.claude.json, not in .mcp.json`
        }));
        break;
      default:
        break;
    }
  }
  return out;
}

// src/findings/ignored.mjs
function ignoredFindings(core) {
  return (core.ignoredGroups ?? []).map((g) => {
    const why = g.pattern ? ` (${g.pattern})` : "";
    const what = g.count === 1 && g.files[0] === g.path ? `${g.path} exists here but git ignores it${why}` : g.count === 1 ? `1 file under ${g.path} exists here but git ignores it${why}` : `${g.count} files under ${g.path} exist here but git ignores them${why}`;
    return finding("PB030", {
      file: g.path,
      key: g.path,
      message: `${what}: teammates and CI never get ${g.count === 1 ? "it" : "them"}.`,
      evidence: `${g.files.slice(0, 3).join(", ")}${g.count > 3 ? ` and ${g.count - 3} more` : ""}`
    });
  });
}

// src/findings/scope.mjs
import { basename as basename8, posix as posix7 } from "node:path";
var ADR_ID_COLUMN = /^(?:id|#|№|(?:adr|decision|rule)\s*(?:id|#|№)|adr)$/;
var MAX_EXPANDED = 64;
var joinDir = (dir, rel) => dir ? `${dir}/${rel}` : rel;
function expandBraces(glob) {
  let done = [glob];
  for (; ; ) {
    const next = done.flatMap((g) => {
      const m = /\{([^{}]*)\}/.exec(g);
      return m === null ? [g] : m[1].split(",").map((alt) => g.slice(0, m.index) + alt + g.slice(m.index + m[0].length));
    });
    if (next.length > MAX_EXPANDED) return null;
    if (next.every((g, i) => g === done[i])) return next;
    done = next;
  }
}
function variants(glob) {
  const g = glob.replace(/^(?:\.\/)+/, "");
  const folder = g.replace(/^\/+|\/+$/g, "");
  if (folder === "" || folder === ".") return ["**"];
  const at2 = g.startsWith("/") || folder.includes("/") ? folder : `**/${folder}`;
  return g.endsWith("/") ? [`${at2}/**`] : [at2, `${at2}/**`];
}
function probes(pattern) {
  const p = pattern.replace(/\*\*\//g, "").replace(/\[[^\]]*\]|\*+|\?/g, "x");
  return [p, `${p}/x`];
}
function reachesBelow(pattern, dir) {
  const segs = pattern.split("/");
  const parts = dir.split("/");
  for (let i = 0; i < parts.length; i++) {
    if (segs[i] === "**") return true;
    if (segs[i] === void 0 || !globToRegExp(segs[i]).test(parts[i])) return false;
  }
  return segs.length > parts.length;
}
function judge(core, paths, base, glob) {
  const expanded = glob.includes("\\") ? null : expandBraces(glob);
  if (expanded === null) return "unknown";
  const patterns = expanded.flatMap(variants);
  const inBase = (list3) => base ? list3.filter((f) => f.startsWith(`${base}/`)).map((f) => f.slice(base.length + 1)) : list3;
  try {
    const res = patterns.map(globToRegExp);
    if (inBase(paths.files).some((f) => res.some((re) => re.test(f)))) return "live";
    if (inBase(paths.opaque).some((d) => patterns.some((p) => reachesBelow(p, d)))) return "unknown";
  } catch {
    return "unknown";
  }
  if (!core.files.git) return /(?:^|\/)(?:node_modules|\.agent-setup)(?:\/|$)/.test(glob) ? "unknown" : "dead";
  const asked = [...new Set(patterns.flatMap(probes))];
  return asked.some((p) => isIgnored(core.root, joinDir(base, p))) ? "unknown" : "dead";
}
function deadOf(core, paths, base, globs) {
  const positive = [...new Set(globs)].filter((g) => !g.startsWith("!"));
  const dead = positive.filter((g) => judge(core, paths, base, g) === "dead");
  return { dead, all: dead.length === positive.length };
}
function pathRuleFindings(core, paths) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const r of core.startDirs.flatMap((d) => d.pathRules)) {
    if (seen.has(r.path) || r.parseError || inTemplateDir(core, r.path)) continue;
    seen.add(r.path);
    const at2 = r.path.indexOf(".claude/");
    const { dead, all } = deadOf(core, paths(), at2 > 0 ? r.path.slice(0, at2 - 1) : "", r.globs);
    const line = dead.length > 0 ? lineOf(readText(core.root, r.path), /^paths\s*:/) : null;
    for (const glob of dead) {
      out.push(finding("PB031", {
        key: `glob:${glob}`,
        file: r.path,
        line,
        severity: all ? "medium" : "low",
        message: `${r.path}: no file in the repository matches \`${glob}\`${all ? `${dead.length > 1 ? " or its other globs" : ""}, so the rule never loads` : ""}.`,
        evidence: `${r.path}${line ? `:${line}` : ""}: paths ${r.globs.join(", ")}; 0 files match ${glob}`
      }));
    }
  }
  return out;
}
function scopeGlobs(cell) {
  const quoted = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  const text2 = cell.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*(?=[\p{L}\p{N}])([^*]*[^*/\s])\*\*/gu, "$1");
  const bare = quoted.length === 0;
  return (bare ? text2.split(/<br\s*\/?>|\s+/i) : quoted).flatMap((t) => t.split(/[,;](?![^{]*\})/)).map((t) => (bare ? t.replace(/^\(+|[).]+$/g, "") : t).trim()).filter((t) => !/^[/@]|[\s:<>]/.test(t) && (/\*|\/$/.test(t) || !bare && t.includes("?")) && (t.includes("/") || /^\*+\.[\w{]/.test(t)));
}
function decisionIndexes(core) {
  const beside = [...core.files.all].filter((f) => core.adr.locations.includes(posix7.dirname(f)) && INDEX_NAMES.includes(basename8(f).toLowerCase()));
  return [.../* @__PURE__ */ new Set([...beside.sort(), core.adr.decisionsView])].filter((f) => f !== null && f !== core.registry.path);
}
function scopedRows(core) {
  const out = core.registry.rows.map((r) => ({ path: core.registry.path, ...r }));
  const inactive = new Set(core.adr.records.filter((r) => isInactiveStatus(r.status)).map((r) => parseInt(r.id.slice(4), 10)));
  for (const path of decisionIndexes(core)) {
    for (const r of parseRulesIndex(readText(core.root, path) ?? "", { idColumn: ADR_ID_COLUMN }).rows) {
      const n = parseInt(/\d+/.exec(r.id)?.[0] ?? "", 10);
      if (inactive.has(n) || isInactiveStatus(normaliseStatus(r.status))) continue;
      out.push({ path, ...r, id: Number.isNaN(n) ? r.id : `ADR-${String(n).padStart(4, "0")}` });
    }
  }
  return out;
}
function indexFindings(core, paths) {
  const out = [];
  for (const r of scopedRows(core)) {
    const globs = scopeGlobs(r.scope);
    if (globs.length === 0) continue;
    const { dead, all } = deadOf(core, paths(), "", globs);
    for (const glob of dead) {
      out.push(finding("PB031", {
        key: `row:${r.id}:${glob}`,
        file: r.path,
        line: r.line,
        severity: all ? "medium" : "low",
        message: `${r.path} row ${r.id}: no file in the repository matches \`${glob}\`.`,
        evidence: `${r.path}:${r.line}: ${quote(lineAt(readText(core.root, r.path), r.line))}`
      }));
    }
  }
  return out;
}
function scopeFindings(core) {
  let listed = null;
  const paths = () => listed ??= scopePaths(core.root);
  return [...pathRuleFindings(core, paths), ...indexFindings(core, paths)];
}

// src/findings.mjs
var CONTENT_SMELLS = /* @__PURE__ */ new Set(["PB001", "PB002", "PB004", "PB005", "PB007", "PB008", "PB011", "PB014", "PB021", "PB023", "PB024", "PB031"]);
var rank = (s) => SEVERITIES.indexOf(s);
function deterministicFindings(core, ctx = {}) {
  const config = ctx.config ?? core.config;
  const generated = new Set(core.interop?.generated ?? []);
  const kept = keptBy(config);
  const all = [...loadingFindings(core), ...pointerFindings(core), ...knowledgeFindings(core), ...settingsFindings(core), ...subdirectoryFindings(core), ...personalFindings(core), ...ignoredFindings(core), ...scopeFindings(core)];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const f of all) {
    if (CONTENT_SMELLS.has(f.id) && generated.has(f.file)) continue;
    if (kept(f)) continue;
    const key = `${f.id}|${f.file}|${f.line}|${f.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out.sort(
    (a, b) => rank(a.severity) - rank(b.severity) || a.id.localeCompare(b.id) || String(a.file).localeCompare(String(b.file)) || (a.line ?? 0) - (b.line ?? 0)
  );
}
var TRIGGER = /→|->|=>|\b(?:when|whenever|before|after|if|while|during|for|on)\b|коли|якщо|перед|після|під час|для/i;
var SECTION_MIN_CHARS = 2e3;
var TRIGGER_HEADER = /\bwhen\b|\btrigger|\bread (?:it )?(?:when|before|if)\b|коли|тригер/i;
function inTriggerTable(text2, line) {
  const lines = text2.replace(/\r\n/g, "\n").split("\n");
  let i = line - 1;
  if (!lines[i]?.trim().startsWith("|")) return false;
  while (i > 0 && lines[i - 1].trim().startsWith("|")) i--;
  return lines[i].split("|").some((cell) => TRIGGER_HEADER.test(cell));
}
function sections2(text2) {
  const out = [];
  let cur = null;
  text2.split("\n").forEach((line, i) => {
    const h = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      cur = { heading: h[2], line: i + 1, chars: 0 };
      out.push(cur);
    } else if (cur) cur.chars += charCount(line) + 1;
  });
  return out;
}
var MAX_NAME_MATCHES = 3;
function ruleCoverageCandidates(core) {
  const files = [...core.files.git ? core.files.tracked : core.files.all];
  const byName = /* @__PURE__ */ new Map();
  for (const f of files) {
    const name = f.slice(f.lastIndexOf("/") + 1);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(f);
  }
  const resolve6 = (t) => {
    if (t.includes("/")) {
      const hits2 = files.filter((f) => f === t || f.endsWith(`/${t}`));
      return hits2.length <= MAX_NAME_MATCHES ? hits2 : [];
    }
    const hits = /\.[A-Za-z0-9]{1,6}$/.test(t) ? byName.get(t) ?? [] : [];
    return hits.length <= MAX_NAME_MATCHES ? hits : [];
  };
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const rule of core.startDirs.flatMap((d) => d.pathRules)) {
    if (seen.has(rule.path) || rule.parseError || !rule.globs?.length) continue;
    seen.add(rule.path);
    const at2 = rule.path.indexOf(".claude/");
    const base = at2 > 0 ? rule.path.slice(0, at2 - 1) : "";
    const lines = (readText(core.root, rule.path) ?? "").replace(/\r\n/g, "\n").split("\n");
    let start = 0;
    if (lines[0]?.trim() === "---") start = lines.findIndex((l, i) => i > 0 && l.trim() === "---") + 1;
    const missed = [];
    let firstLine = null;
    for (let i = Math.max(start, 0); i < lines.length; i++) {
      for (const m of lines[i].matchAll(/`([^`\s]+)`/g)) {
        const t = m[1].replace(/^\.\//, "");
        const hits = resolve6(t).filter((f) => !base || f.startsWith(`${base}/`));
        const covered = hits.some((f) => matchesAny(base ? f.slice(base.length + 1) : f, rule.globs));
        if (covered) continue;
        for (const f of hits) {
          if (missed.includes(f)) continue;
          missed.push(f);
          firstLine ??= i + 1;
        }
      }
    }
    if (missed.length) {
      out.push({ id: "PB113", file: rule.path, line: firstLine, detail: `${rule.path} names ${missed.slice(0, 5).join(", ")}${missed.length > 5 ? ` and ${missed.length - 5} more` : ""} but its paths (${rule.globs.join(", ")}) do not match ${missed.length === 1 ? "it" : "them"}` });
    }
  }
  return out;
}
function candidatesOf(core) {
  const out = [];
  for (const o of core.overlap) {
    out.push({ id: "PB111", file: o.path, line: o.line, detail: `${quote(o.ruleText)} is already set by ${o.enforcedBy}` });
  }
  const blind = /* @__PURE__ */ new Map();
  const raw = /* @__PURE__ */ new Map();
  const rawText = (file) => {
    if (!raw.has(file)) raw.set(file, readText(core.root, file) ?? "");
    return raw.get(file);
  };
  for (const p of core.pointers) {
    if (!core.texts.get(p.file)?.alwaysOn || p.status === "missing") continue;
    const isRow = p.lineText.trim().startsWith("|");
    const cells = isRow ? p.lineText.split("|").filter((c) => c.trim() !== "") : [];
    if (cells.length >= 3 || TRIGGER.test(p.lineText)) continue;
    if (isRow && inTriggerTable(rawText(p.file), p.line)) continue;
    const key = `${p.file}:${p.line}`;
    if (!blind.has(key)) blind.set(key, { file: p.file, line: p.line, targets: [], text: p.lineText });
    blind.get(key).targets.push(p.target);
  }
  for (const b of blind.values()) {
    out.push({ id: "PB108", file: b.file, line: b.line, detail: `${b.targets.join(", ")} named without saying when to read: ${quote(b.text)}` });
  }
  out.push(...ruleCoverageCandidates(core));
  for (const [file, { text: text2, alwaysOn }] of core.texts) {
    if (!alwaysOn) continue;
    for (const s of sections2(text2)) {
      if (s.chars >= SECTION_MIN_CHARS) out.push({ id: "PB106", file, line: s.line, detail: `section ${quote(s.heading)} (${s.chars.toLocaleString("en-US")} chars) loads in every session` });
    }
  }
  return out;
}

// src/scan.mjs
var TOOL_NAME = "agent-setup";
var VERSION2 = PACKAGE.version;
var RULE_FILE = /(?:^|\/)\.claude\/rules\/.+\.md$/;
var SKILL_FILE = /^(?:(.*)\/)?\.claude\/skills\/[^/]+\/SKILL\.md$/;
var SETTINGS_FILE = /(?:^|\/)\.claude\/settings(?:\.local)?\.json$/;
function normDir5(dir) {
  const d = String(dir ?? "").replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
  return d === "." ? "" : d;
}
var REPORT_FILE = "agent-setup-report.html";
function inventory(root, config, exclude = []) {
  const files = listFiles(root);
  const own = /* @__PURE__ */ new Set([REPORT_FILE, ...exclude]);
  const ignored = ignoreMatcher(config.ignore);
  const keep = (rel) => !own.has(rel) && !ignored(rel);
  return { git: files.git, tracked: new Set([...files.tracked].filter(keep)), all: new Set([...files.all].filter(keep)) };
}
function templateDirs(root, files) {
  const out = /* @__PURE__ */ new Set();
  for (const rel of files.all) {
    if (basename9(rel) !== "CLAUDE.md" || isExcluded(rel) || !isTemplatePath(rel) || rel.split("/").includes(".claude")) continue;
    const text2 = readText(root, rel);
    if (text2 === null) continue;
    const dir = dirOf(rel);
    const missing = extractImports(stripHtmlComments(text2)).some(({ target }) => {
      if (target.startsWith("~/") || target.startsWith("/")) return false;
      const path = posix8.normalize(posix8.join(dir, target));
      return !files.all.has(path) && ![...files.all].some((f) => f.startsWith(`${path}/`));
    });
    if (missing) out.add(dir);
  }
  return out;
}
var inTemplates = (dirs, rel) => [...dirs].some((d) => rel === d || rel.startsWith(`${d}/`));
function areaDirs(files, templates = /* @__PURE__ */ new Set()) {
  const out = /* @__PURE__ */ new Set();
  for (const rel of files.all) {
    if (isExcluded(rel) || inTemplates(templates, rel) || basename9(rel) !== "CLAUDE.md") continue;
    const a = areaOf(rel);
    if (a !== "") out.add(a);
  }
  return [...out].sort();
}
function sum(entries) {
  const delivered = entries.filter((f) => f.status === "ok" || f.status === "personal" || f.status === "external");
  return { chars: delivered.reduce((n, f) => n + f.chars, 0), tokens: delivered.reduce((n, f) => n + f.tokens, 0), label: "estimated" };
}
function startDirOf(root, dir, ctx, cls) {
  const startup = startupSet(root, dir, ctx);
  const tracked = startup.filter((f) => f.status === "ok" && !f.personal && (!ctx.files.git || ctx.files.tracked.has(f.path)));
  const limit = ctx.config.budgets[cls] ?? null;
  const t = sum(tracked);
  return {
    dir,
    startup,
    total: sum(startup),
    tracked: t,
    budget: { class: cls, limit, tokens: t.tokens, over: limit !== null && t.tokens > limit, label: "estimated" },
    pathRules: pathRules(root, dir, ctx),
    lazy: lazyAreas(root, dir, ctx)
  };
}
function instructionTexts(root, files, dirs, generated) {
  const paths = /* @__PURE__ */ new Set();
  for (const rel of files.all) {
    if (isExcluded(rel)) continue;
    if (basename9(rel) === "CLAUDE.md" || RULE_FILE.test(rel)) paths.add(rel);
  }
  const alwaysOn = /* @__PURE__ */ new Set();
  for (const d of dirs) {
    for (const f of d.startup) {
      if (f.status !== "ok" || f.personal) continue;
      alwaysOn.add(f.path);
      if (f.reason === "import" && PROSE_EXT.test(f.path)) paths.add(f.path);
    }
    for (const a of d.lazy) for (const f of a.files) if (f.reason === "import" && f.status === "ok" && !f.personal && PROSE_EXT.test(f.path)) paths.add(f.path);
  }
  const out = /* @__PURE__ */ new Map();
  for (const p of [...paths].sort()) {
    if (generated.has(p)) continue;
    const text2 = readText(root, p);
    if (text2 !== null) out.set(p, { text: text2, alwaysOn: alwaysOn.has(p) });
  }
  return out;
}
function pointersOf(root, files, texts, loc) {
  const sizes = /* @__PURE__ */ new Map();
  const sizeOf = (path) => {
    if (!sizes.has(path)) {
      const t = path ? readText(root, path) : null;
      sizes.set(path, t === null ? null : { chars: charCount(t), tokens: estimateTokens(t) });
    }
    return sizes.get(path);
  };
  const out = [];
  for (const [file, { text: text2 }] of texts) {
    for (const p of extractPointers(text2, files)) {
      const r = resolvePointerPath(root, file, p.target, files);
      const size = r.status === "missing" || r.path === null ? null : sizeOf(r.path);
      const archived = isArchivePointer(p.target, loc);
      out.push({
        file,
        line: p.line,
        target: p.target,
        path: r.path,
        status: r.status,
        overBroad: isOverBroad(p.lineText, loc),
        archive: archived ? ARCHIVE_DIR.test(p.target.replace(/\\/g, "/")) ? "dir" : "dated" : null,
        targetChars: size?.chars ?? null,
        targetTokens: size?.tokens ?? null,
        lineText: p.lineText
      });
    }
  }
  return out;
}
function hooksWithSource(dir, s, sharedText, localText) {
  const out = [];
  for (const [source, data, file, text2] of [["shared", s.shared, s.sharedPath, sharedText], ["local", s.local, s.localPath, localText]]) {
    for (const h of hooksOf(data)) {
      const needle = JSON.stringify(h.rawCommand).slice(1, -1);
      const idx = (text2 ?? "").split("\n").findIndex((l) => l.includes(needle));
      const hook = { startDir: dir, event: h.event, matcher: h.matcher, command: h.command, source, file, line: idx === -1 ? null : idx + 1 };
      Object.defineProperty(hook, "rawCommand", { value: h.rawCommand, enumerable: false });
      out.push(hook);
    }
  }
  return out;
}
function settingsDirs(root, dirs) {
  return [.../* @__PURE__ */ new Set(["", ...dirs])].map((dir) => {
    const s = readSettings(root, dir);
    const sharedText = readText(root, s.sharedPath);
    const localText = readText(root, s.localPath);
    return { dir, ...s, sharedText, localText, gotchas: settingsGotchas(mergePermissions(s.shared, s.local)), hooks: hooksWithSource(dir, s, sharedText, localText) };
  });
}
function secretsOf(root, files, dirs) {
  const paths = /* @__PURE__ */ new Set();
  for (const rel of files.all) {
    if (isExcluded(rel)) continue;
    const name = basename9(rel);
    if (SETTINGS_FILE.test(rel) || name === ".mcp.json" || name === "CLAUDE.md" || name === "CLAUDE.local.md" || RULE_FILE.test(rel) || SKILL_FILE.test(rel)) paths.add(rel);
  }
  for (const d of dirs) for (const name of ["CLAUDE.local.md", ".claude/settings.local.json"]) paths.add(joinPath(d, name));
  const out = [];
  for (const file of [...paths].sort()) {
    const text2 = readText(root, file);
    if (text2 === null) continue;
    text2.split("\n").forEach((lineText, i) => {
      const placeholder = /([A-Za-z0-9])\1{7,}/.test(lineText);
      for (const s of findSecrets(lineText)) out.push({ file, line: i + 1, kind: s.kind, masked: s.masked, digest: s.digest, tracked: files.git && files.tracked.has(file), placeholder });
    });
  }
  return out;
}
function skillsOf(root, files) {
  const dirs = /* @__PURE__ */ new Set([""]);
  for (const rel of files.all) {
    const m = SKILL_FILE.exec(rel);
    if (m && !isExcluded(rel)) dirs.add(m[1] ?? "");
  }
  return [...dirs].sort().flatMap((d) => listSkills(root, d));
}
function registryOf(root, files, config, adr) {
  const path = normDir5(config.rulesIndex);
  if (path === "" || !files.all.has(path)) return { path: null, rows: [], issues: [] };
  const { rows, errors } = parseRulesIndex(readText(root, path) ?? "");
  const issues = [
    ...errors.map((e) => ({ code: "parse", id: null, line: e.line, detail: e.detail })),
    ...validateRegistry(rows, { root, files, adr })
  ];
  return { path, rows, issues };
}
function collect(root, { runHooks = false, startDirs = null, area = null, home = homedir3(), exclude = [], machineOnly = true } = {}) {
  const config = loadConfig(root);
  const files = inventory(root, config, exclude);
  const loc = locales(config.locales);
  const ctx = { config, files, loc, listSkills, home };
  const prof = profile(root, files, config);
  const named = area !== null ? [area] : startDirs ?? config.startDirs ?? null;
  const templates = new Set([...templateDirs(root, files)].filter((d) => !(named ?? []).map(normDir5).some((n) => n === d || n.startsWith(`${d}/`))));
  const areas = areaDirs(files, templates);
  const requested = named ?? ["", ...areas];
  const dirs = [...new Set(requested.map(normDir5))].map((d) => startDirOf(root, d, ctx, prof.class));
  const inter = interop(root, files);
  const texts = instructionTexts(root, files, dirs, new Set(inter.generated));
  const plainTexts = new Map([...texts].map(([p, v]) => [p, v.text]));
  const adr = detectAdrs(root, files, config, loc);
  const settings = settingsDirs(root, dirs.map((d) => d.dir));
  const ignored = ignoredInstructions(root, files, ["", ...areas, ...dirs.map((d) => d.dir)]);
  return {
    root,
    config,
    files,
    loc,
    home,
    area: area === null ? null : normDir5(area),
    templateDirs: [...templates].sort(),
    profile: prof,
    areas,
    startDirs: dirs,
    personal: personalLayer(root, { home }),
    // PB029 reads personal files; `check` turns it off, since it never reports machine-only findings.
    personalKnowledge: !machineOnly ? { ids: null, items: [] } : personalKnowledge(root, { home, files, dirs: dirs.map((d) => d.dir), settings, texts: plainTexts }),
    // PB030: files that exist only here; `check` turns it off like PB029. The directory facts stay for the audit.
    gitignored: { dirs: ignored.dirs, files: machineOnly ? ignored.files : [] },
    ignoredGroups: machineOnly ? ignored.groups : [],
    skills: skillsOf(root, files),
    texts,
    pointers: pointersOf(root, files, texts, loc),
    adr,
    registry: registryOf(root, files, config, adr),
    drift: frameworkDrift(root, files, plainTexts),
    interop: inter,
    overlap: configOverlap(root, files, plainTexts),
    settings,
    hooks: settings.flatMap((s) => s.hooks),
    hookRuns: runHooks ? dirs.flatMap((d) => runSessionStartHooks(root, d.dir).map((r) => ({ startDir: d.dir, ...r }))) : null,
    secrets: secretsOf(root, files, [.../* @__PURE__ */ new Set(["", ...areas, ...dirs.map((d) => d.dir)])])
  };
}
function settingsSummary(s) {
  const summary = (data, path, error) => ({
    path,
    present: data !== null || error !== null,
    error,
    allowCount: permissionCount(data, "allow"),
    askCount: permissionCount(data, "ask"),
    denyCount: permissionCount(data, "deny")
  });
  return {
    shared: summary(s.shared, s.sharedPath, s.sharedError),
    local: { ...summary(s.local, s.localPath, s.localError), tracked: s.localTracked },
    localAllowCount: permissionCount(s.local, "allow"),
    gotchas: s.gotchas.map((g) => ({ kind: g.kind, rule: g.rule, detail: g.detail }))
  };
}
function settingsView(core) {
  const root = core.settings.find((s) => s.dir === "");
  const startDirs = new Set(core.startDirs.map((d) => d.dir));
  return {
    ...settingsSummary(root),
    byStartDir: core.settings.filter((s) => startDirs.has(s.dir)).map((s) => ({ dir: showDir(s.dir), ...settingsSummary(s) })),
    secrets: core.secrets.map((x) => ({ file: x.file, line: x.line, kind: x.kind, masked: x.masked, tracked: x.tracked, placeholder: x.placeholder }))
  };
}
function redactDeep(value) {
  if (typeof value === "string") return redactSecretsStrict(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [redactSecretsStrict(k), redactDeep(v)]));
  return value;
}
function scan(root, opts = {}) {
  takeLinksOutside();
  const core = collect(root, opts);
  const { findings, candidates } = resultFindings(core);
  const linksOutside2 = takeLinksOutside().length;
  const p = core.profile;
  return redactDeep({
    schemaVersion: 1,
    tool: { name: TOOL_NAME, version: VERSION2 },
    root: ".",
    area: core.area === null ? null : showDir(core.area),
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    facts: {
      ...core.config.facts,
      git: core.files.git,
      contextWindow: core.config.contextWindow,
      truncationLimit: core.config.truncationLimit,
      truncationLimit200k: core.config.truncationLimit200k
    },
    factsMeasured: core.config.factsMeasured,
    profile: { ...p, locLabel: p.locExact ? "measured" : "estimated", linksOutside: linksOutside2 },
    startDirs: core.startDirs.map((d) => ({
      dir: showDir(d.dir),
      startup: d.startup,
      total: d.total,
      tracked: d.tracked,
      budget: d.budget,
      pathRules: d.pathRules,
      lazy: d.lazy
    })),
    personal: core.personal.map((f) => ({ ...f, path: f.path.replace(/^~\/\.claude\/projects\/[^/]+\//, "~/.claude/projects/<project>/") })),
    skills: core.skills,
    settings: settingsView(core),
    hooks: core.hooks.map((h) => ({ startDir: showDir(h.startDir), event: h.event, matcher: h.matcher, command: h.command, source: h.source, file: h.file, line: h.line })),
    hookRuns: core.hookRuns === null ? null : core.hookRuns.map((r) => ({ ...r, startDir: showDir(r.startDir), label: "measured" })),
    adr: core.adr,
    registry: core.registry,
    pointers: core.pointers.map(({ lineText, ...rest }) => rest),
    drift: core.drift,
    interop: core.interop,
    overlap: core.overlap,
    gitignored: core.gitignored,
    findings,
    candidates
  });
}
function resultFindings(core) {
  let findings = deterministicFindings(core, { config: core.config });
  let candidates = candidatesOf(core);
  if (core.area !== null) {
    const keep = (file) => core.area === "" || typeof file === "string" && file.startsWith(`${core.area}/`);
    findings = findings.filter((f) => keep(f.file));
    candidates = candidates.filter((c) => keep(c.file));
  }
  return { findings, candidates };
}

// src/check.mjs
var BASELINE_FILE = ".agent-setup-baseline.json";
var BASELINE_VERSION = 1;
var MACHINE_ONLY = /* @__PURE__ */ new Set(["PB029", "PB030"]);
var MAX_LEVEL = 5;
var CheckError = class extends Error {
};
var WriteError = class extends Error {
};
var modeOf = (checks, id) => checks?.[id] ?? (DEFAULT_ENFORCE.includes(id) ? "enforce" : "warn");
function gate(level, minLevel, reason = null) {
  if (minLevel === null || minLevel === void 0) return { ok: true, message: null };
  if (level === null) return { ok: false, message: `Maturity level could not be computed (${reason ?? "unknown reason"}), so the required level ${minLevel} is not met.` };
  if (level < minLevel) return { ok: false, message: `Maturity level ${level} is below the required ${minLevel}.` };
  return { ok: true, message: null };
}
function readBaseline(root) {
  let st;
  try {
    st = lstatSync2(join10(root, BASELINE_FILE));
  } catch (e) {
    if (e.code === "ENOENT") return { present: false, fingerprints: /* @__PURE__ */ new Set() };
    throw new CheckError(`${BASELINE_FILE} cannot be read (${e.code ?? "unknown error"}). Fix the permissions of the repository directory.`);
  }
  if (st.isSymbolicLink()) throw new CheckError(`${BASELINE_FILE} is a symbolic link; replace it with a regular file.`);
  const text2 = readText(root, BASELINE_FILE);
  if (text2 === null) throw new CheckError(`${BASELINE_FILE} cannot be read: it must be a JSON file smaller than 4 MiB.`);
  let data;
  try {
    data = JSON.parse(text2);
  } catch {
    throw new CheckError(`${BASELINE_FILE} is not valid JSON. Regenerate it with --update-baseline.`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) throw new CheckError(`${BASELINE_FILE} must be a JSON object {"version": ${BASELINE_VERSION}, "fingerprints": [...]}.`);
  if (data.version !== BASELINE_VERSION) throw new CheckError(`${BASELINE_FILE} has version ${safeText(JSON.stringify(data.version), { oneLine: true })}; this agent-setup reads version ${BASELINE_VERSION}. Regenerate it with --update-baseline.`);
  if (!Array.isArray(data.fingerprints) || data.fingerprints.some((f) => typeof f !== "string")) throw new CheckError(`${BASELINE_FILE}: fingerprints must be an array of strings.`);
  return { present: true, fingerprints: new Set(data.fingerprints) };
}
var WRITE_REASONS = {
  EACCES: "permission denied",
  EPERM: "permission denied",
  EROFS: "read-only file system",
  EISDIR: "it is a directory",
  ENOTDIR: "a parent is not a directory",
  ENOENT: "a parent directory is missing",
  ENAMETOOLONG: "file name too long",
  ENOSPC: "no space left"
};
function writeChecked(path, text2, flag) {
  const file = resolve4(path);
  try {
    mkdirSync(dirname2(file), { recursive: true });
    writeFileSync(file, text2);
  } catch (e) {
    const why = WRITE_REASONS[e.code];
    if (!why) throw e;
    throw new WriteError(`cannot write the ${flag} file ${safeText(path, { oneLine: true })} (${why}). Run it in a directory you can write to, or name another file.`);
  }
}
function writeBaseline(root, fingerprints, flag) {
  const abs = join10(root, BASELINE_FILE);
  try {
    if (lstatSync2(abs).isSymbolicLink()) throw new WriteError(`${BASELINE_FILE} is a symbolic link; ${flag} will not write through it. Replace it with a regular file.`);
  } catch (e) {
    if (e instanceof WriteError) throw e;
  }
  const text2 = `${JSON.stringify({ version: BASELINE_VERSION, generatedBy: `agent-setup ${VERSION2}`, fingerprints }, null, 2)}
`;
  if (readText(root, BASELINE_FILE) === text2) return false;
  writeChecked(abs, text2, flag);
  return true;
}
function check(root, { updateBaseline = false, prune = false, minLevel = null, home } = {}) {
  if (minLevel !== null && !(Number.isInteger(minLevel) && minLevel >= 0 && minLevel <= MAX_LEVEL)) {
    throw new CheckError(`--min-level must be a whole number from 0 to ${MAX_LEVEL}.`);
  }
  const baseline = readBaseline(root);
  const scanned = scan(root, home === void 0 ? { machineOnly: false } : { home, machineOnly: false });
  const result = { ...scanned, findings: scanned.findings.filter((f) => !MACHINE_ONLY.has(f.id)) };
  const { checks } = loadConfig(root);
  const modeById = (id) => modeOf(checks, id);
  const active = result.findings.filter((f) => modeById(f.id) !== "off");
  const present = new Set(result.findings.map((f) => f.fingerprint));
  const stale = [...baseline.fingerprints].filter((fp) => !present.has(fp));
  let held = baseline.fingerprints;
  let written = false;
  let entries = baseline.fingerprints.size;
  let pruned = 0;
  if (updateBaseline) {
    held = new Set(active.map((f) => f.fingerprint));
    entries = held.size;
    written = writeBaseline(root, [...held].sort(), "--update-baseline");
    pruned = [...baseline.fingerprints].filter((fp) => !held.has(fp)).length;
  } else if (prune && baseline.present) {
    held = new Set([...baseline.fingerprints].filter((fp) => present.has(fp)));
    entries = held.size;
    written = writeBaseline(root, [...held].sort(), "--prune");
    pruned = stale.length;
  }
  const fresh = active.filter((f) => !held.has(f.fingerprint));
  const errors = fresh.filter((f) => modeById(f.id) === "enforce");
  const warnings = fresh.filter((f) => modeById(f.id) === "warn");
  const m = maturity(result, { root });
  const g = gate(m.level, minLevel, m.reason);
  return {
    errors,
    warnings,
    baselined: active.length - fresh.length,
    pruned,
    stale: updateBaseline || prune ? 0 : stale.length,
    level: m.level,
    minLevel,
    levelFailure: g.ok ? null : { minLevel, level: m.level, message: g.message },
    baseline: baseline.present || written ? { file: BASELINE_FILE, entries, written } : null,
    git: result.facts.git,
    exitCode: errors.length > 0 || !g.ok ? 1 : 0
  };
}

// src/formats.mjs
var oneLine = (s) => safeText(s, { oneLine: true });
var plural2 = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
var withLine = (f) => f.line ? `${oneLine(f.file)}:${f.line}` : oneLine(f.file);
var SARIF_LEVEL = { critical: "error", high: "error", medium: "warning", low: "note" };
var GITLAB_SEVERITY = { critical: "blocker", high: "major", medium: "minor", low: "info" };
function summaryLines(r) {
  const out = [`agent-setup check: ${plural2(r.errors.length, "error")}, ${plural2(r.warnings.length, "warning")}, ${r.baselined} baselined.`];
  if (r.errors.length + r.warnings.length === 0) out.push("No new findings.");
  out.push(r.level === null ? "Maturity level: not computed." : `Maturity level: ${r.level} of 5.`);
  if (r.levelFailure) out.push(r.levelFailure.message);
  if (r.baseline) {
    const note = [`${r.baseline.file}: ${plural2(r.baseline.entries, "entry", "entries")}${r.baseline.written ? ", written" : ""}`];
    if (r.pruned > 0) note.push(`${plural2(r.pruned, "entry", "entries")} removed (stale or switched off)`);
    out.push(`Baseline ${note.join(", ")}.`);
  }
  if (r.stale > 0) out.push(`${plural2(r.stale, "baseline entry", "baseline entries")} no longer ${r.stale === 1 ? "matches" : "match"} a finding: run again with --prune to remove ${r.stale === 1 ? "it" : "them"}.`);
  if (r.git === false) out.push("Note: this directory is not a git work tree (or git is not available), so findings that depend on which files git tracks, such as PB008 and PB018, count every file on disk.");
  if (r.errors.length > 0) out.push("To accept today's findings and fail only on new ones, run the same command with --update-baseline and commit the baseline file.");
  return out;
}
function formatText(r) {
  const lines = [];
  const rows = [...r.errors.map((f) => ["error", f]), ...r.warnings.map((f) => ["warning", f])];
  for (const [kind, f] of rows) {
    lines.push(`${kind.padEnd(7)} ${f.id}  ${String(f.severity).padEnd(8)}  ${f.file ? withLine(f) : "(repository)"}`);
    lines.push(`        ${oneLine(f.message)}`);
  }
  if (rows.length > 0) lines.push("");
  lines.push(...summaryLines(r));
  return `${lines.join("\n")}
`;
}
var escapeData = (s) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
var escapeProperty = (s) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
function formatGithub(r) {
  const command = (kind, f) => {
    const props = [];
    if (f.file) props.push(`file=${escapeProperty(oneLine(f.file))}`);
    if (f.file && f.line) props.push(`line=${escapeProperty(String(f.line))}`);
    return `::${kind}${props.length ? ` ${props.join(",")}` : ""}::${escapeData(oneLine(`${f.id} ${f.message}`))}`;
  };
  const lines = [...r.errors.map((f) => command("error", f)), ...r.warnings.map((f) => command("warning", f))];
  if (r.levelFailure) lines.push(`::error::${escapeData(oneLine(r.levelFailure.message))}`);
  lines.push(...summaryLines(r));
  return `${lines.join("\n")}
`;
}
function formatGitlab(r) {
  const items = [...r.errors, ...r.warnings].map((f) => ({
    description: oneLine(`${f.id} ${f.message}`),
    check_name: f.id,
    fingerprint: f.fingerprint,
    severity: GITLAB_SEVERITY[f.severity] ?? "minor",
    location: { path: f.file ? oneLine(f.file) : ".", lines: { begin: f.line ?? 1 } }
  }));
  return `${JSON.stringify(items, null, 2)}
`;
}
function formatSarif(r) {
  const rules = CATALOG.map((c) => ({
    id: c.id,
    shortDescription: { text: c.name },
    fullDescription: { text: safeText(c.summary) },
    help: { text: safeText(c.fix) },
    defaultConfiguration: { level: SARIF_LEVEL[c.severity] ?? "warning" }
  }));
  const index = new Map(rules.map((rule, i) => [rule.id, i]));
  const uri = (file) => oneLine(file).split("/").map(encodeURIComponent).join("/");
  const results = [...r.errors, ...r.warnings].map((f) => {
    const res = { ruleId: f.id };
    if (index.has(f.id)) res.ruleIndex = index.get(f.id);
    res.level = SARIF_LEVEL[f.severity] ?? "warning";
    res.message = { text: oneLine(f.message) };
    if (f.file) {
      const physicalLocation = { artifactLocation: { uri: uri(f.file), uriBaseId: "%SRCROOT%" } };
      if (f.line) physicalLocation.region = { startLine: f.line };
      res.locations = [{ physicalLocation }];
    }
    res.partialFingerprints = { agentSetup: f.fingerprint };
    return res;
  });
  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{ tool: { driver: { name: PACKAGE.cli, version: PACKAGE.version, informationUri: PACKAGE.homepage, rules } }, results }]
  };
  return `${JSON.stringify(sarif, null, 2)}
`;
}

// src/check-cli.mjs
var FORMATS = ["text", "github", "gitlab", "sarif"];
var FILE_FORMATS = { gitlab: { out: "agent-setup-codequality.json", render: formatGitlab }, sarif: { out: "agent-setup.sarif", render: formatSarif } };
function usage(name) {
  return `${name} ${VERSION2}: the CI gate of agent-setup. It reads the repository, runs no model and fails on new findings.

Usage:
  ${name} [root] [--update-baseline] [--prune] [--min-level n] [--format text|github|gitlab|sarif] [--out file]
      root               the repository to check (default: the current directory)
      --update-baseline  record the current findings in ${BASELINE_FILE} (fingerprints only) and pass: later runs fail only on new ones
      --prune            remove from the baseline the entries whose finding is gone; never adds one
      --min-level n      also fail when the maturity level (0 to ${MAX_LEVEL}) is below n
      --format           text (default, for a terminal), github (workflow annotations), gitlab (Code Quality report), sarif (SARIF 2.1.0)
      --out file         where --format gitlab and --format sarif write their report
                         (defaults: agent-setup-codequality.json, agent-setup.sarif, in the current directory)

Findings PB003, PB008, PB010, PB015 and PB019 fail the check; the others, PB007 (broken pointer) and PB018 (over
budget) included, are warnings. Change that per finding with "checks": {"PB003": "off" | "warn" | "enforce"} in ${CONFIG_FILE}.
The check writes nothing except the baseline (with --update-baseline or --prune) and the report file of --format gitlab or sarif.
Exit codes: 0 passed, 1 failed, 2 usage or configuration error.
`;
}
var UsageError = class extends Error {
};
function parse(args) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: {
        "update-baseline": { type: "boolean", default: false },
        prune: { type: "boolean", default: false },
        "min-level": { type: "string" },
        format: { type: "string", default: "text" },
        out: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false }
      }
    });
  } catch (e) {
    throw new UsageError(e.message);
  }
}
function runCheck(args, out, name = "agent-setup check") {
  try {
    const { values, positionals } = parse(args);
    if (values.help) {
      out.stdout(usage(name));
      return 0;
    }
    if (values.version) {
      out.stdout(`${VERSION2}
`);
      return 0;
    }
    if (positionals.length > 1) throw new UsageError(`${name} takes one root, got ${positionals.length}`);
    if (!FORMATS.includes(values.format)) throw new UsageError(`--format must be one of ${FORMATS.join(", ")}, got "${safeText(values.format, { oneLine: true })}"`);
    let minLevel = null;
    if (values["min-level"] !== void 0) {
      if (!/^\d$/.test(values["min-level"]) || Number(values["min-level"]) > MAX_LEVEL) throw new UsageError(`--min-level must be a whole number from 0 to ${MAX_LEVEL}, got "${safeText(values["min-level"], { oneLine: true })}"`);
      minLevel = Number(values["min-level"]);
    }
    const file = FILE_FORMATS[values.format];
    if (values.out !== void 0) {
      if (!file) throw new UsageError("--out applies to --format gitlab and --format sarif only");
      if (values.out === "") throw new UsageError("--out needs a file name");
    }
    const root = resolve5(positionals[0] ?? ".");
    let st;
    try {
      st = statSync9(root);
    } catch {
      throw new UsageError(`root ${safeText(positionals[0] ?? ".", { oneLine: true })} does not exist`);
    }
    if (!st.isDirectory()) throw new UsageError(`root ${safeText(positionals[0], { oneLine: true })} is not a directory`);
    const result = check(root, { updateBaseline: values["update-baseline"], prune: values.prune, minLevel });
    if (file) writeChecked(values.out ?? file.out, file.render(result), "--out");
    out.stdout(values.format === "github" ? formatGithub(result) : formatText(result));
    const notice = factsNotice(loadConfig(root).factsMeasured);
    if (notice) out.stderr(notice);
    return result.exitCode;
  } catch (e) {
    if (e instanceof ConfigError) {
      out.stderr(`agent-setup: invalid ${CONFIG_FILE}: ${safeText(e.reason, { oneLine: true })}
`);
      return 2;
    }
    if (e instanceof CheckError) {
      out.stderr(`agent-setup: ${e.message}
`);
      return 2;
    }
    if (e instanceof UsageError) {
      out.stderr(`agent-setup: ${e.message}
Run "${name} --help" for usage.
`);
      return 2;
    }
    if (e instanceof WriteError) {
      out.stderr(`agent-setup: ${e.message}
`);
      return 1;
    }
    out.stderr(`agent-setup: ${e?.stack ?? e}
`);
    return 1;
  }
}
function isEntry() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync4(process.argv[1]) === realpathSync4(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}
if (isEntry()) process.exitCode = runCheck(process.argv.slice(2), { stdout: (s) => process.stdout.write(s), stderr: (s) => process.stderr.write(s) }, "node agent-setup-check.mjs");
export {
  runCheck,
  usage
};
