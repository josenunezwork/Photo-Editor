# UX203 — Snapshot Open Feedback

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md; UX200–202 and
CanvasActionsContext, useDocumentIO, ProjectDetail, ProjectPanel, their existing
readers and ADR 0068. Date: 2026-10-02. Exact clean engine baseline
625b66c757a7317584c736242d15def09d081e52. Root owns engine and records; isolated
intake b31032df is root-owned. Qualified main b2ddd3c1 remains unchanged.
All executable acceptance and new test material is owner-deferred. Initial
readiness is GO for indexing only; this record approves no source.

## Source evidence and goal

ProjectDetail:748/794 and ProjectPanel:317 await openLibrarySnapshotInTab and toast
the failure reason. Native snapshot hydration enters runAsNewDocumentTab at
useDocumentIO:3024. A missing layer resource throws a detailed error during that
operation; the native runner unwinds and toasts it, returning false. Hydration
then returns a generic could-not-open-tab reason, which the caller toasts again.
Source inspection proves the two reporting calls; fresh notification/speech
timing is unobserved. Silent refusal paths mean false alone cannot justify
suppressing caller feedback.

Goal: retain the existing native detailed notification and suppress the duplicate
caller notification only when that exact invocation explicitly reports failure.
Legacy and silent failure results keep their existing caller feedback.

> **DEVIATION (implementation, 2026-10-02):** The initial plain
> failureReported !== true guard assumes an omitted property cannot read as true.
> CanvasActionsContext's outcome boundary already treats Object.prototype pollution
> as possible; ordinary early hydration failures lack this property and can inherit
> true. Suppression therefore requires Object.hasOwn(result, 'failureReported')
> and result.failureReported === true. Each caller keeps its toast when either
> condition fails. This adds three own-property checks, preserving exact early
> result shapes without an import/helper or new result allocation. Root records
> before source and renews all indexed approvals; initial GOs are superseded.

## Ownership and suggested contract

1. One sole writer owns exactly src/ui/canvas/CanvasActionsContext.tsx,
   src/ui/canvas/hooks/useDocumentIO.ts, src/ui/projects/ProjectDetail.tsx and
   src/ui/panels/ProjectPanel.tsx. Root owns PLAN/spec/index, source freeze,
   coherent commit and serial integration. Other discovery lanes have no source
   ownership; no overlapping writer or unrelated reversal.
2. Add optional failureReported?: true only to the failure arm of
   OpenLibrarySnapshotResult. Omitted means caller remains responsible for its
   existing failure feedback. Keep success and all early refusal shapes exact.
3. In the existing IO/Lifecycle Contracts section of useDocumentIO, add the
   module-private interface DocumentTabFailureFeedback { reported: boolean }.
   Both DocumentIOPorts.runAsNewDocumentTab and the native callback's existing
   option annotations gain failureFeedback?: DocumentTabFailureFeedback. Their
   Boolean return and every other option remain unchanged.
4. Hydration creates one fresh { reported: false } immediately before the tab
   opening call, passing { ...tabOptions, failureFeedback }. The native runner
   marks options.failureFeedback.reported = true, when present, only after its
   existing failure showToast returns at seven sites: busy before/after lock,
   active edit/deferred work before/after lock, capacity, transition catch and
   execution-gate catch. Keep exact toast text/tone, order, guards and unwind.
5. A false post-tab hydration result adds failureReported: true only when that
   invocation's carrier is marked. Do not mark the four silent native paths:
   invalid preservation options, missing previous tab, preserved failed
   publication or preservation-decision exception. Five pre-tab refusals stay
   exact: no compositor, storage module load, header load/corruption, missing
   header and texture limit. Escaping errors retain existing caller catches.
6. Guard only the existing failure toast at ProjectDetail.handleOpenDocument,
   ProjectDetail.handleOpenVersionCopy and ProjectPanel.handleOpenDocument with
   !Object.hasOwn(result, 'failureReported') || result.failureReported !== true,
   using each branch's existing result binding. Preserve their return and all success linkage,
   touchProjectOpened, Hub exit, version-copy and finally behavior. No new copy.
7. Persistent AgentRunHistoryPanel inline failure remains unchanged, as does
   transient snapshot propagation through throw new Error(result.reason) and
   cleanup. This fact reports notification only; it grants no publication,
   resource, execution or History authority. Native pixels, serial upload,
   disposal, transition tokens/Web Locks, recovery, consent/provider/Stop and
   fixed limits remain exact. No parser/store/CanvasView closure changes.
8. No new module/import/hook/ref/state/effect/listener/storage or pixel copy.
   ADR 0068 residency stays in the existing IO satellite and caller surfaces.
   Runtime cost one short-lived Boolean carrier and options object per admitted
   hydration, seven conditional assignments and three caller own-property/value
   guards. Emitted
   cost unmeasured. Rollback plumbing only; no data migration or command ID.
9. Final indexed independent architecture, adversarial/readers and matching UX
   GOs precede source. Frozen actual reviews precede local commit/integration.
   Existing reader inventory identifies no mandatory migration: Boolean runner,
   rollback/detailed toast, capacity, successful linkage/version, Library lazy
   entry, transient refusal and persistent History reason contracts remain.
   Falsified premises need dated DEVIATION and renewed approval before reliance.
10. No tests/readers/cases/assertions/fixtures/scripts/config/packages/generated
    files change. No executable tests/checks/scanners/type/lint/docs/whitespace/
    build/browser/server/install/gates. All Git mutations bypass hooks. Qualified
    main stays fixed until owner-authorized combined frozen qualification.

## Deferred acceptance and report

Unwritten/unrun: every reported/silent native refusal, corrupt/missing resource,
rejected Web Lock, unwind failure, legacy/default result, successful head/version
linkage, transient cleanup, persistent History feedback, notification/speech
timing, typing and emitted fit. End qualification includes typecheck/build/vitest,
both Playwright suites, automation:check, automation:artifacts:check, docs:check
and AGENTS requirements on the combined frozen tree. Report indexed/actual
receipts, exact diff/cost/readers/migrations, local commit and all unrun witnesses.
Source clearance does not qualify runtime, landing or publication.

## Renewed pre-source receipts (2026-10-02)

Final independent architecture, adversarial/readers and matching UX all return
renewed GO for exact 89bc114e62dba8e0b6b6f6292e6333d34eb2e225. The own-property
DEVIATION resolves the initial blocker; no further correction or mandatory
migration. Source remains identical to 625b66c7. Root records before handing
the attached isolated intake to the sole warm GPT-6.1 Sol production writer,
branched from this exact approval record. Root retains engine/records and serial
integration. The writer owns only the four named products, makes no commits or
records edits and explicitly returns the checkout before actual review.

Use ordinary literal construction for the reported/unreported failed results
with one shared existing reason binding; only one result object is evaluated.
This preserves an own true fact without assigning through an inherited setter
or adding temporary result-fragment allocations. Success and early refusals
remain exact. All acceptance/new material stays deferred. Independent actual
three-role review follows the frozen returned delta before local commit/import.

## Actual source and serial import (2026-10-02)

The sole writer explicitly returns isolated intake at dbaa73ae plus exactly four
products +30/−8. Root reads the full ordinary delta. All actual independent
architecture, adversarial/readers and matching UX return CLEAR: seven marks
follow existing native toasts, four silent exits/five early refusals stay exact,
shared private option carrier and literal own true result match, and only the
three caller notifications gain own-property/value guards. No further correction
or mandatory migration. Native Boolean/success/linkage/unwind/resources/transient
reason/persistent History remain unchanged. No new hook/state/import/copy/authority.

Root commits isolated source-only 6254d8826eddf63c39d3c09e301826ae55468694 and serially
imports e1ae9a2fe8c80ec3e7f7498c9d94e26e3b5c98dc into engine. Exact four-product
ordinary comparison is empty. Both checkouts return to root ownership. Runtime
cost remains one carrier/options object, seven marks and three own/value guards;
one result literal is evaluated. Emitted cost remains unmeasured. All native,
notification/speech, typing and combined qualification remains unwritten/unrun.
Combined source review follows the separate palette slice; main stays fixed.

## Combined source closeout (2026-10-02)

The coherent palette source/records commit and immutable combined source freeze
is 514fd7a95ffd5f0858e80016f8fb68b654e017a8. Independent combined architecture
returns SOURCE CLEAR: exactly five products +34/−9 versus prior freeze 73af0994,
nineteen total +261/−50 versus 9de9f76d, and fifteen broader +235/−45 versus
9250a7e1. Earlier fourteen products compare unchanged; ProjectDetail retains its
reviewed UX200 work plus the intended snapshot feedback guards. The imported
four products compare exactly with isolated 6254d882. No correction/migration.

Independent records review requires and clears two Unreleased behavior summaries
and explicit local-work/deferred-publication phrasing. Final appended closeout
review follows this receipt. Root freezes all source through a records-only
closing commit; both checkouts remain root-owned. Qualified main b2ddd3c1 is
clean and unchanged. The loop stays ACTIVE with no runtime/native/type/emitted/
shared-gate qualification. Layers anchor design remains a source NO-GO follow-up;
AVIF pending-support preservation is ready-for-indexing discovery only.

Final independent appended records review returns CLEAR at frozen source
514fd7a9, confirming scope/import/ownership/deferred limits and follow-ups. Root
closes records locally with identical source; the authorized loop remains ACTIVE.
