# UX160 — Context Inspection Preview Ownership

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux103-ask-decision-and-direction-context.md and ux154-instruction-append-and-acknowledgement.md.
Date: 2026-10-01. Engine baseline f1245964; primary main b2ddd3c1 stays fixed.
Owner says “also dont test until end”; this resumed round remains local.

## Evidence and goal

ProjectContextWorkspaceAdapter's Inspect section unconditionally renders
COPY.independentReference (:274). Save Direction creates an ownership claim for
a newly saved preview (creativeContinuityDb.ts:657); loadProjectContextV1 derives
ownsPreview with exclusivelyOwnedPreview (:275), and deletion rechecks that
ownership before deleting its bytes (:359). ContextRecordCard already selects
COPY.deleteOwnedDirectionMeaning for the owned direction (:25–26). Normal Save
for Later and written veto constructors have reference:null (Adapter:232–234).
Inspect can therefore contradict the card's deletion consequence, or describe
an example on a record that has none. No owner record/runtime witness is claimed.

Match the existing ownership explanation in Inspect, and omit reference guidance
when the inspected record has no reference. Preserve exact transactional deletion.

## Ownership and suggested design

One builder owns only
src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.tsx
in the attached intake checkout after UX159's writer explicitly returns. Root
commits the pre-edit indexed spec and records before any product edit. UX158's
engine writer owns only its separate checkout. Root owns outcomes/commits/serial
integration after writer return; no concurrent root write in an owned checkout.

Suggested design: show the existing Inspect paragraph only when payload.reference
is present and disposition is not missing-reference.
Select COPY.deleteOwnedDirectionMeaning only for payload.kind === 'direction'
and ownsPreview === true; otherwise retain COPY.independentReference. Use the
storage fact, never preview URL presence. No new string/export/prop/handler,
state/effect/focus, dialog or control. Keep the card's descriptions and accessible
association unchanged. Keep the reference deletion button's existing admission.

Ownership can change after inspection; the displayed snapshot is guidance and
the existing exact deletion transaction is authoritative. This slice does not
promise continuous freshness or existence of a missing reference. Preserve
all storage/revalidation, inclusion/consumption, project boundaries, data/Undo,
consent/Stop/provider/resource accounting and fixed limits. No authority,
schema/backfill, dependencies/loaders or pixel operations.

Falsify assumptions through source reads; record dated deviations here before
relying on them. Independent architecture, adversarial and matching UX designs
must be GO. Report mandatory existing reader needs before migrating one; no
new cases/assertions/fixtures during testing deferral. Rollback restores only
the paragraph selection; persisted data and deletion semantics stay unchanged.

> **DEVIATION (design, 2026-10-01):** Reference presence does not prove the
> example remains. An independent written veto has StoredContext.exampleId=null;
> Delete Reference can remove its example while retaining that written row.
> loadProjectContextV1 then returns missing-reference (creativeContinuityDb.ts:245),
> with its reference payload intact; the existing database reader (:73–79)
> covers this path. Also omit the paragraph for missing-reference. The existing
> disposition line already reports Reference Unavailable; no replacement copy or
> deletion-control change is needed.

Architecture, adversarial and matching UX design reviews are GO for the refined
reference/missing-reference/owned-direction predicates. No mandatory existing
reader migration is identified.

## Deferred acceptance and report

At authorized end: `npm test -- src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx src/ui/automation/agentRun/creative/partner/context/AskContextPanel.test.tsx`,
`npm run verify:quick`, and one shared frozen combined `npm run gate` plus boot
acceptance. Witness owned direction→Inspect→Delete, shared/independently claimed
preview→Inspect→Delete, no-reference note/written veto→Inspect, missing-reference
and changed-ownership snapshots, unchanged reference control admission, native
reading order/speech/wrapping/focus and existing exact transaction outcomes.

No tests/checks/scanners/type/lint/docs/whitespace checks/build/browser/server/
smoke/installs/gates now. Runtime/native/typing/closure/emitted fit remains
unqualified. Report delta, readers/deviations, independent reviews and remaining
boundaries; local commits only, keep main fixed.

## Source outcome (2026-10-01)

Sole builder returns Adapter.tsx, +5/−1 against pre-edit 8f64f75d. Only the
Inspect paragraph gains the reviewed reference/missing-reference guard and exact
owned-direction copy selection. Architecture, adversarial and matching UX actual
source reviews are CLEAR. The recorded missing-reference deviation is retained;
no further deviation or mandatory reader migration. Reference control admission,
UX154 form lifecycle, storage/focus and all existing copy exports remain unchanged.
No new test material. Snapshot freshness and all runtime/native/typing/closure/
emitted-fit/combined acceptance remain deferred. Root commits before serial import.

Engine refinement 23c8d1fc imports as d37c92cbf; final design GO d0d1b93e imports
as isolated pre-edit 8f64f75dd. Isolated source 1eb4986a imports as 9614f55cb
without conflict. Original/import product comparison is empty. The combined
product tree freezes here against f1245964, with only root records afterward.
Qualification and publication remain deferred; no executable evidence is claimed.
