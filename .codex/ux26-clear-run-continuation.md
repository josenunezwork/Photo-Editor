# UX26 — Clear Run Continuation

Date: 2026-09-28
Status: complete — frozen qualification passed; local landing recorded in evidence
Baseline: `8e7353b1de1530e1feade637f0c861a08a01771b`
Checkout: attached `agent-engine-ux`, branch `codex/agent-engine-ux`.

## Evidence and intended behavior

The UX25 read-only follow-up found that an eligible finished run presents an
enabled Continue in a New Run card and a redundant disabled generic Ask action
with detail that describes ordinary run submission. Capture the mounted/browser
baseline before changing presentation. A valid continuation should present one
clear forward action while preserving the retained goal and fresh review path.

## Bounded scope

- Use non-null `availableContinuationSeed` as the presentation guard. The
  domain seed builder, view eligibility and wire contract stay unchanged. A
  terminal visual-budget outcome may retain a renderer recovery flag after its
  current preview was invalidated; Continue is the safe escape because it
  revokes that preview and starts a fresh, separately consented segment. The
  recovery action remains when no continuation seed exists.
- In `AgentRunStreamRegion`, omit only the generic action and its
  `AgentRunPrimaryActionDetail` when the seed exists.
- Mark the existing Continue button in `RunContinuationCard` as the primary
  action. Preserve exactly one marker across intake and stream.
- Pass the view availability boolean to Intake. While Continue is offered,
  omit its Make It/Prepare seats and Prepare guidance, disable composer submit
  and guard its submit callback. Disable the global prepare keyboard routes too.
  No new continuation shortcut is introduced; the focused native button works
  normally. This also covers eligible terminals whose preview was exhausted.
- Keep card placement, Clear Run & Receipts, authority explanation, status,
  preview, budget HUD, journal, History and Undo. Use existing design tokens.
- Do not change the domain seed builder, `startContinuation`, goal behavior,
  consent, provider transport, Stop, execution authority, fixed budgets or
  accounting. Workspace changes are limited to view/keyboard wiring and the
  measured focus repair after a finished preparation removes its focused button.
  Record its ADR 0068 seam. No dependency or bundle-limit change.
- Completed, stopped, ineligible, malformed-seed and mechanical-failure states
  retain their existing recovery controls. Independent review must verify that
  a continuation cannot hide a required failure/recovery action.

## Ownership and qualification

Root owns this spec, index, PLAN and final local landing. One builder owns the
presentation modules, bounded Workspace view/keyboard wiring, existing marker,
intake, Workspace and segment-train tests, the geometry/review browser acceptance
and changelog. Read-only UX and safety
specialists review before and after implementation. No concurrent writers.

1. Prove baseline duplicate action behavior with a focused meaningful regression
   before product edits; retain fixture errors separately from defect evidence.
2. Cover needs-input and budget continuation, single marker, absent generic
   detail, retained Clear, and unchanged ineligible/failure behavior.
   Include no-preview terminals under both intake paths, actual composer/global
   shortcut suppression, and overlapping recovery/budget state where Continue
   retires the invalid recovery preview before requiring a fresh preview and
   consent.
3. Extend existing mounted continuation coverage to retain its fresh preview,
   fresh consent, closed wire context and accounting assertions.
4. Browser acceptance uses the real post-mutation needs-input path. Prove the
   old edit remains in native History, Continue drafts the retained editable
   goal without requests or mutations, and Prepare Exact Preview is next.
   Capture desktop and phone layout; review Clear and its explanation.
5. Pin Node 24.20.0 / npm 11.16.0. Run focused checks, `verify:quick` before each
   coherent commit and `docs:check` for documentation changes. Never edit while
   a browser or gate is running.
6. Freeze the combined tree, then npm install and one shared full `npm run gate`,
   standalone privacy inspection and owned local dev/HTTP smoke. Preserve and
   diagnose failures before any rerun; do not weaken safety assertions.
7. Docs-only closeout, executable parity, local main fast-forward and main quick.
   Keep publication local. The heartbeat continues unless the user says stop.

Scratch evidence: `/private/tmp/ux26-qualification/`.

## Pre-implementation review refinement

The Stream-only hypothesis is insufficient. `prepareExactPreview` invalidates
the preview before refusing a consumed visual budget, so an eligible terminal
can still show Intake's Prepare or Make It seat. The goal composer also has its
own submit chord in addition to the global keymap. Both routes must yield while
Continue is offered.

Recovery preparation deliberately retains the old visual budget. At its limit,
it can leave renderer recovery required while the terminal budget status admits
a continuation seed. The initial recovery-precedence hypothesis was overbroad:
renderer recovery identifies an invalid current preview, while the valid seed
continues through the existing fresh-preview and fresh-consent boundary. The
Stream, Auxiliary narration and continuation handler consume the unchanged
seed selector. Architecture and safety review require these boundaries before
product edits.

The retained-preview baseline fails for both eligible outcomes in
`builder/baseline-duplicate-primary-red.log`. The initial no-preview fixture's
Make It observation is diagnostic, not a passing regression of the intended
Continue-only behavior. Convert it to the desired contract after the scope
refinement and retain its pre-change failure evidence.

## Implementation and qualification

`availableContinuationSeed !== null` now supplies the single presentation
availability value to the Stream, Intake and keyboard wiring. The existing
continuation builder and handoff remain unchanged. When the value is present,
Continue is the only primary marker; Intake omits its ordinary preparation
seats and guidance, its composer and submit callback yield, and the global
prepare chords do not start a capture. Clear, retained outcome evidence,
authority disclosure, History and Undo remain available.

The renderer-recovery/budget fixture confirms the corrected state precedence:
a recovery preparation can exhaust the retained visual budget, then Continue
retires the invalid recovery action without changing the document or History.
It exposes fresh Prepare, capture and consent before any later dispatch.

A focused accessibility proof starts with keyboard focus on Prepare Recovery
Preview. The finished null-preview transition removes that button and places
focus on Continue through the existing after-frame focus registry. The fallback
uses `continuationAction` before `prepareButton` only in that finished branch;
ordinary preparation failures retain their immediate Prepare focus behavior.
With only that fallback disabled and all other UX26 presentation changes kept,
the mounted test leaves focus on `body` (`recovery-focus-ux26-without-focus-red.log`).

The recovery fixture initially raced a post-mutation Milestone review. The
settled third provider failure is `stopped` / `rate-limited` with one execution
and two captures; it requires the visible Keep Edit before recovery becomes
available (`workspace-order-diagnostic-v2.log`). The final regression waits for
that state and resolves the review explicitly, so it does not depend on render
timing.

Qualification evidence under `/private/tmp/ux26-qualification/builder/`:

- Baseline duplicate-primary and no-preview Continue-only failures:
  `baseline-duplicate-primary-red.log` and
  `baseline-no-preview-continue-only-red.log`.
- Narrow focus baseline and restored candidate:
  `recovery-focus-ux26-without-focus-red.log` and
  `recovery-focus-candidate-v10.log`.
- Related mounted coverage: `continuation-related-full-v4.log` (159 tests).
- Focused browser proof: `needs-input-browser-v3.log` (one test), with desktop
  and phone continuation/Clear captures in `needs-input-browser-v3-artifacts/`.

The focused browser test uses the real post-mutation needs-input path. It
preserves the native edit and History before Continue, verifies Continue makes
no request or mutation, then verifies the retained goal and fresh Prepare are
available. The four captures scroll the continuation card and Clear control
into their independent workspace viewport before screenshotting.

### Final count grammar follow-up

Visual review of the continuation card found plural-only summary labels in the
single-count path. The card now derives its known summary labels and local
History phrase through `countNoun`, retaining the existing words for plural
counts while rendering singular labels such as “1 execution” and “1 review
checkpoint”. Focused card coverage pins singular and plural summary and
History phrases. The earlier text mismatch is preserved in
`number-copy-baseline-red.log`, which also contains an unsupported matcher
diagnostic; the original screenshots independently show the grammar defect.
The corrected focused card test is
`number-copy-focused-v1.log`.

The count follow-up passed `number-copy-verify-quick-v1.log` (445 tests),
`number-copy-docs-check-v1.log`, and the focused needs-input browser case in
`number-copy-browser-v1.log`. Its final desktop and phone continuation/Clear
captures are in `number-copy-browser-v1-artifacts/`.

## Stopping point (2026-09-29)

The user requested a stopping point before the full landing gate. At that point,
the heartbeat was paused and no further work was scheduled. The resumption below
supersedes this historical pause.

- Scope commit: `159270b9be7a887043fb7c9bdd013cf31c13cf97`.
- Presentation and focus commit: `756a6b63375d6788c9e49f98bd3264fc114ea543`.
- Final executable candidate: `1071e472e8bbd74f2011bef6b7b8c0bcc9eaa87f`.
- Independent source review found no blocking or material findings at that
  candidate against `8e7353b1`. Desktop and phone layout review was clear;
  its singular-count finding was fixed and recaptured. The final captures have
  no separate second visual-review sign-off.
- Focused evidence: 159 related tests, five card tests, 445 tests in the final
  implementation quick check, documentation check and one scoped browser case
  passed. Recovery plus visual-budget overlap has mounted coverage; the browser
  case covers the post-mutation needs-input handoff.
- The Workspace seam measures 10 residual ports (two refs, eight values, no
  setters), within ADR 0068's twelve-port limit. The measurement at `756a6b63`
  also applies to `1071e472`, which leaves Workspace unchanged.
- Main remains clean at `8e7353b1de1530e1feade637f0c861a08a01771b`, the qualified
  UX25 landing. UX26 remains committed on `codex/agent-engine-ux`.
- Full gate, production privacy inspection, dev smoke and local-main landing
  remain pending for UX26. Nothing was pushed or deployed.

Durable evidence is preserved on the primary checkout under
`.artifacts/test-results/ux26-paused-1071e472/`, including focused logs,
counterfactual failures, fixture diagnostics, screenshots, the closure-port
measurement, final source-review summary and stopping-state record. Resuming
requires explicit user direction, a fresh checkout/process audit, and the
repository's shared gate before landing this candidate.

## Resumption and first gate (2026-09-29)

The user explicitly resumed continuous work. Checkout/process inspection found
clean main at `8e7353b1` and clean integration at `c8a6b77c`, with no active test
or server process. The existing heartbeat is active again. Independent visual
review signed off the corrected singular-count desktop and phone captures.

The first frozen Node 24.20.0 gate at `c8a6b77c` passed verification/build, then
stopped at one static membership test: the exact primary-action owner list
omitted the newly marked `RunContinuationCard`. The complete unit run reported
1,548 passing files and one failing file; 19,723 tests passed, one failed and
32 existing tests were skipped. Later gate stages did not run. The matched
serial membership test passed 2/2 on main `8e7353b1` and failed 1/2 on the
candidate, attributing the mismatch to this change. The initial baseline
parallel invocation was rejected before collection and remains diagnostic only.

Commit `5804ddb5` registers exactly that fourth owner. The scanner universe,
exact owner equality and runtime single-primary assertions remain unchanged.
The focused membership/marker suites pass 18/18, and quick verification passes.

Visual review also found an ambiguous checkpoint status beside an applied edit:
the message said nothing in the document changed, without scoping that claim to
the save. Commit `625caaaa` scopes the saved/refused/failed messages to the
checkpoint save attempt. Storage, resume, consent and document behavior remain
unchanged. Existing checkpoint/park tests pass 8/8, quick passes 1,213 tests
across 79 files, and the real needs-input browser case passes in 11.2 seconds.
New desktop/phone captures retain the applied-edit and History evidence beside
the scoped checkpoint message.

Evidence: `/private/tmp/ux26-resumed-qualification-c8a6b77c/` contains the first
gate, baseline attribution and `owner-fix/` focused logs and screenshots. The
repaired combined tree was frozen for the shared gate below; the failed
attempt is preserved.

## Frozen qualification and local landing

Frozen `4189cc2156754e6f9ef3377f07795db02fbc4ce7` passes the shared gate under
Node 24.20.0 / npm 11.16.0 in 17m49s:

- Verification/build: 57 seconds; complete unit corpus: 3m37s, 1,549 files,
  19,724 tests passed and 32 existing skips.
- Editor browser suite: 200 passed in 3m52s.
- Agent Run browser suite: 271 passed in 7m41s, including the real needs-input
  continuation after a native edit.
- Five-viewport census: pass in 1m41s; no baseline or budget was changed.
- Bundle checks: entry 214.64/340 kB, boot 551.49/700 kB, install-precache
  1123.68/1126 kB, Agent Run on demand 641.07/642 kB, other on demand
  349.78/356 kB gzip. Shape, WASM and install-precache checks pass.
- Standalone privacy inspection passes. The owned dev server returns HTTP 200
  with a 2,601-byte body. An initial curl invocation omitted its URL and is
  preserved as a probe diagnostic; the corrected invocation passed. Owned
  servers were stopped and no test/server processes remained.

Independent source review cleared the exact fourth marker owner and scoped
checkpoint copy. Final desktop/390px phone review found no clipping or wrapping
regression and confirmed the status no longer contradicts the applied edit.
Screenshots do not independently qualify assistive-technology announcements.

The closeout changes documentation only. Local main receives the qualified
executable tree by fast-forward after clean-state and executable-parity checks;
`landing.txt` records the actual final refs and main quick result. No push or
deployment occurs. The resumed heartbeat remains active for the separate local
compound-goal planner investigation.

Durable evidence on the primary checkout:
`.artifacts/test-results/ux26-qualification-4189cc21/`. It includes the green gate,
privacy and dev logs, census, the earlier failed gate and baseline attribution,
focused evidence, screenshots, review summary and landing record.
