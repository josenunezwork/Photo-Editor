# UX21 — Agent Stop and Start Over

Date: 2026-09-28
Status: qualified; local landing recorded in the evidence directory
Baseline: `10ce3a9fbbc0ec921f38422e6a214a5364762a88`

## Read first

Read `AGENTS.md`, `PLAN.md`, the UX20 specification, and
`docs/agents/{automation-contracts,e2e-discipline,verify-baseline}.md`.
Recheck each premise against the full caller before implementing it.

## Evidence and scope

### Stop revokes its browser-provider grant

A regular browser-provider run mints a real ADR 0046 grant. Main/keyboard Stop
and the proposal card's separate Stop callback both reach
`resolvePendingProposalReview('stop')`, but currently only abort the controller
and retire other run state. The grant remains current until fresh dispatch or
hard detach. Abort, generation and serial-dispatch fences already block the
normal post-Stop request path; this is a capability-lifetime defect, not evidence
of a late network send.

Synchronously revoke the existing browser grant at the shared Stop-decision
seam, before its no-pending-review early return. Keep the transport reference
for stopped-run preparation; its captured grant is revoked and fresh dispatch
already replaces it. Autopilot settlement already revokes, so repeat revocation
must remain harmless. Preserve all mutation publication and accounting rules.

> **DEVIATION (review, 2026-09-28):** the proposed review-resolution seam also
> handles trust-policy cleanup that can preserve a paused run for continuation.
> Its revocation in `6600d914` is therefore too broad. Move the revoke to the
> existing operator `stopOrClear` entry and route the proposal card's bespoke
> Stop callback through that same function. Main, keyboard, result and Autopilot
> Stop already use it. Retain the exact grant regression tests and add coverage
> that legitimate paused-run review-policy cleanup does not revoke its browser
> grant. Keep this intermediate failure and correction in the evidence.

Use the existing real grant mint and mocked transport resolver in the mounted
workspace test. Capture the exact grant/context, prove it is current before
Stop and revoked afterward, signal abortion, no subsequent request or local
mutation, and fresh preparation plus renewed arming. Cover both pending-provider
main Stop and proposal-card Stop. Prove the new cases fail on original source.

Natural terminal outcomes need a separate caller audit before generalizing this
revocation into every stage transition. Optional image-inspection cancellation
still has no measured product benefit; it remains outside this round.

### Start Over returns to the preserved request

Qualified UX20 desktop and phone screenshots show that Start Over returns the
run to idle but leaves focus and viewport at Watch. The preserved goal and fresh
Prepare action are above the viewport, despite the guidance inviting the user
to change the request. The button and Alt+R share the `revise` decision.

Return owned focus to the existing goal input after that decision settles, with
the goal visible for editing. Preserve the text, selection, fresh-consent
requirement and entire run cleanup. Respect a newer connected focus target,
nested focus layer, and workspace unmount. Ordinary Decide departures still
return owned focus to Watch. The design must account for retained Decide
content as well as an unmounted region; final handoff mechanism is recorded
after independent source review, before its implementation.

Independent design review chooses the shared `resolvePendingProposalReview`
seam: register the revision frame before clearing pending UI, so it precedes
the generic Decide departure frame. A small presentation-only satellite captures
the gesture's focused element and schedules through `useFocusHandoffs`. Permit
body/detached focus or that exact original element; deny a different connected
focus target. Request goal-input focus with block-start scrolling. Existing
typing, nested-layer and unmount guards remain authoritative.

Make only the pending proposal's private resolver report whether it won the
settlement (boolean); plan review is unchanged. The scheduled revision intent
requires that winning settlement, idle stage, cleared controller/run identity,
no newer pending proposal, and the same exact document object. Losing Stop/abort,
a new run or document, and newer user focus invalidate it. Keep the scheduling
mechanism in a satellite with at most 12 closure ports under ADR 0068, and record
the measurement. Mounted cases must cover a removed Decide and a retained read
receipt, preserved editable goal, no extra requests/mutations and fresh consent.

> **DEVIATION (implementation, 2026-09-28):** a read receipt is retained while the
> next proposal is pending, but established revise cleanup clears both journals
> and read results. `useAgentRunReceipt` therefore retires it after Start Over.
> The mounted two-turn case proves receipt presence before reset and retirement
> afterward, with a preserved editable focused goal and no extra request or
> mutating execution. The helper separately proves a surviving gesture focus
> owner. Keeping the old receipt after reset would change existing behavior.

## Ownership and verification

Root owns this spec, the index, PLAN, changelog, browser assertions and landing.
Two builders work serially in the attached `agent-engine-ux` checkout, with one
writer at a time. The engine builder owns only `AgentRunWorkspace.tsx` and its
main mounted test for Stop revocation. The UX writer receives a separate bounded
handoff after the engine commit and owns the focus implementation and meaningful
mounted regressions. Root documentation remains untouched by both. Discovery,
review and verification planning stay read-only until assigned an execution slot.

Use pinned Node 24.20.0. Each slice saves its original-source failures, focused
results, and `npm run verify:quick` before committing. Independent review checks
the final authority/focus behavior. Root runs responsive pointer and keyboard
Start Over browser cases, preserving request/history/consent checks, then freezes
the combined tree. Run `npm install`, one shared `npm run gate`, standalone
privacy inspection, a dev boot/HTTP smoke, and the agentic artifact suite because
the browser grant lifecycle changed. Record exact counts and failures. Land by
local fast-forward only, with the required main quick check and executable-tree
equivalence. The existing heartbeat remains active.

## Backlog corrections

Read-only discovery confirmed that two open PLAN checkboxes were already closed
by FIX1: native selection-mask resources with exact undo/redo, and HUNT1's
series-intent race caused by the late companion probe. The current implementations
and regressions remain present, and FIX1 records their qualification. Close those
stale checkboxes using that dated evidence; no new product work is claimed.

## Implementation and focused evidence

Engine `6600d914` reproduces two Stop grant failures on the original product
source. Independent review then found the shared cleanup seam too broad; a
paused-run continuation regression fails on that intermediate commit. Correction
`f3247117` moves revocation to operator Stop and reuses it from the proposal card.
The corrected focused suite passes 82/82; its quick check passes 18 files / 362
tests. Original Stop failures and intermediate continuity failure are retained.

Focus commit `6c7d0dd7` uses a small presentation satellite and the private
proposal settlement result. The mounted focus assertion fails on `f3247117`.
Final focused checks pass 3 files / 95 tests; the quick check passes 20 files /
338 tests. ADR 0068 measurement records seven closure ports, below twelve. One
initial test-only failure used an unavailable value matcher; it was corrected
to the repository's property assertion and the failure log retained. Independent
engine and focus reviews report no remaining blockers.

Lane logs are saved under `/private/tmp/ux21-qualification/{engine-lane,ui-lane}/`
until copied to the durable landing evidence. Responsive browser checks and
frozen-tree qualification are pending.

Both responsive browser cases pass in 15.0 seconds. Each exercises pointer
Start Over, then Alt+R after renewed preview consent, then a third proposal
approved into a real receipt. Goal text, editability, focus and viewport placement,
visible reachable preparation, unchanged request/history at reset, and fresh
unchecked consent are covered. Root inspected desktop and phone screenshots:
the preserved request and Prepare are together in view. Independent browser
assertion review is clear; an explicit Prepare visibility assertion strengthens
the same oracle in the frozen gate. Ordinary Watch departure remains covered by
the focused hook tests.

Late visual review found that block-start scrolling clipped the visible goal
label above the focused textarea. Root had already started the gate on `633a421d`
and terminated its owned process group during static verification before any
browser suite ran. That interrupted attempt is retained as evidence and is not
qualification. A small textarea scroll margin keeps the label, full input and
Prepare action together in view. The responsive tests now require full viewport
intersection for all three and no horizontal overflow in the workspace/editor.
Rerun the focused browser cases and quick check before freezing the repaired tree.

## Qualification repair: unavailable on-device preview

The full gate on `fc752c01` passed static/build checks, all 1,549 unit files
(19,649 passed; 32 existing skips), and 200 editor browser cases. The Agent Run
suite ended with 267 passed and one failed desktop prerequisite-viewport case;
census and bundle phases did not run. The trace shows the lazy Ghost storyboard
mounting after Make It was in view and pushing the missing-document action below
the fold. Its generic refusal asks for a new preview although no document exists.

Matched original-case runs pass in isolation on both `10ce3a9f` (9.8s) and
`fc752c01` (9.7s). A diagnostic using the real Ghost-mounted signal instead of
a fixed delay reproduces the same blocker viewport failure on both (22.8s and
23.2s). Their settled screenshots are byte-identical. This establishes a latent
baseline layout condition, not a regression from the new textarea scroll margin.
The probe source, traces, screenshots and logs are retained under
`/private/tmp/ux21-qualification/layout-repro/`; both checkouts are restored clean.

Accepted bounded repair: require a live open document in `GoalComposer`'s existing
Ghost eligibility predicate. Keep the current Make It prerequisite and its action;
add no replacement message. The same predicate must govern the dynamic import,
storyboard mount and load-unavailable fallback. Opening a document with the same
settled goal restores eligibility; closing it removes the unusable preview.
Provider routing, goal matching, focus, consent, run execution and history remain
unchanged. The UI builder owns only `GoalComposer.tsx` and its co-located test.

Prove the lifecycle with a positive mounted Ghost, document closure removing it,
and re-opening restoring it, plus initial no-document and provider cases. This
avoids a negative assertion that passes before lazy loading could occur. Save a
red proof on the original predicate, run focused/quick verification, and release
the writer slot. Root strengthens the existing responsive prerequisite browser
cases without scrolling past the defect, reruns the bounded browser cases, and
freezes the corrected combined tree for the full landing gate.

Repair `5332d67a` adds only the live document predicate and honest document
fixtures. Its lifecycle regression fails on the original predicate, then passes
with the repair. Focused coverage passes 75/75 and the quick check passes 20
files / 427 tests. The browser prerequisite case now waits for settled goal
preflight, verifies no missing-document Ghost, and confirms Ghost becomes
available after the actual Create Document action with the preserved goal.

### Qualification follow-up: defer local positive preflight without a document

The repaired focused browser run passes the Ghost assertion but still fails the
1280 × 720 prerequisite viewport case: a settled positive local-planner
preflight card alone pushes the existing missing-document action below the
fold. The same positive card is advisory until a document exists, while the
current action already states the concrete prerequisite and owns the path to
meet it. Defer only `local-planner-match` and `local-planner-plan-match` display
while no document is open. Keep their classification unchanged, and retain
provider, unsupported, unsafe, ambiguous and negated-plan feedback. The shared
`showPreflight` condition also removes `GOAL_VERDICT_ID` from
`aria-describedby`, so the textarea has no dangling description. A mounted
cycle proves a positive card and Ghost appear after opening a document, leave
on close, and return on reopen without moving focus or sending a request.

Follow-up `a6ad9856` passes 77 composer tests and quick verification (20 files /
429 tests). Both positive local reasons fail on the original `fc752c01` source
and pass through no-document, open, close and reopen states with the repair.
The browser regression now transitions from a visible unsafe verdict to the
positive goal and waits for the verdict to clear. This is a real settled signal,
not a fixed delay or an absence assertion that could pass before debounce.
After document creation, it requires the positive verdict and Ghost to return.

The corrected responsive browser checks pass all four cases in 20.6 seconds.
They retain the original unscrolled prerequisite viewport assertions at both
sizes, then cover pointer and keyboard Start Over and a newly consented edit.
The first Ghost-only repair's browser attempt (3 passed / 1 failed) remains in
`focused-browser-repaired.log`, with its failing desktop screenshot and trace.

## Final qualification and local landing

Frozen source: `f6ff3ac79276d3c9d831ce5ee01085b99b04aa7a`.
Runtime: Node 24.20.0, npm 11.16.0. Installation completed with exit 0 and left
the tracked tree unchanged. Independent source and six-image visual reviews are
clear. The repaired prerequisite and pointer/keyboard Start Over cases pass in
both focused execution (4 cases, 20.6s) and the full suite.

The shared gate is **GREEN** in 17m09s:

| Phase | Evidence |
| --- | --- |
| Static checks and production build | Passed, 0m53s |
| Complete unit corpus | 1,549 files; 19,652 passed; 32 existing skips, 3m17s |
| Editor browsers | 200 passed, 3m35s |
| Agent Run browsers | 268 passed, 7m41s |
| UI census | All five viewport sizes passed, 1m42s |
| Bundle guards | Passed with unchanged limits, 0m01s |

Gzip sizes are entry 214.65/340 kB, boot 551.50/700 kB, install precache
1,123.63/1,126 kB, Agent Run 639.45/642 kB, and other on-demand
349.75/356 kB. Lazy-loading, WASM and install-precache shape guards pass.
Standalone privacy inspection passes. The separate agentic artifact suite
passes all 24 cases in 1.8 minutes. The local Vite smoke returns HTTP 200;
the verifier stops its server and confirms no remaining owned server process.
No live-provider, hosted deployment, or remote publication is claimed.

Durable evidence is retained under
`.artifacts/test-results/ux21-qualification-f6ff3ac7/` in the primary checkout.
It includes original red proofs, the rejected intermediate Stop placement,
the interrupted pre-label gate, the first full gate failure, the matched
baseline diagnostic, the insufficient Ghost-only browser repair, final green
logs, and desktop/phone screenshots. `landing.txt` records final refs and
executable-tree equivalence after the documentation closeout and local
fast-forward. The earlier failures are not counted as qualification.

## Next bounded candidate

A source-only audit found that exact phrases such as “Make the active layer
hidden” and “Turn the active layer on” are understood by the existing visibility
builder and execution policy but omitted by the local planner's intent matcher.
Investigate a shared exact active-layer phrase matcher, preserving unsafe-term
precedence and using a non-additive score so mixed requests stay ambiguous.
Do not add bare “on”, “off” or “visible” keywords. This candidate is not yet
implemented or runtime-qualified. Natural-terminal browser-grant cleanup and
optional inspection cancellation also remain outside this slice.
