# UX208 — Report Copy Presentation

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and UX190.
Date: 2026-10-02. Engine codex/agent-engine-ux is clean at
21d6515d884c2ea46d8e6f72f14782d5108aba6e, source freeze 9f1a54d07.
Qualified main b2ddd3c1 remains fixed. Owner defers all executable acceptance
and new test material until the end; this round stays local.

## Evidence and goal

AutomationJobsDialog JobRow.copyReport (:1162–1177) captures reportSummary and
awaits native clipboard with row-local pending/feedback while Dialog retains the
shared clipboard lock. History filtering removes a terminal row; clearing the
filter remounts the same job. The lock survives but its spinner/aria-busy and
later factual result do not. UX190 already owns Model Copy presentation in
Dialog (:2096–2100, :2144–2185), with both row compositions (:3265, :3512) and
exact-result retirement (:1014–1019). Native held clipboard timing remains
unrun. Goal: Report and Model summary copies share that presentation owner,
retaining existing bytes, admissions, controls and ordinary diagnostics.

## Ownership and suggested contract

One GPT-6.1 Sol writer solely owns
src/ui/automation/jobs/AutomationJobsDialog.tsx in the attached isolated intake,
branched from root's explicit indexed approval receipt. Root owns engine source
for distinct UX209/210 and all records. Writer is not alone, preserves existing
Jobs work, changes no docs/Git/tests and explicitly returns before root review
or commit. Indexed architecture/adversarial-readers/matching UX GOs precede
source; frozen actual three-role review precedes local commit and serial import.

1. Generalize existing private Model presentation types/state/callbacks, without
   adding hooks. Kind is 'copy-report' | 'copy-model-activity'; pending is a
   readonly { jobId, kind } record or null. Retain exact readonly { text } result
   objects in the existing job-keyed ReadonlyMap. A result for A survives B's
   copy; absent job entries remain inert until Dialog closes, as UX190 specifies.
2. Four private row props: copyPending kind/null, copyResult object/null,
   onCopyJobSummary(jobId, kind, text):Promise<void>, and
   onRetireCopyResult(jobId, expectedObjectOrNull):void. Wire both compositions.
   Remove now-unused private onClipboardBusyChange prop/destructure/bindings.
3. Report retains report existence/shared-lock refusal, captures job ID and
   reportSummary ?? '', clears local feedback, then delegates to parent. Empty
   Report summary is admitted. Model retains its nonempty safe handoff/shared-
   lock refusal and captures once before delegating. No generic empty-text
   refusal or text regeneration after await.
4. Parent synchronously rechecks/claims existing clipboard lock, records exact
   {jobId, kind} pending and removes only that job's old result. One native
   write uses captured text. Settled success/failure copy is selected by kind
   from the exact existing four sentences. Finally clears pending/releases
   shared lock. No cancellation, retry/replay or new native operation.
5. Effective row pending is copyPending ?? rowPending. Every existing gate,
   Report/Model spinner and aria-busy reads that projection, preserving the
   existing Cancel exception. Do not hoist other pending operations or modify
   their locking. Generic feedback stays local; its wrapper retires only the
   supplied exact result object. Functional retirement compares current.get(id)
   === expected, so old async diagnostics cannot delete a newer copy result.
   Existing status paragraph displays localFeedback ?? copyResult?.text ?? null.
6. Keep imports, grouping/query/disclosure/focus, bytes/downloads/CSV/planning-
   receipt, public contracts, durable status/attempts/leases/retention/Pin,
   provider consent/Stop/Undo/resources/accounting/fixed limits exact. No new
   copy, live region, state hook/ref/effect, schema/persistence or authority.
7. Readers: UX190 native Jobs home-library Model positives, Dialog
   focus/series/cancel/test readers, automationJobsViewModel handoff and section
   projections. No mandatory migration found in discovery; indexed review must
   confirm. False premises require a dated DEVIATION and renewed GOs before
   reliance. No reader/test/config/package/generated edits or new material.

Cost: reuse two existing state hooks, two callbacks, four props and exact map
objects; one small pending record per admitted copy and kind-selected existing
sentences. No native resource owner or pixel/credential retention. Existing lazy
Jobs residency stays exact; emitted cost unmeasured. Rollback sole product.

## Deferred acceptance and report

Unwritten/unrun: held Report then filter/remount and success/rejection, shared
lock/all pending controls, empty Report admission, Model regroup, A/B results,
exact stale-result retirement, disclosure/close/Strict/focus/speech/type/fit.
Owner-authorized frozen end gate includes typecheck/build/vitest/both Playwright
suites, automation:check/automation:artifacts:check/docs:check and AGENTS.
No checks/scanners/diff-check/type/lint/docs/build/browser/server/install/gates.
All Git mutations bypass hooks. Report exact receipts, source/cost/readers,
ownership return, deviations, commit/import identity and unrun limits. Source
review does not qualify behavior, emitted fit, landing or publication.

## Final indexed receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final GO
at d9892fee8e4d9c12df90ce621378b0508c4af32a for all four indexed slices.
No product correction or mandatory migration. Independent records readiness is
CLEAR after narrowing UX209's publication wording; no product contract changes.
Root records before branching the sole isolated Sol Jobs writer from this
approval receipt. Two existing hooks/callbacks and four generalized props retain
exact job/kind/result ownership, empty Report admission, lock and native bytes.
Result-map copies scale with existing retained entries; no report bytes are
added to a retained collection. Actual frozen review follows explicit return.
No executable/native/type/emitted/end or publication qualification.

## Actual frozen source receipts (2026-10-02)

Sole isolated Sol writer explicitly returns ownership at approval HEAD 1b9e4a22
with exactly one Jobs product +47/−56. Root reads the complete ordinary diff.
Fresh actual independent architecture, adversarial/readers and matching UX
return CLEAR; no correction, deviation or mandatory migration. Private owner
names are summaryCopyPending/summaryCopyResults/copyJobSummary/retireCopyResult;
all exact job/kind, result-object, captured-text, empty Report, Model admission,
shared lock/finally and effective pending/Cancel contracts hold. Both hosts use
four generalized props; existing status/local priority and other operations stay
exact. Cost reuses two hooks/callbacks, with existing map-copy scaling and one
small pending record, retaining outcome sentences rather than Report bytes.
Root owns both checkouts before local commit/import; source remains frozen.
Native/remount/clipboard/close/speech/type/emitted/end qualification is deferred.

## Serial integration checkpoint (2026-10-02)

Root records actual receipts in bounded engine source/records commit 8cfa6eeb.
Root commits the returned isolated Jobs source as 5aee8e61, then serially imports
bdabfea7123726298f1dd8c1fc68b42215bcd6cc. Exact Jobs comparison is empty.
Both clean checkouts are root-owned. Immutable combined source freeze is bdabfea7:
five products +68/−61 versus approval 1b9e4a22 (Jobs +47/−56; engine +21/−5).
Total source is twenty-five products +461/−171 versus 9de9f76d; broader source is
twenty-one +435/−166 versus 9250a7e1. Earlier twenty of the prior twenty-one
products are unchanged; useDocumentIO receives its intended Save addition.
Combined composition and closeout records review follow. No executable/native/
type/emitted/end-gate qualification or publication; main b2ddd3c1 stays fixed.

## Combined source and records receipts (2026-10-02)

Independent combined architecture returns SOURCE CLEAR for immutable source
bdabfea7123726298f1dd8c1fc68b42215bcd6cc, confirming exact five-product +68/−61
update, twenty-five total +461/−171 and twenty-one broader +435/−166. Earlier
twenty products stay unchanged; intended Save addition and UX190 summary-copy
ownership compose. Isolated Jobs parity is empty. No correction or mandatory
reader migration; pixels/data/Undo/Stop/consent/provider/native authority/
resources/accounting/fixed limits remain preserved by inspection. No new state
hook/resource owner/dependency expansion; emitted cost remains unknown.

Independent records closeout returns CLEAR at 136c35d3 plus a sole PLAN chronology
correction: the UX208 initial-indexing approval sentence is explicitly historical.
All four specs/index/Unreleased entries, writer return, actual three-role receipts,
serial commits and exact counts remain coherent. Current-round PLAN assignments
are relocated to the Recent rounds bottom; prior history stays untouched.
Hub remains future ready-for-indexing design; Layers stays deeper NO-GO.
Root appends combined receipts with source frozen; final appended-records review
follows. Both checkouts remain root-owned; main stays fixed. No test/check/type/
lint/docs/whitespace/build/browser/server/install/gate or new acceptance material
ran or was created. Native/speech/fit/emitted/shared-end qualification and
publication stay deferred; the broader improvement loop remains ACTIVE.

Final independent five-record append review returns CLEAR, including the
historical PLAN wording. Root commits this records-only local checkpoint with
source bdabfea7 unchanged. All qualification remains deferred and the loop
continues from the frozen reviewed source.
