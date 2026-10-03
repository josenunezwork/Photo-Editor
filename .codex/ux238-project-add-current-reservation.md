# UX238 — Project Add Current Reservation

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX219 and the
current ProjectPanel, ProjectSnapshotFallbackDialog/ConfirmDialog, addCurrentDocument,
Canvas capture and Library append contracts. Date 2026-10-02. Clean records baseline
21ae9796d6df673f7ef3f3d322e9136392afb98d; products a839a3fd3. Root owns records,
manuals and Git. A sole isolated writer may own ProjectPanel.tsx after final indexed
GOs; no initial source grant. Main b2ddd3c1 stays fixed. All execution and new test
material remain owner-deferred.

## Evidence and goal

ProjectPanel.handleAddCurrent awaits capacity before reserving working. A second
same-component gesture can start another assessment and capture. Existing document
handlers also read render-captured working, leaving both orderings open before the
disabled controls render. An Add-only ref cannot serialize an older Save Version,
Open or Export action followed by stale Add. Source establishes these admission
gaps; no native reproduction has run. Goal: reserve document work synchronously,
retain one exact Add request through its existing flattened consent, and retire
stale presentation without cancelling admitted persistence.

## Ownership and suggested contract

1. Sole isolated writer owns only src/ui/panels/ProjectPanel.tsx in attached
   agent-intake-clarity on an explicit approved engine receipt branch. Root alone
   owns engine records/manuals/Git and serial import; no overlapping writers.
2. Add a private working ref and stable setter wrapper on the existing React edge.
   Every current working writer uses that wrapper, synchronously updating the ref
   before the existing React setter. Add Current, Save Version, Open, Export and
   flattened Save Version confirmation refuse occupied document work from the ref.
   Remove gesture/confirmation also refuse while document work is occupied.
   Remove-first void persistence and project metadata CRUD remain unchanged and
   outside this serialization; there is no cross-tab or universal operation lock.
3. One private owner ref and lifetime ref retain a bounded Add record: captured
   project/document objects, captured document revision, assessing/confirming/
   capturing phase and sticky presentation retirement. Reserve owner and existing
   working before the capacity await. Before processing assessment or admitting
   capture, require mounted lifetime, exact current owner, unretired presentation,
   fresh document object/revision and fresh project object for the captured ID.
4. Pass captured document, project ID and actions to unchanged addCurrentDocument.
   Never reacquire a replacement document after assessment. The Add arm of existing
   flattenedTarget carries its owner; preserve the Save Version arm and its exact
   capture/metadata fences. Confirming retains busy and its owner through assessment
   finally. Confirm validates exact bindings, marks capturing synchronously, clears
   its modal and launches the existing flattened helper. Preserve the callback's
   synchronous launch rather than await persistence in the confirmation surface.
   Owned capture accepts its matching existing busy reservation; only fresh work
   uses the occupied-work refusal.
5. Cancel releases only its exact confirming Add owner. ConfirmDialog closes after
   onConfirm resolves; that close must not release capturing ownership or clear a
   replacement target. Exact release clears owner before shared busy and clears a
   modal target only when owned. Block/refusal/rejection/capture settlement release
   through finally; older continuations cannot release newer document work.
6. Two stable current/release callbacks support exhaustive effect dependencies.
   An empty-dependency layout lifetime effect sets mounted, then retires/nulls its
   owner on cleanup without component-state writes. Declare it before a separate
   layout observation effect, with complete document object/revision, projects and
   stable helper dependencies and no cleanup. Strict setup never revalidates a
   retired owner. Existing hydration effect remains unchanged.
7. Assessing/confirming document or project invalidation retires and releases its
   owner and modal. Capturing ignores project collection/object replacement: its
   append legitimately replaces metadata. Capturing document invalidation retires
   presentation permanently while retaining reservation/busy until settlement.
   Retired continuations produce no result modal or toast. A mounted retired capture
   may perform only its exact-owner housekeeping release at settlement. Unmounted
   continuations perform no component-state writes. Admitted persistence continues
   under existing helper/Canvas guards; never delete its snapshot as UI cleanup.
   Hub navigation already unmounts this dock.
8. Cost: three private refs, one bounded owner allocation/modal reference, stable
   busy/current/release callbacks and two layout effects using the existing React
   import edge. No new React state, module edge, timer/subscription, capture buffer,
   storage operation or persistence await. Report actual manual outer-read inventories
   for helpers, entry, observation, lifetime and shared confirmation; formal/emitted
   measurements remain unknown. No budget reprice or algorithm/resource change.
9. Preserve copy, native controls and Cancel-first focus. No extra focus guarantee
   while the opener is disabled. Existing store append preserves metadata but hides
   its missing-project result behind a void action; no project-incarnation CAS,
   confirmed-publication or cross-mount lock is promised. Existing capacity, fidelity,
   snapshot/ref linkage, Undo, provider, Cloud and consent authority remain exact.
10. No mandatory existing-reader/manual migration identified initially. Final
    reviewers inventory ProjectPanel busy/flattened/success, VersionIdentity,
    helper identity, linkage and UI-contract readers. No new cases/assertions/
    fixtures or test files. Rollback this UI product only; no schema/backfill.
11. Final indexed architecture, adversarial/readers and matching UX GOs precede
    source grant. Explicit returned ownership and frozen actual three-role SOURCE
    CLEAR precede commit/import, followed by combined architecture/final records.
    A false premise gets a dated DEVIATION and renewed GOs before reliance. Every
    Git mutation disables hooks; qualified primary main remains untouched.

## Deferred acceptance and report

Unwritten/unrun: double activation in either action ordering; exact assessment,
confirmation, Cancel/Confirm and capture phases; document/project invalidation;
Strict/unmount/Hub retirement; rejected/missing persistence; metadata concurrency;
focus/speech/fit; typing/formal/emitted and existing readers. At owner-authorized end,
run one shared frozen npm run gate per AGENTS, including typecheck/build/vitest/both
Playwright suites/automation:check/automation:artifacts:check/docs:check and native
acceptance. Existing UX226 two readers, UX236 three success expectations, UX229 three
failure expectations and UX213 mocked-blur repair remain unmade. No test/check/
scanner/type/lint/docs/whitespace/build/browser/server/install/gate/new material now.
Report exact source/captures/cost/readers/ownership/receipts/deviations/local commit/
import and unrun limits. Source review does not qualify runtime, main or publication.
Broader loop ACTIVE.

> **DEVIATION (implementation, 2026-10-02): The initial clause 7 prohibits all
> retired-continuation state writes, contradicting its own mounted-capture busy
> release at settlement. Architecture review traces ProjectPanel's existing
> finally release and requires a distinction: retired result presentation stays
> quiet, while a mounted exact owner may release its housekeeping state. Unmounted
> continuations still perform no component-state writes. Owned capture also accepts
> its matching busy reservation. No source grant or implementation relied on the
> contradicted clause; renewed indexed GOs precede source.**

## Final amended indexed receipts (2026-10-02)

Architecture /root/history_admission_design, adversarial/readers
/root/native_controls_review and matching UX /root/handoff_actual_ux return final
indexed GO at 0f8e1d9c7144b0695bcc25b92b73a05651066442. The housekeeping deviation
is resolved before reliance; no further correction or mandatory reader/manual
migration. Root records before an explicit sole isolated source grant. Initial
no-grant wording is historical after that grant; actual source clearance still
requires returned ownership and all three frozen reviews. Source inventory and
native/type/formal/emitted/end qualification remain deferred, main fixed, loop ACTIVE.

## Actual source approval and returned ownership (2026-10-02)

Root grants the sole isolated /root/sample_save_implementation writer after final
indexed receipts are recorded at 6f772d479881d4de08fa0924c6e6bb415ac9ce7a. The
reused attached intake branch is codex/ux238-project-add-current. The writer returns
the entire checkout and exactly ProjectPanel.tsx +119/−30 to root. Architecture
/root/history_admission_design, adversarial/readers /root/native_controls_review
and matching UX /root/handoff_actual_ux review that frozen actual source against
6f772d47 and independently return SOURCE CLEAR. No further correction, deviation
or mandatory existing-reader/manual migration. Initial no-grant status is closed;
root owns commit and serial import. The approved mounted-retirement deviation is
implemented, not a remaining HOLD.

The owner retains non-null captured actions as required by clause 4. All ten working
writes use the synchronous wrapper and seven admission guards read the current ref;
owned capture additionally accepts its exact existing reservation. Assessing and
confirming invalidation releases only its owner. Capturing document invalidation
keeps busy until settlement and suppresses stale feedback; its own append may replace
project metadata. Confirm marks capturing before launch, and shared close cannot
release that capture or clear a replacement target. Unmount retires/nulls Add
ownership without component writes; mounted retired settlement may release exact
housekeeping. Remove-first, metadata, void missing-project publication and cross-
mount concurrency retain their documented limits.

Actual manual outer-binding inventories, including module bindings and excluding
types/locals/parameters: busy wrapper 2; current predicate 4; release 4; lifetime 2;
observation body 3; capture helper 5; Add entry 11; shared confirmation 14 including
its preserved nested version body; shared close 3. The three refs, three stable
callbacks, two layout effects, bounded owner/modal reference and current-project
lookup match the index. No new state, module edge, timer, subscription, capture
buffer, storage operation or persistence await. All role commands are ordinary
source/diff/status reads; reviewer files changed none. Native focus/speech/fit,
Strict/lifetime timing, persistence outcomes, typing, formal/emitted cost and the
shared end gate remain unrun. Prior UX226/UX236/UX229/UX213 reader work stays unmade.
Combined architecture and final records follow coherent source commit/import;
source clearance does not qualify runtime, main or publication. Loop ACTIVE.

## Local source import and combined freeze (2026-10-02)

Root records both actual approvals in engine ee9e72a9, then commits isolated
ProjectPanel 1fd727a854916e5ef1e7c73e630503025eddbe56 and serially imports
f503b19c651ff233ef7f8d42b03f305a6cc82523. The exact isolated/import ProjectPanel
comparison is empty. Combined immutable f503b19c6 against 6f772d47 has three
products +158/−62 and the Export manual +6/−4. Source-only metadata aggregates
are 46 files +1138/−319 against 9de9f76d and broader 42 +1112/−314 against
9250a7e1; no executable measurement or qualification is implied. Root owns both
returned checkouts; fresh primary main remains clean b2ddd3c1. Combined architecture
and final independent records are still required. All native/type/formal/emitted/
executable/new-material/end/landing/publication evidence remains deferred. Loop ACTIVE.

## Combined source review (2026-10-02)

Independent /root/combined_source_architecture returns SOURCE CLEAR for immutable
f503b19c651ff233ef7f8d42b03f305a6cc82523 against 6f772d47: three products
+158/−62 and exactly one Export manual paragraph +6/−4. Exact isolated Project
comparison remains empty. No additional correction, deviation or mandatory reader
migration. Exact Add ownership, shared busy, sticky retirement and mounted release
compose with unchanged helper/Canvas capture and persistence guards; no global or
cross-mount lock is inferred. Costs and source aggregates match recorded metadata,
with formal/emitted/native unknown. The reviewer changes no files and runs only
ordinary source/Git reads. Final independent records remains required; prior readers
and all owner-deferred end qualification stay outstanding. Main fixed, loop ACTIVE.

## Final records checkpoint (2026-10-02)

Independent /root/checkpoint_records_review returns RECORDS CLEAR for the frozen
three-record +80/−1 delta over 6d95e1dd. No correction or additional migration.
Source/manual remains immutable f503b19c6; role/import/aggregate/cost/index/Unreleased
and historical status align. Root records this receipt for local records commit.
All prior readers and native/type/formal/emitted/executable/new-material/end/landing/
publication qualification stay deferred. Primary main fixed; broader loop ACTIVE.
