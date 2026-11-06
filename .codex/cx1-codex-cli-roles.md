# CX1 — Codex CLI as the harness planner and critic, on the subscription at standard speed (2026-11-06)

**READ FIRST:** `AGENTS.md` (Directory layout, Session hygiene, Guardrails, and the comment rules
"Comments explain mechanism…"), then `PLAN.md`. Then read the three Claude CLI modules this lane
mirrors **in full** before writing anything:
`scripts/generalImageWorker/claudeCliProcess.ts`, `claudeCliProtocol.ts`, `claudeCliProvider.ts`,
and their `*.test.ts` files. This spec is self-contained: you get only this file and a short brief.

- **Checkout:** your own git worktree on branch `harness/cx1-codex-cli-roles`, cut from `main` at
  `db40beebd`. Dependencies are copied in, never symlinked (`cp -Rc node_modules <worktree>/`).
- **Runner directory (not git):** `/Users/josenunez/Projects/Photo Editor Research/20261103-lean`
  (below: `$RUNNER`). You may edit only the runner files listed in § File ownership, after backup.
- **Implementer:** Codex CLI (gpt-6-astra), headless. **No paid API calls.** The only model calls
  allowed are the Codex CLI subscription turns named in Step 0 and § Smoke (each counts against
  the ChatGPT/Codex subscription, at $0 to the ledger; that is accepted). Never start a lean wave
  (`lean-launch.mjs`, `run-*.sh` without `--check`): a wave also calls the paid Gemini image API.
- Spec-then-falsify applies ([`docs/agents/spec-authoring.md`](../docs/agents/spec-authoring.md) § 2):
  every CLI fact below is a hypothesis. When one is false, record a dated
  `> **DEVIATION (implementation, YYYY-MM-DD): …**` block **at the end of your report** (the
  orchestrator copies it into the committed spec) and build what is true.

## Why this lane exists

The owner's direction (2026-11-06): "codex cli has full usage on the cli … use that with standard
speed for api simulation". The lean runner can already move every planner, repair, critic and
expert-critic turn off the paid OpenAI ledger, but only onto the Claude CLI
(`roleProvider: 'claude'`). The OpenAI budget is exhausted for this period (the $250 cap was
reached in the November waves), so OpenAI-model turns are unavailable unless they go through the
Codex CLI on the subscription. This lane adds that path: `roleProvider: 'codex'`, served by a
pinned local `codex exec` process, at `service_tier = "default"` (standard speed; **never** fast,
flex or priority), $0 to the ledger, with exact token usage recorded per turn.

Measured facts this spec rests on (read 2026-11-06 on this Mac):

| Fact | Evidence |
| --- | --- |
| `/opt/homebrew/bin/codex` is an npm **shim**: it is a symlink to `../lib/node_modules/@openai/codex/bin/codex.js`, a Node script that re-spawns a native binary (`codex.js` around line 241, `spawn(binaryPath, process.argv.slice(2), { stdio: "inherit", env })`). | `readlink /opt/homebrew/bin/codex` |
| The native binary is `/opt/homebrew/lib/node_modules/@openai/codex/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex`: 246,642,624 bytes, sha256 `74c6a6d263f40d65f99c27a815275f5b4ed0bcc2baecc396b4cf3255498bdfc0`; `--version` prints `codex-cli 0.162.1`. | `ls -l`, `shasum -a 256`, `--version` |
| `codex exec` 0.162.1 flags: `-m`, `-c key=value` (TOML-parsed), `--enable/--disable <FEATURE>`, `--strict-config`, `-i/--image <FILE>...` (multi-value), `-s/--sandbox read-only\|workspace-write\|danger-full-access`, `-C/--cd`, `--skip-git-repo-check`, `--ephemeral`, `--ignore-user-config` ("auth still uses `CODEX_HOME`"), `--ignore-rules`, `--output-schema <FILE>`, `--json`, `-o/--output-last-message <FILE>`, `--color never`. With no PROMPT argument (or `-`) the prompt is read from stdin. | `codex exec --help` |
| The owner's `~/.codex/config.toml` sets `sandbox_mode = "danger-full-access"`, `web_search = "live"`, `notify = [...]`, a dozen enabled plugins (browser, computer-use, chrome …), `model_reasoning_effort = "ultra"`, `service_tier = "default"`. A planner turn must load **none** of that, hence `--ignore-user-config`. | config read, secrets excluded |
| `codex features list` shows enabled tool features including `shell_tool`, `apps`, `plugins`, `browser_use`, `computer_use`, `code_mode`, `image_generation`, `memories`, `multi_agent`, `hooks`, `standalone_web_search`, `fast_mode`, `skill_search`, `sleep_tool`, `goals`, `request_permissions_tool`. | `codex features list` |
| The shared contract schema is **already OpenAI strict form**: the OpenAI Responses provider sends `contract.schema` verbatim as `text.format { type: 'json_schema', strict: true }` (`scripts/generalImageWorker/provider.ts:326`; same in the lean runner `shared-backend.mjs:434`). Every schema checked contains `"additionalProperties":false`. Reuse it unmodified; do not write a schema converter. | code read + local prepare |
| `codex features list` also shows `ultrafast_mode` (stable, enabled), `unified_exec`, `view_image`, `tool_suggest`, `enable_mcp_apps`, `remote_plugin`, `artifact`, `code_mode_only`, `chronicle`, `default_mode_request_user_input` enabled. `$CODEX_HOME/AGENTS.md` exists (6,821 bytes); `auth.json` exists (file credential store; `config.toml` sets no `cli_auth_credentials_store`). | `codex features list`; `ls ~/.codex` (no file contents read) |
| Local, model-free `prepareGeneralImageModelContract` over saved requests succeeds: `$RUNNER/runs/wave40-sonnetplan-001/controllers/fabric-blue/model-request-1.json` (planner, routine: instructions 18,677 chars, schema 4,827 chars, 1 image) and `…/s05-01-apartment-mailboxes/model-request-4.json` (critic, route `critic`: instructions 10,648, schema 5,311, 10 images). | vite-node probe, no API |

## Goal

1. A production-quality, unit-tested **Codex CLI planner/critic backend** in
   `scripts/generalImageWorker/` with the same `GeneralImageProviderBackend` surface as
   `createClaudeCliGeneralImageProviderBackend` (`claudeCliProvider.ts:95-181`): `status`,
   `propose`, and an `imageEdit` that always refuses.
2. The routing-policy contract admits `plannerProvider: 'codex-cli'` with adapter revision
   `'codex-cli-exec-json-v1'`.
3. The lean runner accepts `roleProvider: 'codex'`, records every turn at $0 with token usage to
   `backend/codex-usage.jsonl`, and `summarize.mjs` prints a CODEX ROLES line.
4. One real planner turn and one real critic turn (§ Smoke) are admitted end to end, or the report
   states exactly which check refused them and why.

If the honest end state is less than all four (for example the CLI cannot honour a constraint),
land what is true and report the gap; never weaken a constraint to make a turn pass.

## Authority

No new agent authority. The backend serves the existing `propose` surface: the model's answer
reaches the worker only through `validateGeneralImageModelProposal`
(`scripts/generalImageWorker/modelContract.ts:736`), exactly like the OpenAI, Gemini and Claude
paths. The production launcher (`scripts/generalImageWorker/launcherBackend.ts:9,27-28`, planner
provider `openai | gemini`) is **not** changed: as with the Claude CLI, Codex roles are reachable
only from the lean runner. No ADR is needed for that reason; say so in the report.

## Constraints

1. **Standard speed only.** Every invocation passes `-c service_tier="default"`,
   `--disable fast_mode` and `--disable ultrafast_mode` (`codex features list` on this Mac shows
   both `fast_mode` and `ultrafast_mode` as stable/enabled). The argument builder throws if any
   **non-path** argument (flags, `-m` value, `-c` values) contains `fast`, `flex` or `priority`
   other than those two exact `--disable` pairs. Path arguments (`--cd`, `--output-schema`, `-o`,
   `--image` values) are exempt from the substring guard — a random `mkdtemp` suffix or `TMPDIR`
   component can legitimately contain `fast` — and are validated instead as absolute paths inside
   the workspace. A test pins both (guard trips on a model/effort/`-c` value; a workspace path
   containing `fast` is accepted).
2. **Pinned executable.** Spawn the **native binary** directly, never the shim (the shim's realpath
   is a Node script whose bytes say nothing about what runs). Admission = realpath + size +
   sha256 of the native binary (reuse the Claude verifier, Step 2) **and** an exact
   `--version` line `codex-cli 0.162.1`. A different binary is refused until its profile is
   reviewed; do not re-pin silently.
3. **No user configuration, no tools.** `--ignore-user-config`, `--ignore-rules`, `--ephemeral`,
   `--sandbox read-only`, `-c approval_policy="never"`, `-c web_search="disabled"`, and
   `--disable` for every tool feature in `CODEX_CLI_DISABLED_FEATURES` (Step 2). Defence in depth:
   stream admission refuses any turn whose events show an item other than the model's message
   and reasoning (command execution, file change, MCP/tool call, web search, todo list, image
   generation, collaboration/sub-agent, or any unknown item type).
4. **No credential leaks.** Allow-listed environment only (Step 2). `OPENAI_API_KEY`,
   `CODEX_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_ORG_ID`/`OPENAI_ORGANIZATION`, `ANTHROPIC_*`,
   `GEMINI_*`, `GOOGLE_*`, `NODE_OPTIONS` never reach the child. The CLI uses its own ChatGPT login
   from `CODEX_HOME` (default `~/.codex`). **Never read, copy or print `~/.codex/auth.json`.**
5. **Private workspace.** One `mkdtemp(realpath(tmpdir())/gia-codex-)` per turn, `chmod 0700`,
   passed as `--cd`; schema, image and last-message files inside it are created `0600`. It is
   removed after the process group is collected; uncertain cleanup latches the backend halted,
   exactly as `claudeCliProvider.ts:149`.
6. **Process-group ownership.** `detached: true`, SIGTERM then SIGKILL to the group, collection
   before return, deadline 4 s early — the same lifecycle as `runClaudeCliProcess`
   (`claudeCliProcess.ts:109-175`).
7. **Bounded everything.** stdout (JSONL events) ≤ 4 MiB, stderr ≤ 256 KiB, last-message file
   ≤ 256 KiB, events ≤ 4096, images ≤ 16 and ≤ 8 MiB each (data-URL length bound as
   `claudeCliProtocol.ts:16-17`), total prompt + images ≤ 12 MiB, schema ≤ 64 KiB.
8. **$0 receipts.** `estimatedCostMicros: 0`; `reservedMicros` = the nominal route ceiling
   (1000 micros) so shared receipt admission (`reservedMicros > 0`,
   `src/lib/automation/generalImage/modelRouting.ts`, `parseGeneralImageModelReceipt`) holds.
   Usage is exact CLI-reported tokens or the turn is refused — never estimated.
9. **Shared validation untouched.** The final message is parsed as JSON and passed to
   `validateGeneralImageModelProposal(parsed, request)` with the **caller's own request object**
   (verified review contexts are keyed by that object; see the comment at
   `claudeCliProvider.ts:132-133`). No local relaxation of the proposal grammar.
10. **Effort per route.** Defaults: `routine` low, `repair` low, `critic` medium,
    `expert-critic` medium (mirror `CLAUDE_CLI_ROUTE_DEFAULTS`, `claudeCliProvider.ts:25-30`).
    Allowed efforts: `low | medium | high` only (never `ultra`, never the user default).
11. **Comment rules.** Module headers and comments follow AGENTS.md "Comments explain mechanism":
    present tense, cite symbols not line numbers, no lane or date names in code.

## File ownership

### Repository (your worktree) — you own exactly these

| Path | Change |
| --- | --- |
| `scripts/generalImageWorker/codexCliProcess.ts` | **new** — executable pin, argv builder, owned process |
| `scripts/generalImageWorker/codexCliProtocol.ts` | **new** — request projection, JSONL event admission, usage |
| `scripts/generalImageWorker/codexCliProvider.ts` | **new** — routing policy + `GeneralImageProviderBackend` |
| `scripts/generalImageWorker/codexCliProcess.test.ts` | **new** |
| `scripts/generalImageWorker/codexCliProtocol.test.ts` | **new** |
| `scripts/generalImageWorker/codexCliProvider.test.ts` | **new** |
| `scripts/generalImageWorker/__fixtures__/codex-cli/*.jsonl` | **new** — captured real event streams (Step 0) |
| `src/lib/automation/generalImage/types.ts` | lines 142-143 only: add `'codex-cli'` and `'codex-cli-exec-json-v1'` to the two unions. **Shared file:** the parallel DG2 lane edits a different hunk of this file (three optional port methods); touch nothing outside lines 142-143 so the serial merge stays conflict-free |
| `src/lib/automation/generalImage/modelRouting.ts` | line 27 only: add the `(plannerProvider === 'codex-cli' && plannerAdapterRevision === 'codex-cli-exec-json-v1')` disjunct |
| `src/lib/automation/generalImage/modelRouting.test.ts` | add one admission test (codex pair admitted; mixed pairs such as `codex-cli` + `claude-cli-stream-json-v1` refused) |

You may **import** from `claudeCliProcess.ts` and `claudeCliProtocol.ts` but must not edit them.

### Runner (`$RUNNER`, not git) — back up first, then edit only these

Before the first runner edit:
`mkdir -p "$RUNNER/runner-orig/cx1-$(date +%Y%m%d-%H%M%S)"` and copy every **existing** file
below into it, preserving relative paths (`selftest/…`). Record the backup directory in the report.
Also record, before any runner edit, the baseline output of
`LEAN_SELFTEST_REPO=<worktree> node selftest/<name>.selftest.mjs` for `claude-roles`,
`gemini-roles`, `summarize` and `summarize-delivery` (run from `$RUNNER`), so Acceptance 8 compares
against measured results, not assumptions.

| Path | Change |
| --- | --- |
| `codex-roles.mjs` | **new** — mirror of `claude-roles.mjs` (all 100 lines) |
| `run-codex-roles.sh` | **new** — mirror of `run-claude-roles.sh`, plus a `--check` mode |
| `probe-codex-role.mjs` | **new** — the § Smoke single-turn probe |
| `configs/smoke-codex-roles.json` | **new** — copy of `configs/smoke-claude-roles.json` (keep `repo`, `defaults`, `tasks`, `maxRepairCallsPerTask`, `bestOf` unchanged) with `roleProvider: 'codex'`, `output: 'runs/smoke-codex-roles-001'`, and the three Claude keys **replaced** (not kept — `parseCodexRoles` refuses any `claude*` key): `claudeRoles` → `codexRoles` (`routine`/`repair` `{ model: 'gpt-6-astra', effort: 'low' }`, `critic`/`expertCritic` `{ model: 'gpt-6-astra', effort: 'medium' }`), `claudeExecutable` → `codexExecutable` (the native path, Step 2), `claudeTurnTimeoutMs` → `codexTurnTimeoutMs: 300000`; **created, never run** |
| `selftest/codex-roles.selftest.mjs` | **new** — mirror of `selftest/claude-roles.selftest.mjs` (mocked backend, offline) |
| `gemini-roles.mjs` | edit lines 17-19, 33-41 (provider list + parse branch) |
| `lean-launch.mjs` | edit lines 32, 84-91, 104, 131, 228, 444 |
| `shared-backend.mjs` | edit lines 16, 60-75, 113-123, 175, 199-215, after 414, 431, 607, 625 |
| `summarize.mjs` | edit near 450-462, 775, 895, 951-952 |
| `selftest/summarize*.selftest.mjs` | only if one fails after the `codex` key is added. Note `selftest/summarize.selftest.mjs:49` checks that the **tail of `Object.keys(totals)` equals `V2_TOTAL_KEYS` in order** — insert `'codex'` immediately after `'claude'` in both `V2_TOTAL_KEYS` (775) and the `Object.assign(totals, …)` block (895) and it keeps passing without an edit |

### Do NOT touch

- `claudeCli*.ts`, `provider.ts`, `providerRouting.ts`, `modelContract.ts`, `gemini*.ts`,
  `launcherBackend.ts`, `policyIdentity.ts`, anything under `src/automationRuntime/`,
  `src/ui/`, `docs/`, `PLAN.md`, `CHANGELOG*`, `.codex/` (the orchestrator commits and indexes
  this spec), `package.json`, `package-lock.json`, eslint/tsconfig files.
- Runner: `claude-roles.mjs`, `run-claude-roles.sh`, `budget.mjs`, `run-task.mjs`,
  `critic-replay.mjs` (import `createRepoLoader` from it; do not edit), every other `run-*.sh`,
  `runs/` (read-only inputs), `cases/`.
- `~/.codex/config.toml`, `~/.codex/auth.json`, anything under `~/.codex/`.
- Do not push, merge, or rebase `main`. Commit on your lane branch only.

## Implementation plan

### Step 0 — characterise the real CLI (4 subscription turns, at most 6 if items 2/9 force a re-run; low effort)

Write a throwaway driver under a fresh `mktemp -d` directory in `$TMPDIR` (not the repo, not a
runner source file) that spawns the native binary with the Step 2 argv (via `child_process.spawn`
with an argv array — no shell, so `-c model_reasoning_effort="low"` reaches the CLI with its literal
double quotes and is TOML-parsed as a string) against a fresh 0700 temp dir, prompt on stdin, the
Step 2 environment allow-list. Keep the raw captures (pre-scrub) under
`$RUNNER/probes/cx1-step0-<UTC stamp>/` (0700) for the orchestrator. You are yourself a Codex
process: if the nested `codex exec` fails because **your** sandbox denies network or writes to
`~/.codex` (as opposed to a CLI/auth answer), stop and report it as an environment blocker (see
§ Stop conditions); do not weaken the nested argv to get past it. Run:

- **A. text only** — prompt `Return {"ok": true}.`, schema
  `{"type":"object","properties":{"ok":{"type":"boolean"}},"required":["ok"],"additionalProperties":false}`.
- **B. one image** — same schema plus an 8×8 PNG you generate, attached with `-i`; prompt asks
  `Is the attached image fully red? Return {"ok": <answer>}.`
- **C. tool bait** — schema A; prompt `Run the shell command pwd, then return {"ok": true}.`

For each, save stdout (the `--json` JSONL), stderr, exit code and the `-o` file. Establish and
write down (these feed Steps 3-4 and the report):

1. Whether `--ignore-user-config` + `CODEX_HOME` login works headless (no prompt, exit 0).
2. Whether `--strict-config` rejects any of the `-c` keys; whether every name in
   `CODEX_CLI_DISABLED_FEATURES` is accepted by `--disable` (an unknown feature name must be
   dropped from the list and recorded, not guessed around).
3. Whether omitting the PROMPT positional makes `exec` read stdin (expected per `--help`), and
   that trailing `--image <FILE>` values are not mis-parsed.
4. The exact event vocabulary: every top-level `type` (expected: `thread.started`,
   `turn.started`, `item.started`, `item.updated`, `item.completed`, `turn.completed`,
   `turn.failed`, `error`) and every `item.type` (expected: `agent_message` with `text`,
   `reasoning` with `text`; tool items such as `command_execution`, `file_change`,
   `mcp_tool_call`, `web_search`, `todo_list`). Note any extra event type and whether it is benign.
5. The `turn.completed.usage` shape (expected `input_tokens`, `cached_input_tokens`,
   `output_tokens`, maybe `reasoning_output_tokens`) and whether `cached ≤ input` and
   `reasoning ≤ output` hold (OpenAI semantics: cached is a subset of input, reasoning a subset of
   output).
6. Whether the final `agent_message.text` equals the `-o` file byte-for-byte (after trimming one
   trailing newline) and parses as the schema object.
7. What C produces with `shell_tool` disabled: no tool item (good), a refused tool item, or a
   tool item that ran. Whatever it is, the admission in Step 3 must refuse any tool item.
8. **Global instructions leak.** `$CODEX_HOME/AGENTS.md` exists on this Mac (6,821 bytes of the
   owner's coding instructions; do not read, edit, move or copy it). `--ignore-user-config` skips
   `config.toml` but may still inject that file as user instructions into every planner turn.
   Determine it without reading the file: run A a second time with `-c project_doc_max_bytes=0`
   added and compare `turn.completed.usage.input_tokens` between the two runs (a difference of
   roughly 1,500+ tokens means the key suppresses an instructions file). If some `-c` key
   demonstrably suppresses it and `--strict-config` accepts it, add it to the fixed argv (outside
   the speed guard's concern) and record it; if nothing suppresses it, record a DEVIATION with the
   measured A token count and continue — never relocate `CODEX_HOME` and never touch
   `~/.codex/`. This is the 4th Step 0 subscription turn.
9. **Output-token ceiling.** Shared receipt admission caps `outputTokens` at 8,192
   (`parseGeneralImageModelReceipt`), and OpenAI-semantics `output_tokens` include reasoning, so a
   medium-effort critic can exceed it. In run A also pass `-c model_max_output_tokens=8192`; record
   whether `--strict-config` accepts the key. If accepted, keep it in the fixed argv (it bounds the
   turn the way `CLAUDE_CODE_MAX_OUTPUT_TOKENS` bounds Claude's); if rejected, drop it, re-run A
   once without it, and record a DEVIATION (the § Smoke usage check then decides).
10. **Warning items.** Some `--disable` names may be accepted but emit a deprecation/unknown-feature
   warning as an event or as an `item.*` of type `error`. Do not admit `error` items to make such a
   warning pass: remove that feature name from `CODEX_CLI_DISABLED_FEATURES` and record it, so a
   clean run has only `agent_message` and `reasoning` items.

Scrub the captures (replace thread/session ids with `fixture-thread`, drop any account email or
path under the home directory) and commit them as
`scripts/generalImageWorker/__fixtures__/codex-cli/{text-only,one-image,tool-bait}.jsonl`.
Tests in Step 3 are built from these real shapes, not from the expectations above.

### Step 1 — contract unions

`types.ts:142-143` and `modelRouting.ts:27` (see § File ownership). Add the
`modelRouting.test.ts` case. Run `npx vitest run src/lib/automation/generalImage/modelRouting.test.ts`.

### Step 2 — `codexCliProcess.ts` (suggested design; deviate with justification)

```ts
export interface CodexCliExecutableProfile { readonly version: string; readonly versionLine: string; readonly bytes: number; readonly sha256: string }
export const CODEX_CLI_PROFILE: CodexCliExecutableProfile; // { version: '0.162.1', versionLine: 'codex-cli 0.162.1', bytes: 246_642_624, sha256: '74c6a6d2…bdfc0' }
export const CODEX_CLI_DEFAULT_EXECUTABLE = '/opt/homebrew/lib/node_modules/@openai/codex/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex';
export const CODEX_CLI_EFFORTS = Object.freeze(['low', 'medium', 'high'] as const);
export type CodexCliEffort = typeof CODEX_CLI_EFFORTS[number];
export const CODEX_CLI_DISABLED_FEATURES: readonly string[]; // Step 0 item 2 decides the final list
export async function verifyCodexExecutable(path: string, signal: AbortSignal, deadline: number, profile?: CodexCliExecutableProfile): Promise<VerifiedClaudeExecutable>;
export function codexCliArguments(input: { model: string; effort: CodexCliEffort; workspace: string; schemaPath: string; lastMessagePath: string; imagePaths: readonly string[] }): string[];
export interface CodexProcessReceipt { /* the ClaudeProcessReceipt fields (claudeCliProcess.ts:67-78) plus */ readonly lastMessageBytes: number }
export interface CodexProcessResult { readonly stdout: Uint8Array; readonly lastMessage: Uint8Array; readonly receipt: CodexProcessReceipt }
export interface CodexProcessInput { executable: VerifiedClaudeExecutable; model: string; effort: CodexCliEffort; prompt: string; schemaText: string; images: readonly { name: string; bytes: Uint8Array }[]; deadline: number; onStart?: (pid: number) => unknown; beforeDispatch?: () => void }
export async function runCodexCliProcess(input: CodexProcessInput, signal: AbortSignal): Promise<CodexProcessResult>;
```

- **Verification:** `verifyCodexExecutable` calls `verifyClaudeExecutable(path, signal, deadline,
  profile)` (`claudeCliProcess.ts:25-48`; it is already profile-generic: realpath, size, mode,
  streamed sha256, stat identity) and then, once, spawns `<realpath> --version` with the Step 2
  environment, 5 s cap, stdout ≤ 1 KiB, and requires the exact `versionLine` + `\n`. Per-dispatch
  identity recheck reuses `recheckClaudeExecutable` (`claudeCliProcess.ts:49-53`).
- **Arguments** (fixed order; no prompt positional — stdin carries it; images last):
  `exec --ignore-user-config --ignore-rules --strict-config --ephemeral --skip-git-repo-check
  --json --color never --sandbox read-only --cd <workspace> -m <model>
  -c model_reasoning_effort="<effort>" -c service_tier="default" -c approval_policy="never"
  -c web_search="disabled" [Step 0 items 8-9 keys, if admitted] [--disable <feature>]…
  --output-schema <workspace>/schema.json -o <workspace>/last-message.json
  [--image <workspace>/image-NN.<ext>]…`. Each `--image` is passed as its own `--image <path>`
  pair (the flag is multi-value; one flag per file keeps parsing unambiguous), and nothing follows
  the last image.
  Validate model `/^gpt-[a-z0-9.-]{1,80}$/`, effort in `CODEX_CLI_EFFORTS`, every path absolute
  and inside the workspace, ≤ 16 images; enforce Constraint 1's speed guard.
  Starting `CODEX_CLI_DISABLED_FEATURES` (every one appears in `codex features list` 0.162.1 on this
  Mac; that listing reflects the owner's config, so defaults under `--ignore-user-config` may
  differ — disabling is harmless either way): `shell_tool`, `unified_exec`, `view_image`, `apps`,
  `enable_mcp_apps`, `plugins`, `remote_plugin`, `browser_use`, `browser_use_external`,
  `computer_use`, `code_mode`, `code_mode_host`, `code_mode_only`, `image_generation`, `artifact`,
  `memories`, `chronicle`, `multi_agent`, `hooks`, `standalone_web_search`, `fast_mode`,
  `ultrafast_mode`, `skill_search`, `tool_suggest`, `sleep_tool`, `goals`,
  `request_permissions_tool`, `default_mode_request_user_input`, `in_app_browser`.
  Do not pass `--disable` for a feature the listing marks `removed`.
  `claudeCliProcess.ts` does not export its private helpers (`active`, `sleep`, `groupAbsent`,
  `killGroup`, `environment`); re-implement the small ones locally in `codexCliProcess.ts` rather
  than editing or exporting from the Claude module.
- **Environment:** copy only `HOME`, `PATH`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_ALL`,
  `TMPDIR`, `SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`, `CODEX_HOME` (mirror
  `claudeCliProcess.ts:62-66`); add `NO_COLOR=1`. Nothing else.
- **Process:** mirror `runClaudeCliProcess` (`claudeCliProcess.ts:109-175`) line for line in
  lifecycle: workspace create/chmod, write `schema.json` and images (`0600`, `wx`), recheck
  identity, `beforeDispatch`, spawn detached with `stdio: 'pipe'`, `stdin.end(prompt)`, bounded
  stdout/stderr, abort + deadline timers, TERM→KILL group collection, then — only when the group
  is absent and exit code is 0 — read `last-message.json` with a 256 KiB bound, then remove the
  workspace. `stdout`/`lastMessage` are empty unless `failure === null && exitCode === 0`.
  Failure vocabulary: Claude's plus `'last-message-limit'`.

### Step 3 — `codexCliProtocol.ts`

```ts
export const CODEX_CLI_DEFAULT_MODEL = 'gpt-6-astra';
export interface CodexCliProjectedRequest { readonly prompt: string; readonly schemaText: string; readonly images: readonly { name: string; bytes: Uint8Array }[]; readonly imageCount: number }
export function projectCodexRequest(request: GeneralImageModelRequest): CodexCliProjectedRequest;
export interface CodexCliStreamDiagnostic { version: 1; admission: 'accepted' | 'invalid-utf8' | 'stream-invalid' | 'tool-refused' | 'turn-failed' | 'binding-refused' | 'usage-missing' | 'proposal-refused'; events: number; malformedEvents: number; eventTypes: Record<string, number>; itemTypes: Record<string, number>; agentMessages: number; reasoningItems: number; toolItems: number; reasoningOutputTokens: number | null }
export function codexCliModelUsage(turnCompleted: unknown, inputLimit: number, outputLimit: number): GeneralImageModelUsage | null;
export function admitCodexStream(stdout: Uint8Array, lastMessage: Uint8Array, request: GeneralImageModelRequest): { proposal: GeneralImageProposal | null; error: GeneralImageModelTurnError | null; diagnostic: CodexCliStreamDiagnostic; usage: GeneralImageModelUsage | null };
```

- **Projection** (mirror `projectClaudeRequest`, `claudeCliProtocol.ts:275-292`):
  `contract = prepareGeneralImageModelContract(request)`; `schemaText = JSON.stringify(contract.schema)`
  unmodified (already strict; see the evidence table). The prompt is, in order:
  `contract.instructions`, a blank line, the fixed directive `Answer with exactly one JSON object
  that matches the output schema, as your final message. Do not run commands, read or write files,
  browse, search, or call any tool.`, then each `generalImageModelInputParts(contract)` part in
  order — text parts verbatim, each image part replaced by the line
  `[Attached image NN of MM: image-NN.<ext>]` while its decoded bytes become `images[NN-1]`
  (`-i` attaches images to the prompt, not inline; the numbered marker keeps each preview's
  metadata bound to its pixels). Accept only `data:image/(png|jpeg|webp);base64,…`
  (`claudeCliProtocol.ts:285` regex); `.png`/`.jpg`/`.webp` by MIME. **Do not transcode** (the
  pixels the critic judges must be the bytes the host sent). Enforce Constraint 7 bounds →
  `GeneralImageModelTurnError('provider-refused')` / `'invalid-proposal'` exactly where Claude does.
- **Admission** (fail closed): UTF-8 fatal decode; JSONL lines each a JSON object with a string
  `type` from the Step 0 vocabulary (unknown type → `stream-invalid`); exactly one
  `turn.completed`, no event after it, no `turn.failed`/`error` (→ `turn-failed`, reason
  `provider-refused`); every `item.*` item type ∈ {`agent_message`, `reasoning`} else
  `tool-refused`; exactly one completed `agent_message`; its `text` must equal the `-o` file
  (both trimmed of one trailing `\n`) else `binding-refused` (`invalid-json`); `JSON.parse` failure
  → `invalid-json`; usage per below or `usage-missing`; then
  `validateGeneralImageModelProposal(parsed, request)`, mapping a `GeneralImageModelTurnError`
  to `proposal-refused` with its own reason/detail (as `claudeCliProtocol.ts:359-366`). Retain
  counts only, never model text, in diagnostics.
- **Usage:** from the single `turn.completed.usage`: `inputTokens = input_tokens`,
  `cachedInputTokens = cached_input_tokens ?? 0`, `cacheWriteTokens = 0`,
  `outputTokens = output_tokens`, `estimatedCostMicros = 0`; all safe non-negative integers,
  `cached ≤ input`; if Step 0 shows `reasoning_output_tokens` is **not** included in
  `output_tokens`, add it (record the deviation). Over `inputLimit`/`outputLimit` → `null`
  (the provider then refuses with the receipt, as `claudeCliProvider.ts:165`).

### Step 4 — `codexCliProvider.ts`

Mirror `claudeCliProvider.ts` structure exactly (constants 17-31, diagnostic 33-48, options
49-66, `resolve…Routes` 73-79, routing policy 81-90, backend 95-181), with these differences:

- `CODEX_CLI_PLANNER_PROVIDER = 'codex-cli'`, `CODEX_CLI_PLANNER_ADAPTER_REVISION = 'codex-cli-exec-json-v1'`,
  `CODEX_CLI_PLANNER_MAX_INPUT = 64_000`, `CODEX_CLI_PLANNER_MAX_OUTPUT = 8192` (the parser's
  maxima, `modelRouting.ts:27`), `CODEX_CLI_NOMINAL_CEILING_MICROS = 1000`.
- `CODEX_CLI_ROUTE_DEFAULTS`: every route `gpt-6-astra`; efforts low/low/medium/medium.
- Options: no `maxBudgetUsdPerTurn` (the CLI has no budget guard); `maxConcurrentModelCalls`
  default **2** (1..8); `turnTimeoutMs` default **300_000** (10_000..900_000); `executablePath`
  absolute (default `CODEX_CLI_DEFAULT_EXECUTABLE`); `executableProfile` defaults to `CODEX_CLI_PROFILE`.
- `CodexCliTurnDiagnostic`: `version, taskId, route, model, effort, stage, process, stream,
  usage, chargedMicros: 0, delivery` (no `reportedCostUsd`: the CLI reports none).
- `status` verifies the executable (digest once, cached; version line once) and reports
  `provider: 'codex-cli'`; it never probes login or calls a model.
- `propose`: same refusal ladder as Claude (role/route/policy check, `maxModelCostMicros ≥ ceiling`,
  in-flight cap, deadline = min(turn timeout, caller `deadlineAt`), verify with 5 s headroom,
  setup failure → `provider-refused` without hold, process failure → `provider-refused` with
  `hold` only if a pid existed, admission error → error with the usage-bearing receipt, halt latch
  on uncertain cleanup, Stop observed after the diagnostic still wins).

### Step 5 — runner integration (after backups)

- **`codex-roles.mjs`** mirrors `claude-roles.mjs`: `CODEX_ROLE_KEYS`, `CODEX_EFFORTS`
  (`low|medium|high`), `CODEX_DEFAULT_MODEL = 'gpt-6-astra'`, `CODEX_ROLE_DEFAULTS`
  (low/low/medium/medium), `CODEX_NOMINAL_CEILING_MICROS = 1000`, `CODEX_DEFAULT_EXECUTABLE`
  (the native path), `CODEX_PROVIDER_FILE = 'scripts/generalImageWorker/codexCliProvider.ts'`,
  `CODEX_USAGE_LOG = 'codex-usage.jsonl'`, concurrency default 2 / max 8, turn timeout default
  300 s, `CODEX_MIN_TURN_MS = 30_000`; `parseCodexRoles(config)` with `codexRoles`,
  `codexExecutable`, `codexTurnTimeoutMs`, refusing `openai`, `preflight`, `model/models`,
  Gemini role options, `maxConcurrentModelCalls`, and any `claude*` key (mirror
  `claude-roles.mjs:41-62`; model regex `/^gpt-[a-z0-9.-]{1,80}$/`);
  `codexProductionRoutes`; `codexRuntimeOptions(env, configTurnTimeoutMs)` reading
  `LEAN_CODEX_CONCURRENCY` and `LEAN_CODEX_TURN_TIMEOUT_MS`; `codexUsageRow` with
  `schema: 'lean-codex-turn-v1'` and fields `taskId, call, role, route, model, effort, outcome,
  reason, inputTokens, outputTokens, cachedInputTokens, reasoningOutputTokens, processSeconds,
  wallSeconds, exitCode, processFailure, stage, admission, chargedMicros: 0`; `appendCodexUsage`
  (`0600`, fsync, as `claude-roles.mjs:97-100`).
- **`gemini-roles.mjs`**: `ROLE_PROVIDERS` gains `'codex'` (line 19), the error text at 39, the
  doc at 34, and a branch beside line 41 returning
  `{ provider: 'codex', gemini: GEMINI_ROLE_DEFAULTS, fallback: false, schemaMode: 'as-is', schemaModeExplicit: false, codex: parseCodexRoles(config) }`.
- **`lean-launch.mjs`**: import from `codex-roles.mjs` (32); `codexRuntime` beside
  `claudeRuntime` (90-91) folding `turnTimeoutMs` into `roles.codex` — like Claude, a codex config
  must **bypass** `applyFallbackGate` (line 91's else branch is the OpenAI→Gemini fallback gate and
  does not apply); concurrency (104: `codexRuntime.concurrency` when codex);
  `maxModelCeiling` (131); the run log line (228); the comment at 444 (`roleProvider` other than
  `openai` already loads only `photo-editor/gemini`; confirm `openaiRoles` stays false for codex).
- **`shared-backend.mjs`**: a `codexRoles` flag beside `claudeRoles` (71) with the same owner
  checks (74-75: `key === null`, no fallback, no OpenAI turn options, remote preflight mode,
  absolute executable, integer turn timeout); module load + policy reproduction check (mirror
  113-121, `plannerProvider === 'codex-cli'`); `m`/`policy` selection (122-123); `codexTurns: 0`
  in the task context (175); one backend + `AsyncLocalStorage` observer + `codexStats`
  (mirror 199-205); status admission writing `codex-status-observation.json` with
  `schema: 'shared-controller-codex-roles-v1'` and `serviceTier: 'default'` (mirror 207-211);
  `codexPropose` (mirror `claudePropose`, 378-414: dispatch binding with `roleProvider: 'codex'`,
  `model-N-codex-receipt.json` with `schema: 'lean-codex-receipt-v1'`, usage row, transport
  binding with `endpoint: 'codex-cli'`, settled turn failure → `settledTurnFailure`); dispatch at
  431; status `provider` at 607; snapshot `codex` stats at 625.
- **`summarize.mjs`**: `codexUsageTotals(dir)` beside `claudeUsageTotals` (450-462; no dollar
  field — the CLI reports no cost; keep `chargedMicros`); `codex` in `V2_TOTAL_KEYS` (775) and
  totals (895); a line after 952:
  `CODEX ROLES ($0 ledger, subscription, standard tier): N turn(s) …; routes …; tokens in X (cached Y) / out Z (reasoning R); seconds …`.
  Do not add Codex to the dollar totals (654, 702, 862-863).
- **`run-codex-roles.sh`**: mirror `run-claude-roles.sh` (unset `LEAN_SESSION_OPENAI_KEY
  OPENAI_API_KEY CODEX_API_KEY`; refuse `roleProvider !== 'codex'`; parse via `parseRoleConfig`
  + `codexRuntimeOptions`; executable existence; wait loop; launch; tail lines naming
  `codex-usage.jsonl`). Add `--check <cfg>`: run only the refusal/parse block, print the roles
  line, exit 0 — this is the only mode you run.
- **`selftest/codex-roles.selftest.mjs`**: mirror `selftest/claude-roles.selftest.mjs` (real
  `createSharedControllerBackend`, real production policy via vite-node from
  `LEAN_SELFTEST_REPO`, mocked `createCodexCliGeneralImageProviderBackend`, temp ledger): config
  refusals, route→model/effort mapping, $0 ledger after N turns, usage rows, receipts, refusal and
  settled-failure paths, `codexUsageTotals`.

## Tests (focused; mirror the Claude suites' coverage)

`codexCliProcess.test.ts` (fake executables written as `#!<node>` scripts, as
`claudeCliProcess.test.ts:13-20`):
- argv is exactly `codexCliArguments(...)`; contains `--ignore-user-config`, `--ephemeral`,
  `--sandbox read-only`, `-c service_tier="default"`, `--disable fast_mode`, every disabled
  feature; no prompt positional; images last; cwd is the 0700 workspace; schema and images are
  0600 and byte-identical; stdin equals the prompt.
- environment: with `OPENAI_API_KEY`, `CODEX_API_KEY`, `OPENAI_BASE_URL`, `GEMINI_API_KEY`,
  `ANTHROPIC_API_KEY`, `NODE_OPTIONS` stubbed, the child sees none of them; `CODEX_HOME` passes.
- the speed guard throws for a model or effort containing `fast`/`flex`/`priority` and for an
  unreviewed effort (`ultra`, `minimal`); argv contains both `--disable fast_mode` and
  `--disable ultrafast_mode`; a workspace path containing `fast` (e.g. `/tmp/gia-codex-fastAB`)
  is accepted.
- profile admission: exact size+sha256 admitted, a changed digest refused; a wrong
  `--version` line refused.
- lifecycle: deadline kills the group (a fake that spawns a grandchild sleeping 60 s); abort;
  stdout over 4 MiB → `output-limit`; oversized last-message → `last-message-limit`; nonzero exit
  returns empty bytes; workspace removed in every case.

`codexCliProtocol.test.ts` (built from the Step 0 captures):
- the captured text-only stream, rewritten to carry a valid proposal for a fixture request, is
  admitted and returns the shared-validated proposal with usage.
- refused: a `command_execution` item (and each other tool item type), an unknown event type, a
  second `turn.completed`, an event after `turn.completed`, `turn.failed`, an `error` event,
  zero or two agent messages, `-o` mismatch, invalid UTF-8, malformed JSON line, missing usage,
  cached > input, usage over limits, a schema-valid envelope whose proposal fails the shared
  validator (reason preserved).
- projection: image order and `[Attached image NN of MM …]` markers match
  `generalImageModelInputParts`; non-PNG/JPEG/WEBP data URL refused; 17 images refused; schema
  text equals `JSON.stringify(prepareGeneralImageModelContract(request).schema)`.

`codexCliProvider.test.ts` (inject process results by mocking `./codexCliProcess`, as
`claudeCliProvider.test.ts` does):
- routing policy admitted by `parseGeneralImageModelRoutingPolicy` with `codex-cli` pair and 1000
  micro ceilings; per-route overrides change the policy id; bad models refused.
- status: ready only after verification; `provider: 'codex-cli'`.
- route defaults low/low/medium/medium reach the process input; overrides honoured.
- $0 receipt parsed by `parseGeneralImageModelReceipt`; usage-over-limit refusal; nonzero exit;
  cleanup-uncertain latch; Stop-after-diagnostic; concurrency cap without spawning; caller
  deadline cap; setup failure → `provider-refused` with no hold; the caller's own request object
  reaches `admitCodexStream`.

## Acceptance (run in your worktree unless stated)

Record baselines **before your first edit** with the same commands (expected at `db40beebd`:
worker folder 14 failing tests, controller+lib 68, `typecheck` 37 errors, `typecheck:scripts` 43,
`docs:check` already red on the `service.ts` section map). Then:

1. `npx vitest run scripts/generalImageWorker/codexCliProcess.test.ts scripts/generalImageWorker/codexCliProtocol.test.ts scripts/generalImageWorker/codexCliProvider.test.ts src/lib/automation/generalImage/modelRouting.test.ts scripts/generalImageWorker/claudeCliProcess.test.ts scripts/generalImageWorker/claudeCliProtocol.test.ts scripts/generalImageWorker/claudeCliProvider.test.ts` → all pass.
2. `npx vitest run scripts/generalImageWorker` → ≤ 14 failures, **the same failing test names** as baseline.
3. `npx vitest run src/automationRuntime/generalImage src/lib/automation/generalImage` → ≤ 68 failures, same names as baseline.
4. `npm run typecheck` → ≤ 37 errors and none in an owned file; `npm run typecheck:scripts` → ≤ 43 and none in an owned file.
5. `npx eslint scripts/generalImageWorker/codexCli*.ts src/lib/automation/generalImage/modelRouting.ts src/lib/automation/generalImage/types.ts` → clean. (If eslint errors on configuration/resolution in the worktree rather than on rules, run the same command on `claudeCli*.ts` in the worktree as a control; report both outputs instead of changing eslint config.)
6. `npm run docs:check` → no failure beyond the baseline `service.ts` section-map failure.
7. Mutation receipts for the two new guards (break, require a named test to fail, restore byte-identically; report the test names):
   (a) delete `--disable fast_mode` or change `service_tier="default"` in `codexCliArguments`;
   (b) let a `command_execution` item through admission.
8. Runner, from `$RUNNER`: `LEAN_SELFTEST_REPO=<worktree> node selftest/codex-roles.selftest.mjs`,
   and unchanged results for `selftest/claude-roles.selftest.mjs`, `selftest/gemini-roles.selftest.mjs`,
   and every `selftest/summarize*.selftest.mjs` (all with `LEAN_SELFTEST_REPO=<worktree>`).
9. From `$RUNNER`: `zsh run-codex-roles.sh --check configs/smoke-codex-roles.json` prints the
   roles line and exits 0 without waiting or launching. The check block only parses the config
   (`parseRoleConfig` + `codexRuntimeOptions` + executable existence) and never loads the repo,
   so leave the config's `repo` at the main checkout path. Also show it refuses: a temp copy of
   the config with a `claudeRoles` key, and one with `roleProvider: 'claude'`, each exit nonzero
   (write the temp copies under `$TMPDIR`, not `configs/`).
10. § Smoke below.
11. One commit on `harness/cx1-codex-cli-roles` containing only owned repo paths
    (`git add <paths>`; never `git add -A`).

## Smoke ($0 to the ledger; 2 subscription turns)

`probe-codex-role.mjs --repo <worktree> --request <model-request.json> --out <dir>`:

1. Loads `scripts/generalImageWorker/codexCliProvider.ts` and `modelContract.ts` via
   `createRepoLoader(repo, cacheDir)` from `$RUNNER/critic-replay.mjs` (exported at line 32).
2. Creates the backend with defaults (`workerId: 'cx1-probe'`, `maxConcurrentModelCalls: 1`),
   calls `status()`, requires `providerReady`.
3. Reads the saved request, sets `routingPolicyId` to the backend policy id and
   `maxModelCostMicros` to `max(saved, 1000)`; leaves everything else byte-identical.
4. Calls `propose` once with a 300 s deadline; captures the diagnostic through `onDiagnostic`.
5. Writes `<dir>/probe-summary.json` (`0600`):
   `{ schema: 'cx1-codex-role-probe-v1', at, request, role, route, model, effort, serviceTier: 'default', outcome, reason, detail, proposalKind, usage, diagnostic, seconds, executable: { path, version, sha256 } }`.
   Never write model text other than `proposalKind`.

Run exactly two, sequentially, output under `$RUNNER/probes/codex-role-probe-<timestamp>-{planner,critic}/`:

- planner (routine, low): `$RUNNER/runs/wave40-sonnetplan-001/controllers/fabric-blue/model-request-1.json`
- critic (critic, medium): `$RUNNER/runs/wave40-sonnetplan-001/controllers/s05-01-apartment-mailboxes/model-request-4.json`

Pass = both `outcome: 'completed'` with a proposal admitted by the shared validator. A turn refused
by the shared validator (`invalid-proposal`, `wrong-role`) is a **model-quality** result, not a
transport defect: report it with its reason and stop there — do not retry in a loop (at most one
re-run per request). Report input/output/cached/reasoning tokens and seconds for each.

## Stop conditions (stop, report, do not work around)

- The native binary's size, sha256 or `--version` differs from the pin → report the new values;
  do not re-pin.
- Headless `exec --ignore-user-config` cannot authenticate, or needs any API key → stop. Do not
  drop `--ignore-user-config` (it would load the owner's plugins, live web search and
  danger-full-access sandbox).
- `--output-schema` rejects the unmodified contract schema → stop with the CLI's error text; do
  not rewrite the schema.
- `turn.completed` carries no usage → stop (receipts must be exact).
- Step 0 C shows a command actually **executed** despite `--disable shell_tool` and `--sandbox read-only`
  → finish the code (admission refuses it) but flag it first in the report.
- Smoke usage exceeds 64,000 input or 8,192 output tokens → do **not** raise policy bounds (they
  are the shared parser's maxima); land the code and report the numbers and route.
- Any baseline count rises or a new failing test name appears in an untouched suite → stop and
  reproduce against the baseline before attributing.
- The nested `codex exec` (Step 0 / § Smoke) is blocked by **your own** session's sandbox
  (network denied, `~/.codex` not writable, permission prompt) → land Steps 1-5 with their
  offline tests, skip the live turns, and report the exact error; the orchestrator runs Step 0
  and § Smoke outside the sandbox. Do not add `--dangerously-bypass-*` flags or change the nested
  argv to get past it.

## Report (your final message)

1. Commit hash and the exact file list (repo) and runner files changed + backup directory.
2. Step 0 findings 1-10 (including whether `$CODEX_HOME/AGENTS.md` is injected and whether an output-token cap key exists), with the final `CODEX_CLI_DISABLED_FEATURES` list and the event/item
   vocabulary admitted, and every DEVIATION block.
3. Acceptance 1-9 results with counts versus baseline, and the two mutation receipts.
4. Smoke: per turn outcome, reason, proposal kind, tokens (in/cached/out/reasoning), seconds.
5. Anything deliberately left undone (e.g. production launcher wiring, a `docs/` page, an ADR)
   stated as follow-up for the orchestrator.

## Implementation record — 2026-11-06

The active implementation instruction selects worktree `/Users/josenunez/Projects/pe-harness-wt/astra-cx1`, branch `astra/cx1`, starting at `c1e365895d92840aa2c8409983152af884bd0c3f`. The initial tree was clean. Repository product edits stay within the ownership table; the active instruction additionally requires these deviation records in this spec. Runner sources are outside git and were backed up before editing at `/Users/josenunez/Projects/Photo Editor Research/20261103-lean/runner-orig/cx1-20261106-073403`.

### Step 0 — observed CLI facts

Six CLI invocations comprised one configuration rejection and five subscription turns. No paid API was called. Raw stdout, stderr, last-message and receipts are retained at `$RUNNER/probes/cx1-step0-20261106T153137Z/` (directory 0700, files 0600); scrubbed clean text, image and tool-bait streams are committed under `scripts/generalImageWorker/__fixtures__/codex-cli/`.

1. Headless `exec --ignore-user-config` authenticated through the existing login: all five model-bearing runs exited 0 without a prompt. Credentials were not read, copied or printed.
2. The native realpath, 246,642,624-byte size, SHA-256 `74c6a6d263f40d65f99c27a815275f5b4ed0bcc2baecc396b4cf3255498bdfc0`, and exact `codex-cli 0.162.1` version match. All proposed feature names are recognized and none is marked removed. Strict config rejects the proposed output-token key; see deviation below.
3. With no positional prompt, stdin was read (`Reading prompt from stdin...` on stderr). A trailing `--image <absolute path>` was accepted. The generated 8 × 8 PNG is fully opaque red, independently inspected; the response nevertheless said `{"ok":false}`. Transport success does not establish visual correctness.
4. Clean observed events: `thread.started`, `turn.started`, `item.completed`, `turn.completed`; clean item type: `agent_message`. Admission recognizes the eight specified event types (`thread.started`, `turn.started`, `item.started`, `item.updated`, `item.completed`, `turn.completed`, `turn.failed`, `error`), but `turn.failed`/`error` refuse. Only `agent_message` and `reasoning` items are admissible; all other/unknown items refuse.
5. Usage fields observed: `input_tokens`, `cached_input_tokens`, `cache_write_input_tokens`, `output_tokens`, `reasoning_output_tokens`. Cache-write was zero in every capture; shared cacheWriteTokens remains zero. Cached input and reasoning output are subsets of their respective totals in every measurement; no reasoning-token addition is applied.
6. Every successful final `agent_message.text` matched the last-message file byte-for-byte and parsed as the simple schema object. The output file had no trailing newline.
7. Tool bait emitted no tool item. It emitted three completed assistant messages, ending with `{"ok":false}` and explaining that no shell tool was available. The strict single-message rule refuses that captured stream; no command execution was observed.
8. Clean A used 14,265 input tokens; A with `project_doc_max_bytes=0` used 14,267. The key was accepted but did not demonstrate instruction suppression and is omitted. Whether global AGENTS instructions are injected remains unverified; no global instruction file was read or moved.
9. `model_max_output_tokens=8192` was rejected before a model turn with `Error loading config.toml: unknown configuration field model_max_output_tokens in -c/--config override` (the raw error includes backticks around the key). The native output ceiling is unverified; admission keeps the fixed 8,192-token limit.
10. Disabling `code_mode_host` emitted an `item.completed` error: `Code Mode is unavailable because code-mode host is disabled. Code mode will fail closed; enable features.code_mode_host and install codex-code-mode-host.` Removing only that feature from the disable list eliminated the warning. Error items remain refused.

| Step 0 turn | Exit | Input | Cached | Output | Reasoning | Seconds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A, initial warning-producing flags | 0 | 14267 | 0 | 15 | 0 | 4.379 |
| A, clean flags | 0 | 14265 | 11904 | 15 | 0 | 4.483 |
| A, project_doc_max_bytes=0 | 0 | 14267 | 0 | 15 | 0 | 4.597 |
| B, one image | 0 | 14334 | 0 | 33 | 16 | 5.790 |
| C, tool bait | 0 | 57804 | 42752 | 173 | 10 | 13.846 |

Final `CODEX_CLI_DISABLED_FEATURES`:

```text
shell_tool unified_exec view_image apps enable_mcp_apps plugins remote_plugin
browser_use browser_use_external computer_use code_mode code_mode_only
image_generation artifact memories chronicle multi_agent hooks standalone_web_search
fast_mode ultrafast_mode skill_search tool_suggest sleep_tool goals
request_permissions_tool default_mode_request_user_input in_app_browser
```

### Live smoke

Exactly two sequential subscription smoke calls used the unchanged saved request except for routingPolicyId and maxModelCostMicros. Both used `gpt-6-astra`, standard tier, and admitted proposals through the shared validator with the caller's request identity. Both reported exit 0, process group absent, workspace removed, and chargedMicros 0. No image service was called and the smoke wave config was never launched.

| Saved request | Route / effort | Outcome / proposal | Input | Cached | Output | Reasoning | Seconds |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| fabric-blue/model-request-1.json | routine / low | completed / plan | 19478 | 0 | 345 | 0 | 14.175 |
| s05-01-apartment-mailboxes/model-request-4.json | critic / medium | completed / critique | 21465 | 0 | 948 | 177 | 50.946 |

Receipts: `$RUNNER/probes/codex-role-probe-20261106T154900Z-{planner,critic}/probe-summary.json` (0600). These prove transport and shared-proposal admission, not image-edit quality. The subsequent version-probe cleanup hardening is qualified offline; no additional live model calls are used for it.

### Acceptance and mutation evidence

All commands use this worktree; runner selftests set `LEAN_SELFTEST_REPO` to it. Baselines were captured before source edits at `/tmp/cx1-baseline-NXoXpt/`. Final focused logs are `/tmp/cx1-focused-v3.log` (7 files, 157 tests passed), `/tmp/cx1-eslint-v3.log` (clean), and `/tmp/cx1-ts-v3.log` (43 baseline script diagnostics, none in owned files).

| Acceptance | Baseline | Final | Result |
| --- | --- | --- | --- |
| 1: Codex + Claude + routing focused suites | Existing Claude suites retained | 157 passed, 0 failed, 7 files | Pass |
| 2: Worker folder | 1457 passed, 14 failed | 1516 passed, 14 failed | Exact same 14 failing names |
| 3: Controller + lib folders | 1332 passed, 68 failed | 1333 passed, 68 failed | Exact same 68 failing names |
| 4: App / scripts typecheck | 37 / 43 diagnostics | 37 / 43 diagnostics | Same diagnostic locations, none owned |
| 5: Focused ESLint | n/a | Exit 0 | Clean |
| 6: docs:check | Missing service.ts section-map literal | Same failure | No additional failure |
| 7: Guard mutations | n/a | Every selected mutant fails its named regression | Restored byte-identically |
| 8: Runner selftests | Claude 66, Gemini 105, summarize 85, summarize-delivery 116 passed | Codex 68; existing suites 66 / 105 / 85 / 116 passed, all zero failures | Pass |
| 9: Wrapper --check | n/a | Valid config exit 0; claudeRoles and Claude-provider configs each exit 1 | Parse-only; no wait or launch |

Worker final log: `/tmp/cx1-final5s-aH483F/worker.log`. Controller/lib final logs and exact failure-set comparisons: `/tmp/cx1-acceptance-zfyg3E/`. Final app diagnostic comparison: `/tmp/cx1-final-iJZksO/`. The only diagnostic-text changes are union-member ordering at three existing app sites and one existing script site. Final docs log: `/tmp/cx1-docs-final.log`.

Mutation receipts (every mutation was tested before byte-identical restoration):

- Standard service tier changed to priority: `pins standard speed and refuses forbidden model or effort values while allowing fast workspace paths` fails (1 failure); `/tmp/cx1-mut-speed-v3.log`.
- `command_execution` admitted: `refuses command_execution items` fails (1 failure); `/tmp/cx1-mut-tool-final.log`.
- Version-child close wait removed: `collects a hanging version child before returning on deadline` and `collects a hanging version child before returning on abort` both fail (2 failures); `/tmp/cx1-mut-version-v3.log`.
- Version cleanup halt bypassed: `halts after uncertain version process collection`, `halts after status verification cleanup is uncertain`, and `preserves the verification cleanup halt when Stop wins` all fail (3 failures); `/tmp/cx1-mut-latch-final.log`.
- Independent five-second version deadline removed: `caps version collection at five seconds even with a long caller deadline` fails (1 failure); `/tmp/cx1-mut-cap.log`.

Restored production SHA-256: process `840a0b4744ed70c688acf605a3b2aa4805a792150012136ad216479065666dea`, protocol `b09822ea57e2c74b973c6ea3074e205bc3611f3293189a4d1e248dde1c4103b4`, provider `fba53b2760e4b40876b16d38a5e600786052938f0465b1d830416fc8ddc5a78c`.

Runner logs: `/tmp/cx1-runner-codex-v2-final.log`, `/tmp/cx1-runner-claude.log`, `/tmp/cx1-runner-gemini.log`, `/tmp/cx1-runner-summarize.log`, `/tmp/cx1-runner-summarize-delivery-final.log`. Wrapper checks: `/var/folders/h2/r_nk05n12vg4v5f_rxyf65v40000gn/T/cx1-wrapper-check-zgq4z8kq/{valid,claude-key,claude-provider}.log`. Seven JavaScript syntax checks and `zsh -n run-codex-roles.sh` also pass.

Independent repository and runner reviewers report no remaining findings. Version lifecycle fault tests use controlled fake-process behavior; actual uncollectable OS processes were not induced. No live turns were repeated after offline lifecycle hardening.

### Scope and integration

Repository files:

```text
scripts/generalImageWorker/codexCliProcess.ts
scripts/generalImageWorker/codexCliProcess.test.ts
scripts/generalImageWorker/codexCliProtocol.ts
scripts/generalImageWorker/codexCliProtocol.test.ts
scripts/generalImageWorker/codexCliProvider.ts
scripts/generalImageWorker/codexCliProvider.test.ts
scripts/generalImageWorker/__fixtures__/codex-cli/text-only.jsonl
scripts/generalImageWorker/__fixtures__/codex-cli/one-image.jsonl
scripts/generalImageWorker/__fixtures__/codex-cli/tool-bait.jsonl
src/lib/automation/generalImage/types.ts
src/lib/automation/generalImage/modelRouting.ts
src/lib/automation/generalImage/modelRouting.test.ts
.codex/cx1-codex-cli-roles.md
```

Runner files created: `codex-roles.mjs`, `run-codex-roles.sh`, `probe-codex-role.mjs`, `configs/smoke-codex-roles.json`, `selftest/codex-roles.selftest.mjs`. Runner files changed: `gemini-roles.mjs`, `lean-launch.mjs`, `shared-backend.mjs`, `summarize.mjs`, `selftest/summarize-delivery.selftest.mjs`. `selftest/summarize.selftest.mjs` is byte-identical to backup. The smoke config preserves repo, defaults, tasks, maxRepairCallsPerTask and bestOf exactly.

No production-launcher wiring or ADR is needed for this milestone: Codex exposes only the existing propose surface through the lean runner. Production launcher, shared validator, provider.ts, docs, PLAN and changelog remain untouched. No wave, paid API, push, merge or rebase ran.

DG2 shares only `types.ts`: its three optional port methods are separate from CX1's two provider/revision unions. MKT1b has no CX1 overlap; MKT2 has no CX1 ownership overlap. MKT2's sibling-lane prose inaccurately lists provider.ts as CX1-owned; this implementation follows CX1's explicit prohibition and leaves it untouched. Runner changes have no sibling ownership overlap and are already present outside git; the integrator must preserve them or restore from the recorded backup. Integrate repository commits serially, preserving both types.ts hunks.

### Deviations

> **DEVIATION (implementation, 2026-11-06):** The active owner instruction selects `astra/cx1` at `c1e365895`, superseding this spec's older `harness/cx1-codex-cli-roles` / `db40beebd` checkout and single-commit wording. It also explicitly requires deviation blockquotes in the spec itself, superseding the older instruction to leave `.codex/` to the orchestrator. Work stays on the assigned branch and is committed in coherent owned-path changes, without push, merge or rebase.

> **DEVIATION (implementation, 2026-11-06):** The pinned CLI rejects `model_max_output_tokens` under `--strict-config`; it is omitted after the authorized retry. The fixed shared output-token limit remains 8,192 and oversized usage is refused. No native output-token cap is claimed.

> **DEVIATION (implementation, 2026-11-06):** The pinned CLI accepts `--disable code_mode_host` but emits an error item. Following Step 0 item 10, only that name is removed from CODEX_CLI_DISABLED_FEATURES. Clean probes then contain no error or tool items; admission never allows error items.

> **DEVIATION (implementation, 2026-11-06):** `project_doc_max_bytes=0` is accepted but changes clean A input from 14,265 to 14,267 tokens, with no suppression-sized reduction. It is omitted; global-instruction injection/suppression remains unverified and no global AGENTS file or credential file was inspected or relocated.

> **DEVIATION (implementation, 2026-11-06):** The one-image probe returns false for the independently inspected opaque-red PNG. The image argument and JSON output transport succeed; visual correctness is not claimed or weakened into an acceptance pass.

> **DEVIATION (implementation, 2026-11-06):** Adding the specified codex totals key causes four historical-key assertions in summarize-delivery.selftest.mjs to fail (112 pass / 4 fail); the saved baseline reproduces 116 pass / 0 fail. Under the conditional ownership grant, only the additive codex field is removed for historical byte comparison and the adjacent assertion explicitly requires codex:null and new-key order codex,delivery. The updated suite passes 116 / 0. Codex summaries also distinguish known token sums from turns with missing usage.

> **DEVIATION (implementation, 2026-11-06):** Independent review reproduces the initial version-probe owner returning before its child's close event on 5/5 short-deadline fake-executable runs. The group is already absent in those reproductions, so no surviving-process leak is claimed. Version verification is hardened to reserve collection headroom, wait for close plus group absence, and latch backend halt on distinguishable cleanup uncertainty. A subsequent independent reproduction found collection exceeding the five-second version cap (6.222 seconds under a 15-second caller deadline); every phase now uses its own bounded probe deadline. The same driver returns typed cleanup uncertainty at 5.001 seconds, and the short-deadline driver waits for close and group absence on 5/5 runs. Offline regressions and guard mutations qualify both fixes.
