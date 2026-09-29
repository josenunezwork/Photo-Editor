# UX31 — Explicit Repeated Effects and Plan Consent

## Read first

Read AGENTS.md, PLAN.md, the UX30 specification, and
docs/agents/spec-authoring.md, automation-contracts.md, moving-files.md,
verify-baseline.md and e2e-discipline.md before the corresponding work.
Integration checkout: `/Users/josenunez/.codex/worktrees/agent-engine-ux/Photo Editor`,
branch `codex/agent-engine-ux`. Primary main starts clean at `519a1b62`.
Publication remains local.

## Evidence and goal

Qualified UX29/30 desktop and phone plan screenshots show the preview-consent
checkbox centered beside the middle of its multi-line explanation. Align it
with the title's first line, preserving the label's full-row target, unchecked
default, copy, focus order and consent semantics. Commit `8dd25192` changes one
layout class and its changelog entry; pinned quick checks pass 394 tests.
Final native visual acceptance is recorded below.

Source inspection identifies a separate possible false completion:
“Apply an invert filter to the whole image, then apply another invert filter
to the whole image.” Both clauses match adjust-invert, whose builder accepts
the empty parameter set. UX30's numeric guard excludes zero-parameter effects;
the direct shortcut can therefore produce one invert and complete from its
journal entry. Two inversions have a different result from one. This is a
source hypothesis until a decisive runtime reproduction proves it.

First reproduce the planner, policy and real mounted coordinator path using
the exact request, a successful single-invert control, and a semantic
restatement control. Await actual mutation, review and terminal completion;
an unavailable observation or transient requesting state proves neither
safe refusal nor false completion. Preserve diagnostic source and logs under
`/private/tmp/ux31-qualification/baseline/`, then restore temporary probes.
Executor-double evidence is not native GPU evidence.

## Suggested repair, conditional on reproduction

Refuse two explicit imperative clauses for the same zero-parameter effect
before the direct shortcut. Reuse the exact existing hasDirectCommandClause
grammar, moved with its phrasePattern dependency into the already shared,
import-free agentPositiveGoalGrammar leaf. Preserve both bodies exactly and
pin their extraction; execution policy imports them back without behavior
changes. Inventory source readers before moving. Do not import the policy hub
into the lexicon or create a new chunk.

Preserve single invert, a parameterless semantic restatement, UX30's numeric
repeats, parameter continuations, distinct-intent plans, and the downstream
duplicate guard. No new syntax, operation, plan authority, provider behavior,
resource rule, consent, Stop semantics or History/Undo behavior. This repair
must not start executing duplicate effect steps.

Remove only the redundant numeric-registry scan in the command-completeness
helper if its existing all-numeric effect-table invariant supports it. Agent
Run is 641.93/642 kB gzip; measure under Node 24.20.0 and keep every limit.
If the bounded repair does not fit, report that limit and defer it.

## Ownership and acceptance

One writer per checkout, serial handoffs. Root owns spec, index, PLAN, freeze
and local landing. Intake builder owns the completed two-file layout slice.
Verifier owns temporary reproduction probes while assigned the writer lock.
Engine builder owns the conditional grammar/classifier repair, focused
behavioral tests, a bounded existing native browser acceptance extension,
and CHANGELOG. Reviewer independently checks exact grammar preservation and
false-completion prevention. UX reviewer inspects native desktop/phone consent
captures. Verifier owns the frozen gate and normal test artifacts, with no
product edits during qualification.

Run focused checks and verify:quick before each coherent commit, docs:check for
docs, and one measured build/bundle preflight if needed. Freeze the combined
tree, then npm install and one shared npm run gate under Node 24.20.0. Follow
with standalone privacy inspection and local dev HTTP smoke; stop owned
processes. Confirm desktop and phone checkbox alignment, full label activation,
Space interaction and unchanged unchecked default. Preserve all baseline
failures, actual counts, visual limits and bundle evidence. Docs-only closeout
must preserve executable-tree parity before local main fast-forward and main
verify:quick. Keep the continuous-work heartbeat active.

## Reproduction and implementation

At `6be61d61`, the pinned Node 24 mounted diagnostic confirms the explicit
repeated-invert request makes exactly one manage_effect call with
invert-perceptual and empty params, advances revision and History by one, then
reaches local-agent-completed / finished. Single invert and semantic restatement
controls complete the same one-edit path. All make zero provider requests.
The pure planner and policy checks confirm a direct proposal and allowed_effect.
Six diagnostic tests pass; temporary probes are restored byte-for-byte.

The first diagnostic run expected the wrong policy code. Its failure is a probe
error, not evidence of product refusal. The corrected source, logs and summary
remain under baseline/. This is mounted coordinator evidence with a checked
executor double; no native pixel result is claimed.

Commit `d0ee3211` extends the existing command-completeness helper and repeated
pair guard. Zero-parameter effects require the shared direct imperative matcher
on each normalized clause; two explicit commands refuse before the legacy
direct shortcut. Single invert, semantic restatement, numeric continuations and
different-intent plans retain their routes. Numeric effects compare bindings
against the total registry parameter count, so a future nonnumeric field fails
closed. The two shared helper bodies are unchanged; new source hashes and import
assertions preserve their grammar and the existing three guard hashes.

Four new behavioral checks fail against original production. Candidate focused
checks pass 310 tests; quick checks pass 114 files / 1,989 tests; docs checks
pass. A preliminary source-pin assertion looked inside the classifier instead
of its helper; the corrected assertion retains the normalized call and import
proof. Independent source review is clear, binary patch SHA-256
`dc4768cba989b42e1b754d7d12077bcd278c4749e2910fafc00ce2caba88768d`.

Correct standalone preflight passes on Node 24.20.0: entry 214.65, boot 551.50,
install 1123.62, Agent Run 641.94/642, other on-demand 349.73 kB gzip. Shape,
WASM and 96-URL precache checks pass with unchanged limits. An initial preflight
used optional agentic mode and returned 676.12/668 kB; it is preserved separately
and requires same-mode baseline attribution, not a standalone regression claim.
No size refactor or limit change follows from that mode error.

The layout builder's first quick command completed 394 tests but its shell
wrapper then assigned zsh's reserved status variable. The successful repeated
wrapper is the recorded command exit; both logs remain in layout/.

## Remaining investigation

Source inspection suggests a separate Plan-pace case in one unsegmented clause:
“Add an exposure adjustment to the whole image with exposure 0.2 followed by
another exposure adjustment to the whole image with exposure 0.5.” The closed
segmenter does not split followed by; the builder takes the first value.
Ordinary policy rejects conflicting bindings, while approved-plan proof may
bypass that check and permit one-edit completion. This is source evidence only,
awaiting a decisive mounted reproduction with valid luminance observations.
It is outside UX31. A future repair must preserve the closed grammar and avoid
silently inventing a second executable step.

The frozen gate history and final native, privacy and dev-smoke evidence follow.

## First frozen gate and bounded test repair

Frozen `1fb31149` fails the first shared gate at the Agent Run browser stage:
verification passes in 55s, units pass 1,550 files / 19,746 tests with 32 existing
skips in 3m21s, and 200 editor browsers pass in 3m36s. Agent browsers report
273 passing and one failing in 9m07s. Total 16m59s, with census and bundle stages
not run. Main stays at `519a1b62`. The full log, failure screenshot, error context,
trace and seven successful visual frames are preserved in the primary checkout's
`.artifacts/test-results/ux31-qualification-1fb31149/`.

> **DEVIATION (verification, 2026-09-29):** The existing standing-consent
> revocation case times out on a real Stop pointer click after the leading
> inspection is approved. The trace shows stream and status content intercepting
> the target during automatic plan advancement, then the chip detaching at
> Finished. The unchanged case passes three times on the baseline and three
> times on the candidate under identical serial Node 24 runs. This does not
> establish a deterministic UX31 regression or prove absence of a concurrency
> sensitive interaction. Preserve the red; do not reclassify it as green.

Commit `8ee585f5` changes that test only. It captures the visibly pending leading
inspection action, clicks Stop while that decision still holds the run, asserts
chip removal and exact editor-state identity, then approves the same action and
requires the next consent generation while unfinished. There is no forced/DOM
click, added delay, extended timeout or product change. Three targeted native
repetitions and quick checks pass. Independent review confirms the test cannot
pass through spontaneous completion; patch SHA-256
`c33d974efe8267ac0ccc2ab7792653caa32c69d6858c93f462622b07037fc6f4`.
This qualifies revocation at a paused review boundary, not target stability
during automatic scrolling. A fresh shared frozen gate is required after the
repair; the initial red remains part of the evidence.

The first gate's native repeated-invert refusal, numeric refusal and full-label
click/Space cases pass. Independent visual review confirms first-line consent
alignment on desktop and 390px, readable wrapping and fully visible primary and
secondary actions without horizontal clipping. Phone acceptance uses the full
controls capture, not the mid-card phone image. Static frames prove no input
behavior; the browser cases provide that evidence.

Separate optional-agentic baseline attribution on clean detached `519a1b62`
confirms 676.07/668 kB gzip on Node 24.20.0, already 8.07 kB over budget. The
candidate measures 676.12. This mode remains unqualified; standalone success
does not qualify it. The source-map audit identifies no justified byte-saving
change from existing artifacts alone. Keep the budget and record this for a
later measured source analysis.

## Focus-restoration repair scope

Frozen `63223476` records a later shared-gate failure in an existing AppShell
focus case. `verify` passes in 54 seconds; `test:parallel` then reports 1,549 files /
19,745 tests passed, one failure, and 32 existing skips in 3m21s. The total
reaches 4m16s before downstream stages are not run. At `63223476`, the full
AppShell file reproduces the narrow focus result as fail/pass/fail under
isolated-source threads; the AppShell source is unchanged from `1fb31149`. A
clean detached `519a1b62` baseline runs the same full file as fail/pass/pass
(53 passed/1 failed, then 54 passed twice), so the defect predates UX31 but
the three-run samples do not support a frequency comparison. This is
timing-sensitive gate evidence rather than a product regression claim.

The initial modal-only repair did not explain the AppShell failure. It remains
an independent restoration fix: unmount captures ordered opener, shortcut, Ask
entry, and canvas candidates before scheduling, then restores the first target
that is still connected and non-inert only while focus remains lost. It never
queries a future document or overwrites a newer focus claim. Coverage pins a
disconnected captured target, an inert candidate, a temporary inert opener that
becomes eligible, and detached-modal active-element behavior.

Temporary focus tracing on the candidate reproduces the narrow Inspector failure
and records `AppShell.tsx`'s hub/Zen handoff frame as the canvas-focus caller.
The final scope therefore has two bounded effects: `AppShell` snapshots its
current canvas before scheduling, rechecks lost focus and target eligibility in
the callback, and cancels the frame on cleanup; the modal frame preserves its
separate ordered restoration boundary. Focused tests distinguish an obsolete
unmount/new-tree callback from a same-mount deliberate focus claim while
retaining ordinary hub-close and Zen-entry restoration. No authority, timeout,
or bundle-limit change belongs in either effect.


## Final qualification and local handoff

Commit `78566449` completes the two focus repairs. Original modal source fails
one new regression; original AppShell source fails both deterministic new
regressions and the existing intermittent Inspector case. The fixed AppShell
passes 56 tests in each of three serial runs; combined AppShell/modal checks
pass 71 tests. Quick checks pass five files / 111 tests and docs checks pass.
Independent production/test review is clear, patch SHA-256 against `63223476`:
`8c5561e25135537eaedbdb60426050c3d5d6cf9fa3a46e16f99f9fa98d9afba5`.

The combined frozen `78566449` qualifies on Node 24.20.0, npm 11.16.0 and
zlib 1.3.2.1-motley-42c2f19. After an unchanged npm install, the shared gate
passes in 17m26s: verify 55s; all 1,550 unit files / 19,753 tests with 32 existing
skips in 3m21s; 200 editor browsers in 3m37s; 274 Agent Run browsers in 7m52s;
five viewport census in 1m41s; bundle checks in 1s. The two earlier red gates
remain preserved. Final gate log SHA-256:
`85d3b2e5ce5ab4a2cebd88394795c9e6581520f974cf46e81ef5242571c9e23e`.

Standalone bundle checks pass with unchanged limits: entry 214.71, boot 551.58,
install-precache 1123.84, Agent Run 641.97/642 and other on-demand 349.77 kB gzip.
Shape, approved WASM and 96-URL precache checks pass. The separate optional
agentic artifact remains unqualified under its previously measured budget
excess; this standalone gate does not qualify that artifact.

The native repeated-invert refusal, repeated-adjustment refusal, consent
label/Space interaction, standing-consent revocation and normal sheet focus
restoration all pass. Fresh independent visual review uses ux27-plan-desktop.png
for complete desktop consent/actions and ux27-plan-controls-phone.png for 390px.
Both show first-line checkbox alignment, readable wrapping, contained rows and
visible Approve/Decline actions. The controls-desktop frame shows upper status
context instead and does not prove final-control visibility. Static frames
provide layout evidence only.

Standalone privacy inspection passes. Vite boots locally on owned port 5499
and returns HTTP 200; the listener and all owned verification processes are
stopped. Durable logs, baseline failures, trace probes, review receipts and
seven final visual frames live in the primary checkout at
`.artifacts/test-results/ux31-qualification-1fb31149/`. The directory name retains
the first freeze; the final gate is in its frozen-78566449 subdirectory.

This documentation-only closeout preserves the frozen executable tree for
local main fast-forward and a final quick check. Final refs, parity and clean
state are recorded in the artifact directory's landing receipt. Nothing is
pushed or deployed. The heartbeat remains active. The one-clause followed-by
case and optional-agentic byte work remain bounded follow-ups, not accepted
capability or artifact claims.
