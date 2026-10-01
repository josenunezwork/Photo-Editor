# UX156 — Comparison Focus Ownership

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux149-provider-final-review-scope.md. Date: 2026-10-01.
Isolated branch codex/ux156-comparison-focus starts at engine 61fb701a.
Qualified primary main b2ddd3c1 stays unchanged. Owner says “also dont test until
end”; this resumed round remains local and unqualified.

## Evidence and goal

Workspace compareProposalOptions queues proposalOptionInitial after asynchronous
strength preview rendering (AgentRunWorkspace.tsx:11046). The contact sheet also
mounts its Proposed radio with unconditional autoFocus (:238). Moving native
focus to enabled Stop during requestStrengthVariantPreviews can therefore be
overridden by both later paths. The shared resolver protects typing and nested
layers, but an ordinary connected button can still lose focus. Actual Stop
retirement is already correct. This is source reachability, not a native repro.

Respect a newer focus choice while preserving the ordinary Compare Options to
Proposed path and separate approval. Readiness must come from the initial radio's
committed binding; a completed render request does not prove that control exists.

> **DEVIATION (design, 2026-10-01):** Initial three-file discovery proposed one
> guarded completion frame plus disabling native autofocus. The separate lazy
> ProposalOptionsSheet under AgentRunDeferredSurface (DecisionRegion:99/:745)
> can bind later even though its module is warm. afterFrame resolves once and
> no-target does not retry (focusHandoff:230/:358). Use a finite committed-ref
> readiness signal, adding the explicit DecisionRegion callback seam.

## Ownership and suggested design

One isolated builder is the sole product writer, owning exactly:

1. src/ui/automation/agentRun/AgentRunWorkspace.tsx
2. src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx
3. src/ui/automation/agentRun/proposal/ProposalPreviewControls.tsx
4. src/ui/automation/agentRun/AgentCandidateContactSheet.tsx

Root owns records/commits and serial import after explicit writer return. The
engine data writer owns Store/Context in the separate engine checkout. Preserve
existing work and branches. Revised architecture, adversarial and matching UX
designs are GO. Commit these records before product work starts.
Falsify assumptions and record dated deviations here before relying on them.

Capture native activeElement at the Compare Options gesture before synchronous
admission and its first await. On exact successful outcome, create a private
one-slot focus intent before publishing comparison state. It carries the exact
comparison/pending review, captured origin and attachment ownership. Replace the
unconditional outcome-frame move with the committed initial-radio readiness path.

An optional DecisionRegion callback reports the comparison, nullable initial
radio and opaque attachment ticket after binding the existing registry. A
memoized composed binder tracks which ticket owns that registration; a stale null
callback unbinds and retires only its matching registration/attachment. Each real nonnull attachment schedules
one guarded frame; a distinct attachment ticket invalidates older detach/rebind
frames, including a rebind of the same node. No polling or repeated-frame retry.
In that frame require the mounted Workspace, exact intent/comparison/review,
current attachment, connected radio and exact registry identity. If the target
is genuinely absent/disconnected, retain the intent for a later real attachment.
Retire stale comparison/review/lifetime intent; never transfer it to a new review.

At actual handoff read native activeElement again. Permit the captured origin or
abandoned body/null/disconnected focus; preserve a different connected non-body
control. Consume the exact intent once before delegated focus or an explicit
newer-focus, typing, nested-layer, hidden/inert-destination rejection. Keep the
shared resolver's eligibility, reveal, preventScroll and block-start behavior.
A rejected request must not become focus debt when the surface returns later.
Discard, selection, Stop, document/review replacement and Workspace cleanup retire
the private intent and attachment without changing existing execution retirement.
Do not require the preview-operation ref to survive its existing finally cleanup.

Add optional ContactSheet autofocus policy defaulting to its existing true value.
The Workspace-owned production route opts out only when its mounted-ref callback
is supplied; default direct callers keep native autofocus. Preserve initial
Proposed selection, registered radio, arrow keys, Escape, native labels/styles,
variant selection and explicit dismissal's Compare Options return. No new copy,
focus movement elsewhere, state announcement, control or general focus hook.

## Preservation, readers and rollback

No comparison coordinator/admission, preview branch disposal, approval/consent,
Stop, provider transport/recipient, Undo/data, resource/accounting, schema or fixed
budget change. No source move, new module/dependency or global focus resolver edit.
Keep typing and nested-layer protection. Hidden legacy Workspace residency means
mount alone is not a foreground proof; declined hidden focus stays retired.

Existing direct ContactSheet autofocus/Escape and Workspace ordinary Proposed
handoff/separate-approval readers remain valid. No mandatory migration is
identified at design; inspect actual readers and report any necessity before
editing. No new cases/assertions/fixtures. Source rollback restores presentation
only; no durable data repair or execution reversal is implied.

## Deferred acceptance and report

`npm test -- src/ui/automation/agentRun/AgentCandidateContactSheet.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.test.tsx`
and one shared frozen combined `npm run gate` remain deferred until authorization.
Hold preview completion and move focus to Stop without invoking it; also move
focus between mount and the frame. Witness delayed lazy/ref binding, ordinary
Proposed handoff, disabled/removed origin, body/abandoned focus, same-node rebind,
Strict/unmount, Stop/discard/selection/new review before binding/frame, failed
comparison then retry, newer field/radio/control and hidden/inert/modal retirement.
Witness native speech, scroll at narrow/zoom sizes, keyboard selection and exact
separate approval. Typing/closure and fixed emitted fit remain unqualified.

No tests/quick checks/scanners/type/lint/docs/whitespace checks/build/browser/
server/smoke/installs/gates. Return actual delta, exact source mechanism, reader
necessities/deviations, independent reviews, all unrun acceptance and writer return.

## Corrected source outcome (2026-10-01)

> **DEVIATION (implementation, 2026-10-01):** The first returned draft omitted
> the Sheet's optional autofocus prop declaration/forwarding, leaving native
> autofocus enabled despite the Workspace opt-out. Its registration identity
> also omitted callback/registry ownership. Root source inspection requires both
> corrections before freezing: declare/default/forward the prop and include
> comparison, callback and registry in registration ownership. No scope expansion
> or executable witness. The corrected tree is the one independently reviewed.

The isolated sole writer returns exactly four assigned products, +185/−14 against
a45e2735. Workspace captures origin and creates exact intent before comparison
publication; committed binding and per-attachment tickets replace the unconditional
completion frame. Frames require exact current comparison/review/intent/attachment,
mounted/connected target and registry identity. Current handoff or deliberate
focus/typing/modal/hidden refusal consumes once; real missing-target reattachment
can settle a pending request without polling. All existing retirement routes clear
private intent while preserving execution/approval and shared resolver behavior.

The typed optional autofocus policy is forwarded end to end and defaults true for
direct callers. Only the callback-owned route opts out. Registration identity
includes every composed-binder owner; nullable cleanup reports its matching ticket.
Same-callback detach/rebind uses React's ordered ref lifecycle and fresh tickets.
Architecture, adversarial and matching UX actual-source reviews are CLEAR.
No mandatory reader migration, new cases/assertions/fixtures, copy/control, loader,
authority/provider/Undo/resource or fixed-limit change. Root owns local commit and
serial import after writer return. All native/lazy/Strict/speech/scroll, typing/
closure and emitted-fit acceptance remains deferred; this checkpoint is unqualified.

## Serial integration receipt (2026-10-01)

Isolated pre-edit a45e2735 imports as 166d81f7; corrected source 1bd689b0 imports
as 26e3a18c. Original/import comparison across the four product paths is empty.
Pre-edit PLAN and source PLAN/CHANGELOG conflicts retain all instructions,
deviations, outcomes and both changes' entries; no product conflict. Combined
product freeze is 26e3a18c against 575cfa15. Source reviews remain CLEAR and all
listed acceptance stays unrun. Main b2ddd3c1 stays fixed; no gate or publication.
