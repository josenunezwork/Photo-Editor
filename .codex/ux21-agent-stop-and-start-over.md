# UX21 — Agent Stop and Start Over

Date: 2026-09-28
Status: implementation and focused verification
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
