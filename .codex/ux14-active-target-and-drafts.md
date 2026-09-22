# UX14 — Active editing targets and unfinished input

Read `AGENTS.md`, `PLAN.md`, `docs/agents/e2e-discipline.md`, and
`docs/agents/spec-authoring.md` first.

## Baseline and ownership

The round starts from a clean main checkout at `9d5c817c`. This round uses GPT-6 Sol and
GPT-6 Luna at the owner's request, with one writer per isolated worktree and
serial integration into `codex/ux14-20260922`.

## Observations to falsify

- `Toolbar` updates its roving target when the active tool changes, but does
  not reveal an offscreen tool selected by a canvas shortcut.
- `LayersPanel` focuses rows for panel navigation, but does not reveal an
  offscreen active row selected from the canvas.
- `AgentRunWorkspace` stores its unsent goal in component state. The shell's
  idle close path unmounts it without preserving or reviewing that draft.
- `GoalComposer` handles modified Enter without the IME composition guard
  present in `AskComposer`.
- `ToolOptionsBar` animates overflow scrolling despite reduced-motion settings.
- Hub search reports additional matches but exposes only 20 rows per kind, with
  no control to reach later matches; its kind filters have small touch targets.

## Implementation lanes

1. **Tools / Luna:** `Toolbar.tsx`, `ToolOptionsBar.tsx`, their focused tests,
   and a dedicated editor canary. Reveal externally selected tools while
   retaining canvas focus and deliberate scrolling; respect reduced motion.
2. **Layers / Sol:** `LayersPanel.tsx`, a bounded satellite if necessary,
   focused tests and a dedicated editor canary. Reveal externally selected
   active rows without stealing focus or disturbing search/filter state.
3. **Draft / Sol:** `AgentWorkspaceShell.tsx`, a narrow goal-draft seam in
   `AgentRunWorkspace.tsx`, `GoalComposer.tsx`, related copy and focused tests,
   plus a dedicated Agent Run browser spec. Preserve unfinished goals or
   explicitly review their discard; guard IME submit shortcuts.
4. **Hub / Luna:** `hubSearch.ts`, `ProjectHub.tsx`, `ProjectsSection.tsx`,
   related copy/search tests and a dedicated editor canary. Make later search
   matches reachable by keyboard and pointer; size affected touch controls
   consistently. Image ingest format policy is outside this slice.

The orchestrator owns this spec, its index, `PLAN.md`, `CHANGELOG.md`, final
integration, review decisions, and all combined browser/gate execution.

## Constraints and acceptance

- Preserve the existing dark design tokens, copy conventions and lazy chunks.
- No new authority, storage policy, execution grant, provider call or dependency.
- Existing live-run parking, Stop and consent behavior remains binding.
- Reveal only on relevant target changes; manual scrolling and typing retain
  control. Filtered or collapsed layer targets are not implicitly exposed.
- Cover actual user behavior and focus in a browser. Composition tests exercise
  dispatched composition signals; they do not claim native operating-system IME proof.
- Each lane runs focused tests and `npm run verify:quick` before committing.
- Review independently, integrate serially, run the full `npm run gate` once
  on the frozen combined tree under Node 24, and inspect the live result.
- Keep bundle limits and census baselines unchanged unless a measured UI
  improvement warrants lowering a census counter.

## Evidence and deviations

All four lanes are implemented, independently reviewed, and integrated. Focused
unit regressions for tool reveal, reduced-motion scrolling and layer reveal
failed on baseline source before the fixes. Every lane passed Node 24.20.0
`verify:quick`; the final lane counts are Tools 129, Layers 147, Hub 166,
and Draft 417 changed-attributed tests.

Independent review corrected retained panel focus during canvas selection,
Show More counts and focus, manual result-list scrolling, exact-document versus
unbound draft precedence, checkpoint resume retirement, and silent draft eviction.
Retained drafts contain text only in an on-demand runtime map; no consent,
execution state or reload persistence is introduced. The new AgentRunWorkspace
seam measures 9 residual closure ports under ADR 0068, within its 12-port limit.
The combined measurement includes the document-source effect dependency list
and the synchronous first-edit identity rebind.

Six new Chromium cases pass on the integrated tree:

- Tool shortcut reveal, canvas focus and deliberate scroll preservation:
  `/private/tmp/ux14-tools-browser.log` (1 passed).
- Hub pointer/keyboard activation beyond the first page and all four kind
  targets at 320 px: `/private/tmp/ux14-hub-layers-browser.log` (the two Hub
  cases passed; the separately corrected Layers fixture is recorded below).
- Actual Move pointer selection with retained row focus, full row visibility,
  an unobscured center and deliberate scroll preservation:
  `/private/tmp/ux14-layer-browser-visible.log` (1 passed).
- Idle close/reopen, modal Escape/reopen, composition refusal and successful
  submit after composition ends: `/private/tmp/ux14-drafts-browser-qualified.log`
  (2 passed).

Browser fixture corrections preserve the product contracts: Hub assertions use
the shared copy function; Pro Layers scrolls through its outer Radix viewport,
and the sample target is initially partially clipped rather than entirely
outside it; Escape closes the modal sheet, not the wide editor column.
The final layer assertion requires the whole row and its center to be visible.

The first complete gate on `0544c097` passed verification, 19,415 unit tests
(32 existing skips), and 199 editor browser cases. Agent browser qualification
found a retry regression: after an Autopilot output replaced the source, Edit
Request could transition to idle before the draft identity caught up and restore
an empty output draft over freshly typed text. `de553767` synchronously rebinds
an intentional edit before that transition. The unchanged cancelled-region-pause
browser case passes on baseline and repaired source; independent review is clear.

A second gate on `de553767` stopped at a 60-second native Clone test timeout.
The fixture imports the compositor directly and does not load Agent Run. Both
isolated checkouts pass; the complete unchanged baseline suite passes 19,394
tests, and the next integrated suite passes 19,415. The latter runs the Clone
case in 857 ms. No timeout, assertion, runner setting or source was changed;
the precise cause of the one timeout remains unconfirmed.

The next gate passes all unit and editor browser cases, plus 265 Agent cases,
but catches a fixture error in the new draft canary. Focusing the Close button
opens its tooltip, which deliberately owns the first Escape. Five repetitions
reproduce two failures. The canary now follows the existing responsive test's
pattern: focus the modal frame, await focus and no visible tooltip, then press
Escape. It retains exact draft restoration, modal closure and composition
assertions without a delay or product change.

Logs: `/private/tmp/ux14-gate.log`, `/private/tmp/ux14-gate-final.log`,
`/private/tmp/ux14-gate-qualified.log`, `/private/tmp/ux14-pause-baseline.log`,
`/private/tmp/ux14-pause-fixed.log`, `/private/tmp/ux14-parallel-baseline.log`,
and `/private/tmp/ux14-drafts-repeat-before.log`.

The corrected draft fixture passes all 10 cases across five repetitions
(`/private/tmp/ux14-drafts-repeat-fixed.log`), with independent review clear.

## Final qualification

**Complete.** The frozen combined tree `ea73d6084c15070afd79649056b7b9a3bedf372c`
passes `npm run gate` under Node 24.20.0 in 18 minutes:

- Verification and production build: green.
- Unit/native tests: 1,534 files, 19,415 passed, 32 existing skips.
- Editor browser journeys: all 199 passed.
- Agent Run browser journeys: all 266 passed, including both new draft cases
  and the unchanged cancelled-region-pause retry regression.
- UI census: all five viewports pass with no baseline differences.
- Bundle, shape, WASM and precache checks: all unchanged limits pass. Gzip
  totals are 211.97 kB entry, 548.25 kB boot, 1125.39 kB install-precached,
  634.24 kB on-demand Agent Run and 348.70 kB non-Agent on-demand.

`/private/tmp/ux14-gate-complete.log` ends with `GATE_RESULT=GREEN`. A final
live in-app-browser inspection at 1280 × 720 confirms the layered sample
renders and the Text shortcut reveals the selected toolbar button while the
canvas retains focus. The preview is available at `http://127.0.0.1:5173/`.

Only documentation closeout follows the frozen gate. No remote publication is
requested. Native operating-system IME, live-provider, hosted-service and
deployment proof are outside this UI-only round.
