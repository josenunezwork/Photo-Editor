# UX168 — Confirmed Context Draft Consumption

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux154-instruction-append-and-acknowledgement.md, ux152-context-pending-feedback.md,
ux160-context-inspection-preview-ownership.md and ux162-resolved-context-choice-status.md.
Date: 2026-10-01. Heartbeat baseline c6e56e26; primary main b2ddd3c1 stays fixed.
Owner says “also dont test until end”; all executable acceptance and new test
material are deferred. Publication stays local.

## Evidence and bounded goal

Ask's real host mounts ProjectContextWorkspaceMount (CreativePartnerWorkspaceHost.tsx:473).
Mount retains per-project drafts above its keyed child (Adapter.tsx:89–111), and
the project selector stays available while a save is pending. Adapter initializes
note/choice/scope once (:141–143), passively mirrors them upward (:232), then
clears only in the child continuation of controller.save (:247–255).

Controller write (:294–305) awaits canonical persistence, then discards its result
after disposal/epoch retirement before presenting/refreshing it. Hook cleanup
(:36) retires the child/controller without cancelling an admitted storage write.
Canonical save snapshots payload, checks exact project/record revisions, provenance,
revocation and quota in one transaction. indexedDb.transact (:93–105) awaits
tx.oncomplete; saved/unchanged therefore confirms completed canonical storage.

A→Save note/written project veto→switch B while pending→return A can show the saved
record beside its submitted unsaved form. A second explicit Save allocates a fresh
ID (:348), so another record can consume quota. Unresolved choices have a fixed
three-record allowance; written vetoes share 24-record/metadata limits. This is
source-reachable; no runtime reproduction, existing duplicate or owner loss is claimed.

Consume only the exact confirmed submitted draft in its surviving owner while
preserving newer text/scope/actions and all existing inclusion/execution boundaries.

## Ownership and constraints

One sole engine builder owns exactly:
1. src/ui/automation/agentRun/creative/partner/context/projectContextController.ts
2. src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.tsx

UX167 has a distinct isolated writer. Root owns specs/index/PLAN/changelog,
commits and serial imports after explicit return. No shared checkout writers;
preserve all existing UX154/160/162 and UX165/166 work. Hooks remain bypassed for
the owner's testing deferral. No source moves or new modules.

1. Distinguish an early canonical receipt from ordinary foreground boolean
   settlement. A narrow additive saveSubmittedDraft invocation accepts only
   unresolved-choice or written project veto. It shares one existing save/write,
   never issues another storage operation, and preserves existing save(payload,id?)
   Promise<boolean> semantics/callers.
2. Receipt confirms only canonical saved/unchanged after transaction completion,
   before disposal/epoch checks and post-write refresh. Include captured project,
   generated record ID, assignment ID and returned project/record revisions.
   Non-admission, refusal and exception settle unconfirmed; no receipt promise
   hangs or rejects unhandled. No foreign callback runs inside storage transactions.
3. Mount is sole owner of note/choice/scope for its mounted variant, with a small
   private reducer replacing the existing draft-map setter and optional private
   same-file connection through SelectedProjectContextWorkspace. Opening/editing/
   scope/Cancel/successful Use for This Edit/Save claims update that owner directly.
   Retention mirrors only rename/instruction/inspection fields, never old note/
   choice/scope over the owner. Public ProjectContextLocalDraft shape stays intact.
4. Capture exact project/field/payload object/generation/scope/latest request before
   controller invocation. Allocate identities in handlers, outside pure reducers.
   Every explicit draft/scope gesture retires that field's generation, including
   text ABA, scope ABA, Cancel/reopen and newer Save. Separate projects/fields retain
   their independent pending canonical ownership; another project's request cannot
   retire this one merely because it is newer globally.
5. Consume only confirmed completion data matching current project, field,
   generation, exact payload, scope and latest request at reducer application.
   Selector/controller retirement preserves consumption of an unchanged retained
   draft; it suppresses old foreground feedback. Already-remounted A reads the
   controlled fields so accepted consumption clears that actual displayed form.
   Newer drafts and unconfirmed/refused submissions stay available unchanged.
6. Preserve standalone Adapter behavior without the private connection. Its local
   reducer receives completion data and checks latest incoming controller scope,
   exact generation/payload/scope/request at application time, plus committed
   lifetime/currentness. Do not use a useState completion updater reading mutable
   refs only: React 18 can cache eagerState and apply it after retirement (UX154).
   Keep UX154's instruction reducer/lifetime and other retained fields separate.
7. Canonical receipt consumes inert draft presentation only. It never installs
   context, selects/includes a record, revives a retired controller, dispatches a
   retry, repeats a save or grants authority. Preserve activation/admission/busy/
   refresh/Fresh/Include fences and current feedback. No selector disabling,
   broader busy latch, new focus movement or success live region.
8. No canonical parser/revision/IDs/quota/revocation/provenance/storage/schema/
   backfill/deduplication/inclusion/provider/consent/Stop/pixels/Undo/resource/limit
   changes. No new import edge/loader or general draft/lease framework. A new
   inferred controller property needs caller inspection; report mandatory reader
   migration before widening ownership.
9. No tests/quick checks/scanners/diff --check/type/lint/docs/build/browser/server/
   smoke/install/gate. No new cases/assertions/fixtures. Record falsified assumptions
   as dated DEVIATION blocks in this spec before corrective source work.

## Suggested design — falsify before editing

Expose an invocation with acknowledgement Promise<confirmed receipt|null> and
ordinary boolean settlement. Resolve canonical evidence at the existing save's
action-result boundary; ensure early refusals and caught failures resolve null.
Reuse underlying save implementation instead of duplicating admission or writes.
Returned revisions are factual proof only; no wider cross-tab guarantee.

Control just note/choice/scope through the parent reducer/private connection.
Keep bounded per-field generation/latest-request metadata within the existing
retained project map. Dispatch claim/complete/reset data; no reducer effects or
identity allocation. Prevent passive child mirroring from resurrecting submitted
fields. Standalone local reduction uses incoming render/controller and committed
scope, preserving the same exact-match consumption with stricter foreground lifetime.

A parent-only clear cannot update A remounted before completion because current
local initialization is one-shot. Delaying confirmation until ordinary final
settlement misses the post-write refresh window. The controlled-field plus early
receipt design addresses both. Exact spelling is implementer-owned within these
contracts; report the smallest source delta the graph permits.

Architecture, adversarial/readers and matching UX design are GO. Final indexed
confirmations precede assignment; actual-source review follows writer return.
Source rollback leaves canonical saved rows readable, with no data rewrite. No
deduplication of earlier records, quota recovery, intentional duplicate prevention
or continuous cross-tab freshness is built.

## Readers, cost and deferred acceptance

Existing real-controller/persistence readers identify no mandatory migration:
ProjectContextWorkspaceAdapter.test.tsx unsaved project-switch, ordinary note/veto
Save, and projectContextController.test.ts boolean calls remain binding. Confirm
additive inferred shape against all actual callers. Preserve UX154 instruction,
UX160 preview ownership and UX162 resolution readers; no new material now.

Cost: one early receipt promise per submitted Save, a private same-file connection,
parent reducer replacing map state, bounded generation/request metadata per
retained field/project and standalone local application guards. No new storage
operation/module/ledger. Typing, closure and emitted fit remain unmeasured.

At owner-authorized end: npm test -- src/ui/automation/agentRun/creative/partner/context/projectContextController.test.ts
src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx
and appropriate existing Context suites; verify:quick; one frozen combined npm run
gate and repository boot acceptance. Hold canonical storage and post-write refresh
separately; A→B→A before/after receipt, newer text/scope/Cancel/reopen/Save ABA,
independent B Save, refusal/abort/quota/missing project/unmount/Strict/assignment
replacement, exactly one canonical write, ordinary standalone Save/instruction/
inclusion/consumption, selector availability and native focus/speech. All unrun.

Report actual delta, exact receipt timing and non-admission resolution, parent/local
ownership and mirroring, reader need/cost, reviews/deviations and remaining limits.
Keep main fixed until authorized combined qualification.

## DEVIATION — First source pass misses draft ownership (2026-10-01)

After explicit builder return, root and independent architecture/UX source reviews
found that the +104/−10 first pass does not implement constraints 3–6. The early
controller receipt is promising, but Mount still retains whole drafts through
useState, Adapter still initializes note/choice/scope once and passively mirrors
them, and the added callback clears only the retained parent entry. A remounted A
can keep displaying the submitted form and later mirror it back over that clear.
Submit-time closure comparisons and payload-only useState clears do not establish
current field generation, latest request, scope ABA, incoming controller or
committed lifetime at completion application. This implementation is not cleared
or committed as a product slice.

Correction keeps the approved two-product ownership and early canonical receipt.
Replace the incomplete callback with the indexed controlled parent fields and pure
completion-data reducer; allocate per-project/field gesture generations and exact
Save requests in handlers; mirror only rename/instruction/inspection; and use the
guarded standalone completion reducer. Preserve the public local draft shape and
ordinary save semantics. The private connection must not become a public consumed
callback. Reassign only after this correction record is committed, and review the
whole corrected source independently after explicit writer return. No acceptance
has run and no new reader/test material is authorized.

## Corrected implementation receipt — 2026-10-01

Indexed pre-edit 433570d7; first-pass correction record 115743c9. The first builder
returned the incomplete source without claiming correction completion. A sole
GPT-6.1 Sol implementation worker then completed the approved ownership rewrite
and explicitly returned before root records or integration. Its whole product
delta against pre-edit is +265/−31: Adapter +186/−23; controller +79/−8.

saveRecord shares ordinary/submitted preparation and one canonical write. The
receipt confirms saved/unchanged before epoch/disposal/refresh; UUID, admission,
refusal and exception paths resolve null, with observed settlement fallback.
An earlier confirmed receipt remains confirmed through a later refresh failure.
Ordinary save keeps its foreground boolean contract. Root approved additive
getAssignmentId beside getProjectId for pre-invocation assignment capture; actual
factory/hook/Return Adapter callers need no mandatory structural migration found.
This implements the existing captured-assignment requirement without authority.

Private reducer/connection controls parent note/choice/scope across A→B→A, with
independent per-project/field generations and latest requests. Handlers allocate
identities before claims/storage; every specified gesture retires its field.
Completion data matches exact payload, scope, generation, request and receipt
project/assignment at application. Mounted mirroring carries only rename,
instruction and inspection. The displayed remounted form reads parent fields.
Standalone completion uses a pure reducer with incoming controller/project/
assignment plus committed lifetime/current request; UX154 instruction stays separate.
The incomplete public consumed callback was removed; public local draft/Adapter
props stay intact. Include/Fresh/selector/feedback/consent/execution fences remain.

Independent architecture, adversarial/readers and matching UX reviews all returned
CLEAR on the complete corrected source. Root read the whole two-product diff.
No additional source correction or mandatory reader migration identified. Receipt
type import stays on the existing sibling edge; no new storage/schema/module/loader/
retry/resource ledger, backfill or fixed-limit change. CHANGELOG records the visible
confirmed-save correction. Only source/document and ordinary Git metadata reads ran.

All named held storage/refresh/remount/ABA/independent-project/Strict/controller/
quota/refusal/native/typing/closure/emitted-fit/end-gate acceptance remains unrun;
no new reader/test material. This is source clearance, without qualification or
intentional duplicate prevention. Root integrates the separate cleared Series and
Jobs slices serially, then freezes their combined source for independent review.

## Combined source checkpoint — 2026-10-01

Corrected Context source commit and combined freeze:
17605c4e2d08b2d6a34c996c8142326ce858b681. Separate Series and Jobs source imports
precede that commit, preserving this full reviewed +265/−31 Context delta. One
independent combined architecture/source review returns CLEAR for four products,
+281/−33 against heartbeat c6e56e26, plus six record files only. Import comparisons
are empty; no readers/scripts/config/packages changed. Root records the first-pass
correction, additive getter and all deferred acceptance; no qualification or
main/publication action occurs. The loop remains active under owner deferral.
