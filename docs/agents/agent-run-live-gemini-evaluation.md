# Playbook: Live Gemini Agent Run Evaluation

> **Historical record:** the evaluator, browser spec and command were retired under
> [ADR 0101](../adr/0101-ask-only-ai-surface.md). The instructions below describe the
> former evaluator and must not be used as current run instructions.

## Former evaluator contract and dated evidence

The strict wrapper performs provider-free exact-title discovery with one inherited
admission descriptor, creates a fresh descriptor for the selected run, and passes it as fd 3. The
Playwright parent consumes that descriptor once, serializes the exact title through top-level config
metadata, and collects zero tests without admission. After creating the execution descriptor, the
wrapper also places the companion's retired fuse spelling only in a copied execution-child
environment. Discovery removes it, the operator environment is not mutated, and the companion
snapshots it at startup: absence preserves general companion behavior and emits no evaluation
headers. This wrapper-scoped legacy bridge is not admission and cannot make a bare Playwright config
collect a test; the fd descriptor remains the only test admission. Focused offline tests prove the
admitted bridge produces dispatch-count headers and preserves the one-use closed scenario set.
The evidence ledger records historical provider runs and their limits. It is not current provider
availability, model-quality, pricing, or deployment proof. Re-read the allowlist in
`scripts/agent-run-live-browser-eval.ts` before an authorized billed run; the dated 2026-08-12
archive proves only the configuration and observations it names.

## Evidence boundary

A live run may establish one narrow chain:

1. a real Gemini response reached the same-device companion;
2. the closed parser admitted one exact proposal;
3. the mounted editor showed that proposal before mutation;
4. the operator-authorized test driver crossed the displayed consent and proposal gates;
5. one checked local editor command published a native revision and History entry;
6. receipt-recorded fresh local visual validation and a privacy-safe receipt matched that publication.

It does not establish broad model quality, provider availability, price, deployment, file or browser authority, spatial
accuracy, secure redaction, project batching, or Jobs execution. Keep every claim scenario-specific.

## Preconditions

- Use a clean isolated worktree with its own copy of `node_modules`; never share the Vite dependency cache with
  another running worktree.
- Confirm port 4197 is free.
- Take credentials only from the photo-editor key wrapper (`~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini --`), never the shared-profile `run.zsh` or `load.zsh`. Never print, inspect, copy, or persist their values.
- Use only the fixed generated 64 × 48 fixture in `tests/e2e/agent-run-live-fixtures.ts`. Do not use user files,
  project names, EXIF, paths, hosted content, or private imagery.
- Run `npm run typecheck` and the focused scorer/wrapper tests before spending a provider call. The wrapper performs
  its own credential-free Playwright `--list`; a bare live config intentionally collects zero tests.
- Never start a live run while another test owns port 4197 or while a writer is changing the worktree.

## Required browser invocation

Choose one exact title from `LIVE_BROWSER_EVALUATION_TEST_TITLES` in
`scripts/agent-run-live-browser-eval.ts`, then run it through the strict wrapper:

```bash
~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run \
  --profile photo-editor --aliases gemini -- \
  npm run automation:agent-gemini-browser-eval -- \
  --live \
  --allow-remote-content \
  --grep "live Gemini flips the active raster layer horizontally with one checked revision"
```

The wrapper list-verifies that the selector resolves to exactly one allowlisted full title before it resolves the
credential. A missing flag, partial title, extra Playwright argument, or unlisted test stops without a provider call.
Do not use the broad `test:e2e:agent-run:live` script for billed evaluation.

The wrapper writes each short-lived title-bound admission to a mode-0600 temporary file, opens it read-only, unlinks
the path, and passes only that descriptor as fd 3 to its Playwright parent. Discovery and execution use separate
one-use descriptors because the first config read advances the shared file offset to EOF. The initial Playwright
parent consumes and closes the regular admission file before server or worker spawn, while worker-side config reloads
leave Playwright's non-file IPC descriptor untouched. Top-level config metadata carries `{title, version}` to the
billed test, which checks it before navigation. No admission path, nonce, reusable bearer value, or admitted title
enters the child environment. One content-free compatibility bit does: only the copied execution child receives
`GIMPSHOP_AGENT_LIVE_BROWSER_EVAL=1`, after its fd admission exists, so the Vite companion selects the counted
responder and emits the required headers. Discovery explicitly removes that spelling and the wrapper never mutates
the operator environment. The admitted Node subprocess intentionally inherits the Keychain-loaded provider key so
it can start the same-device companion; the harness never serializes that key into admission metadata,
browser/static code, screenshots, or documentation. Provider-free discovery scrubs it. A broad script, copied
environment marker, or worker-side config re-import cannot admit a scenario; it fails before browser or provider work
instead of producing a misleading all-skipped success.

The three admitted selectors are deliberately copyable and exhaustive:

| Scenario | Exact command |
| --- | --- |
| Opacity 42% | `~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:agent-gemini-browser-eval -- --live --allow-remote-content --grep "live Gemini applies the exact active-layer opacity request with a reviewed local mutation"` |
| Flip horizontal | `~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:agent-gemini-browser-eval -- --live --allow-remote-content --grep "live Gemini flips the active raster layer horizontally with one checked revision"` |
| Gaussian Blur (registry defaults) | `~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:agent-gemini-browser-eval -- --live --allow-remote-content --grep "live Gemini adds a non-destructive Gaussian Blur effect with registry defaults in one reviewed local mutation"` |

## Optional screenshot evidence — integration required

The default live suite must remain artifact-free. The publisher is provider-free tested, but a run
label alone neither authorizes nor creates evidence. An owned integration must collect all four
frames, pass the admitted exact title into the allowlisted summary, and publish only after the
semantic assertions pass. Once that integration exists, the operator command form is:

```bash
GIMPSHOP_AGENT_LIVE_EVIDENCE_RUN=2026-08-12-gaussian-blur-01 \
  ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run \
    --profile photo-editor --aliases gemini -- \
  npm run automation:agent-gemini-browser-eval -- \
  --live \
  --allow-remote-content \
  --grep "live Gemini adds a non-destructive Gaussian Blur effect with registry defaults in one reviewed local mutation"
```

The label must be a date plus optional lowercase kebab suffix. The spec then writes one scenario directory containing
four whole-window JPEGs and an auto-generated `capture.json` beneath
`docs/evidence/live-gemini/<label>/<scenario>/`:

1. exact preview and unchecked transfer consent;
2. proposal visible before the one-use **Approve** action;
3. changed result awaiting the still-unsettled **Keep Result** / **Undo** decision;
4. open Ledger drawer with the receipt and two journal rows.

Before each write the test scans visible text for API-key prefixes, credential names, image data URLs, and local home
paths. It moves only the pointer, never focus, because focus participates in reviewed-preview state. Inspect every
image at original resolution before retaining it. A screenshot is a dated observation, never a canonical product
fixture or a replacement for its semantic and pixel assertions.

Use a fresh label for a rerun. The test buffers all four frames in memory and publishes only after the scenario's
semantic assertions pass. It writes every frame with exclusive creation into a private sibling staging directory,
flushes the auto-generated capture manifest last, verifies the exact file set, and atomically renames that complete
directory into the scenario name. A write or rename failure removes staging output; an existing scenario or any
abandoned `.staging-*` entry stops before navigation or provider work. A label may collect the three distinct
scenario slugs, but it never replaces an earlier observation in place.

The publisher also validates the trusted repository/evidence-root containment, rejects symlinked or non-regular
entries, rejects duplicate-scenario writers with an exclusive scenario lock, pins staging identity by device/inode,
and re-reads every published byte after rename. Different scenario slugs use different locks and must be invoked
sequentially; if they race, publication fails closed and may retain neither scenario. Those are crash, stale-output,
and accidental-concurrency controls, not a concurrency queue. Node does not expose portable no-follow
`openat`/`renameat2` primitives, so this is not a security boundary against an actively malicious local process racing
the final pathname syscall.

## Fuses that must remain closed

- One browser companion POST per named scenario; any second POST is aborted.
- At most two upstream Gemini dispatches for that POST, including correction.
- The browser permits local application assets plus the status and turn endpoints. It blocks service workers, every
  off-origin request, and POSTs to other local-AI endpoints; the companion separately enforces its server routes.
- Service workers, automatic screenshots, traces, and video remain off.
- The test waits for **Gemini companion connected** and explicitly selects **Gemini (companion)** before preparing a
  preview. Never rely on the automatic source fallback.
- Proposal receipt is required before approval; revision and History must remain unchanged while the proposal waits.
- The receipt is read from the real **Ledger** drawer. Do not look for its portaled controls inside the workspace.
- Budget and receipt parsing pin the current 20-turn / 4-edit / 12-view contract, including repair refund counters.
- No fixed sleeps. Wait on the companion response, rendered state, document witness, or other real signal.

Do not loosen one of these constraints to make a model response pass. Classify the response or fix the harness.

## Required proof by scenario

| Scenario | Local proof after approval |
| --- | --- |
| Opacity 42% | Active-layer opacity exactly `0.42`; revision 1 → 2; History 0 → 1; one mutation and two visual observations in the receipt. |
| Flip horizontal | Reviewed PNG is a row-local mirror of the pre-edit PNG within the fixed byte tolerance; exact native History label; revision 1 → 2. |
| Gaussian Blur (registry defaults) | One enabled `gaussian-blur` node at the registry default stdDev, opacity 1; exact Undo removes it and Redo restores it. |

Record the companion POST count and the `x-gimpshop-eval-gemini-dispatches` header. Never infer token count or price:
the current runtime does not retain Gemini `usageMetadata` in a redacted cost ledger.

## Failure handling

- First decide whether the failure occurred before a companion POST, after provider response but before proposal
  admission, before approval, during local execution, or after publication in receipt/visual verification.
- Preserve the one-call fuse. A retry is a new explicitly admitted run, not an automatic hidden retry.
- If the source reads **Local planner**, the live evaluation is invalid even if the edit is correct.
- If a mutation exists without a complete receipt, stop. Do not recast it as success.
- If a screenshot helper changes focus, scroll, source, preview, consent, revision, or History, fix the helper; evidence
  capture must be observational.
- Keep negative evidence. A model/schema rejection or a harness race belongs in the dated ledger with its exact stage.

## Current no-go lanes

- Do not use the strict billed evaluator to claim Gemini Plan Mode until the parameter/content-authority tradeoff
  found in the 2026-08-12 audit has an explicit ADR 0021 retain-or-tighten decision and local adversarial proof. The
  product path remains available under ADR 0021; this evaluator exclusion is not a kill switch. Its former live probe
  is now a static skipped sentinel, and its title is absent from the strict wrapper allowlist.
- Do not claim live mask authoring or selection-to-mask cutout. The current mask proposal allowlist and resource-backed
  texture execution are incomplete.
- Do not claim live repair-loop evidence. The current live fuse is one companion POST, while repair requires a typed,
  multi-turn shortfall contract and distinct attempt accounting.
- Do not promote provider output into `docs/screenshots/`. The manual atlas remains deterministic and keyless.

## Handoff checklist

- Add one dated row to [the live evidence ledger](../evidence/agent-run-live-gemini-ledger.md).
- Link the reviewed screenshot set, but do not quote or retain raw provider output or reasoning.
- State the exact command, test title, model/profile, companion POST count, upstream dispatch count, local witness, and
  known limitations.
- Commit evaluator changes before a retained run. Pin that full commit and SHA-256 digests for the config, admission
  helper, wrapper, fixture, scorer, browser spec, and publication helper in the run manifest; never describe
  uncommitted harness state as reproducible evidence.
- Run `npm run typecheck`, `npm run build`, `npm run docs:check`, the focused live scorer/wrapper tests, and the full
  serial Vitest suite before committing harness or documentation changes.
