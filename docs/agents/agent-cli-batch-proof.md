# Coding-agent CLI batch proof

Measured 2026-11-14 on this Mac in the isolated `cx/agykit` worktree, with
implementation commit `605c05f23ea506ed75b54696059158c2a076f80c`.
Codex CLI 0.162.1, Antigravity 1.5.9, Node v26.12.1; installed repository npm
dependencies. Each CLI was invoked once, sequentially, with a 540-second
process-group deadline and an outer 570-second subprocess deadline. Both
finished without either deadline firing. This is one observation per CLI, not
a comparative performance benchmark or a claim about quotas on other accounts.

The [machine-readable receipt](../../scripts/automationAgentKit/smoke-proof.json)
retains exact argv strings, including the complete prompts, input/output hashes
and browser results. The AGENTS pointer occupies bytes 92–126 (zero-based);
the 24,000-byte cut falls at line 300, inside the loose agent-module notes.
The generated rules file is 4,514 bytes.

## Results

| CLI / model | Exit | CLI wall seconds | Supervisor wall seconds | Completed / planned | Withheld |
| --- | ---: | ---: | ---: | ---: | ---: |
| codex / `gpt-6.1-sol` | 0 | 46.562223 | 46.461422 | 3 / 3 | 0 |
| antigravity / `gemini-4-hydrogen-medium` | 0 | 34.356922 | 34.254656 | 3 / 3 | 0 |

Both agents wrote their input manifest, ran the shipped `graphics:pack` command,
and ran `graphics:pack -- --verify`. Pack and explicit verification exited 0.
Each pack delivered 13,269 PNG bytes. Explicit verification returned complete,
3 checked outputs and 13 checked files. The saved `verification.json` records
11 checked files before the final verification/completion receipt pair.

All three delivery PNGs are byte-identical across agents. An independent
`pngjs` decode also found each output 800 × 800, every alpha byte 255, all four
corners white, and nonwhite content present. Output filenames are identical.
The source previews match as well. Whole output folders do **not** match:
reports include elapsed times, and Codex supplied an optional attribution field
that Antigravity omitted. The saved manifest hashes are therefore different.

| Delivery | Bytes | SHA-256 (same in both runs) | Nonwhite pixels |
| --- | ---: | --- | ---: |
| `a001-image-01--t01-square-white--e13c8aaa1ff9fbc7.png` | 4438 | `4ac051902825056f1b358bc9dabeda99e97a01c4b43c2b9af360fed18ebd8618` | 128721 |
| `a002-image-02--t01-square-white--87dac59822d87544.png` | 4424 | `2a4b4984e8c67cbe8ca49e83a69a6340f5c8ceefb43a1a3770eab42eac0e8b09` | 144761 |
| `a003-image-03--t01-square-white--54171b2e701b6908.png` | 4407 | `732e54aaf27f3065110d428dc8b89f234e28bf4c90ece71b1a99a72118974ab7` | 160800 |

## Exact invocations

Generate the three small owned fixtures (landscape, portrait and semitransparent
square) using the checked-in deterministic generator. The parent already existed:

```bash
mkdir -p .tmp/agykit-proof
node scripts/automationAgentKit/smoke-inputs.mjs .tmp/agykit-proof/input
```

Create separate existing `codex` and `antigravity` output parents, substitute
absolute input and output directory paths into the shared prompt below, and
save `task.md` in each parent. The pack destination child must remain absent.
The shell forms of the exact recorded argv follow; `$TASK` expands to that saved prompt.

### Codex

```bash
cd /Users/josenunez/.gimpshop-worktrees/cx-agykit
TASK="$(cat /Users/josenunez/.gimpshop-worktrees/cx-agykit/.tmp/agykit-proof/codex/task.md)"
node automation-agent-kit/prompts/run-headless.mjs 540 codex exec --cd /Users/josenunez/.gimpshop-worktrees/cx-agykit --skip-git-repo-check -m gpt-6.1-sol -c 'service_tier="default"' -c 'model_reasoning_effort="low"' --sandbox workspace-write --add-dir /Users/josenunez/.gimpshop-worktrees/cx-agykit/.tmp/agykit-proof/codex "$TASK"
```

### Antigravity

```bash
cd /Users/josenunez/.gimpshop-worktrees/cx-agykit
TASK="$(cat /Users/josenunez/.gimpshop-worktrees/cx-agykit/.tmp/agykit-proof/antigravity/task.md)"
node automation-agent-kit/prompts/run-headless.mjs 540 /Users/josenunez/.local/bin/agy -p "$TASK" --model gemini-4-hydrogen-medium --dangerously-skip-permissions --add-dir /Users/josenunez/.gimpshop-worktrees/cx-agykit/.tmp/agykit-proof/antigravity --print-timeout 540s
```

Each agent ran the following pipeline commands, substituting its own absolute
output parent shown above. These exact npm invocations exited 0 in both runs:

```bash
npm run graphics:pack -- --manifest "$OUTPUT_DIR/input-manifest.json" --out "$OUTPUT_DIR/pack"
npm run graphics:pack -- --verify "$OUTPUT_DIR/pack"
```

Codex additionally ran `npm run automation:agent-preflight` (exit 0). The parent
also ran preflight successfully before either CLI. Antigravity did not repeat
preflight inside the shared task; the launch recipe instructs the operator to
run it before launch.

## Shared task as exercised

Only the two absolute directory substitutions differed. The original template
was the generated `prompts/headless-task.md` at the implementation commit above:

```text
Read automation-agent-kit/AGENT_RULES.md completely, then docs/GRAPHICS_PACK.md.
This is a local batch execution task, not a repository implementation task.
The existing input directory is supplied below. Its three PNGs are synthetic,
owned and approved for this run, with sRGB sample interpretation explicitly
approved. Sort their names. Use stable asset ids equal to each filename stem
and target id square-white. Using the shipped graphics:pack pipeline, contain-fit
each entire original frame to 800 by 800 pixels on white, without cropping or
upscaling. Compute SHA-256 of each original and write the canonical input manifest
at <OUTPUT_DIR>/input-manifest.json, with absolute input paths. Create only the
output parent; the pipeline destination <OUTPUT_DIR>/pack must not exist yet.
Run the pack and its --verify command. Do not write a replacement image pipeline.
Do not upload anything or invoke any other model, agent, image service or server.
Do not edit repository files, install packages, commit or run repository gates.
Wait for real process completion and stop every process you start before returning.
Report exact commands, exit statuses, output paths and completed/withheld counts.
If an input fails, retain its reason and continue only as the pipeline permits.
Input directory: <INPUT_DIR>
Output directory: <OUTPUT_DIR>
```

No tool failure or missing execution instruction required intervention. Both
agents used the pipeline documented by the kit without a custom renderer.
The optional-attribution difference exposed an underspecified metadata choice;
the final shared prompt now explicitly omits optional attribution unless the
operator supplies its exact text. That wording refinement was unit-tested;
the two model runs were not repeated after it. PNG parity already held without it.

## Browser observation and retained artifacts

The private server was started with:

```bash
VITE_AGENTIC_BUILD=true npx vite --host 127.0.0.1 --port 13000 --strictPort
```

Playwright opened the Codex pack's proof at 1440 × 900 and waited for every image
to finish loading. HTTP 200, six loaded images (three source previews and three
800 × 800 deliveries), zero page errors. The observed sheet shows complete
counts, centered full-frame subjects, white padding, and the semitransparent
square correctly flattened onto white. The screenshot was visually inspected.
No application layout changed, so no second viewport was needed. The Vite
process group was stopped, and port 13000 had no listener afterward.
Both supervised CLI process groups exited, with no launched agent/worker left.

The Playwright script is retained at
`/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/565283df-20a3-4745-8bf0-bf19691f928c/scratchpad/cx-agykit/proof-browser.mjs`.
Raw commands (argv JSON), prompts, stdout/stderr, wall-time receipts, manifests,
PNG packs, comparison JSON, browser receipt and screenshot remain under
`.tmp/agykit-proof/` in this worktree, ignored by git. This document retains the
portable measurements and hashes; it does not claim those local logs are remote
or durable backups.

## Checks and limits

- Focused unit/process coverage: preflight cut/version/availability checks,
  generated rules and both recipes, process exit/deadline/descendant cleanup,
  kit inventory, artifact parity and recipe/playbook contracts.
- App typecheck, lint, docs and comment checks passed. Automation artifacts were
  regenerated and parity checked; mechanical pins were refreshed.
- The additional scripts typecheck fails on an unchanged baseline spec:
  `tests/e2e/inspector-review.editor-canary.spec.ts:89` reads `structure.groupCount`,
  absent from the status type. That spec must query the editor store's actual
  group layers after Undo, or use an existing exposed status field that proves
  the intended invariant. Do not add a production status field merely for this
  unrelated test. The precise replacement is a `page.evaluate` import of
  `/src/state/editorStore.ts`, counting `document.layers` with `type === 'group'`,
  and asserting zero. The same invalid line exists in the parent commit.
- No Playwright spec pins the kit's CLI recipes; the real CLI runs and focused
  process tests cover this path. No existing editor e2e spec was modified or run.
  No full unit corpus, Playwright suite, gate, build or census was run.
- These are the three requested synthetic fixtures. The image algorithm did not
  change. No 12 MP photograph quality claim, provider-image request, quota
  exhaustion trial, Windows execution, or broader CLI/model support is established.
- `catalogue:prepare` is absent in this checkout. Conditional generated wording
  is covered for presence and absence; no sibling worktree was read or changed.
- Pins also removed two already-absent `.DS_Store` entries from the existing
  source inventory. No source file was deleted for this work.
