# UX209 — Save Cleanup Feedback

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and UX203.
Date: 2026-10-02. Clean engine 21d6515d884c2ea46d8e6f72f14782d5108aba6e,
source 9f1a54d07; main b2ddd3c1 stays fixed. Owner defers all executable checks
and new acceptance material until the end. Work remains local; publication is
deferred.

## Evidence and goal

Native File → Save Project As → Download Copy passes the modal reporter through
MenuBar:4229 and CanvasView:8856 to useDocumentIO.saveProject:2232. Its two guarded
terminal cleanup notices (:2425, :2434) only toast. A completed download whose
releaseTabBusy throws returns false; SaveProjectAsDialog then uses generic
failure feedback because no terminal reason reached onRefusal. releaseTabBusy
(:390) attempts all inverse projections then throws its first failure. The
existing useDocumentIO.test.tsx:905 reader covers completed-save failure,
retirement and retry; it is read, not run. Goal: deliver the already computed
terminal cleanup reason to the modal while preserving every cleanup and result.

## Ownership and suggested contract

Root is sole engine writer for src/ui/canvas/hooks/useDocumentIO.ts, serial with
distinct UX210; isolated UX208 owns Jobs. Root alone owns records. Final indexed
architecture/adversarial-readers/matching UX GOs precede source. Frozen actual
three-role review precedes coherent local commit; combined review follows import.

1. At each of the two existing guarded cleanup notices, preserve cleanupFailed
   and cleanupFailureReported assignments in their exact positions. Compute the
   current errorMessage expression once into a local reason. Keep existing
   showToast(reason, 'error') outside any new catch, then try onRefusal?.(reason)
   synchronously with a catch covering only that optional observer call.
2. Observer exceptions cannot replace the terminal Boolean cleanup outcome or
   interrupt remaining releases/in-flight retirement. Do not replace notices
   with ordinary refuse, catch the whole reporter, await/defer delivery, or alter
   existing toast exception behavior. No new helper/closure/state/ref/effect.
3. Retain nested finally structure, every lease/projection release, transition
   ownership, outermost saveInFlightRef deletion and cleanupFailed return false.
   Latch is set before presentation. A caught save error or first terminal
   cleanup notice suppresses later cleanup reports, even if observer throws.
   Ordinary nonexception refuse does not set that latch: subsequent terminal
   cleanup retains its existing notice and may become the modal's latest reason.
   Do not impose a globally first-reason rule or change ordinary refuse behavior.
4. Narrow refuse's declaration comment to ordinary refusals; replace its false
   all-unsuccessful-path claim with present mechanism language. Comments explain
   the narrow observer guard and unchanged cleanup result, with no round history.
5. Keep archive bytes/math/save publication/file linkage/recents/recovery cleanup,
   download/in-place write, toast strings, Boolean API, modal retained name,
   retry/fallback, provider/consent/Stop/Undo/resource/accounting/fixed limits exact.
   No public API/import/copy/schema/store/authority change.
6. Readers: useDocumentIO lifecycle/save/failure readers, SaveProjectAsDialog
   reported reason/fallback/retry and MenuBar lazy bridge. No mandatory migration
   found; indexed review confirms. Falsified claims require dated DEVIATION and
   renewed GOs. No reader/test/assertion/fixture/config/package/generated edits.

Cost: two local string bindings, two optional deliveries and two narrow catches;
no helper allocation/dependency/residency expansion. Emitted cost unmeasured.
Rollback sole hook's two notices and declaration comment.

## Deferred acceptance and report

Unwritten/unrun: native completed Download Copy cleanup failure modal reason,
both cleanup failures, observer throws, original save-error precedence and
ordinary refusal then cleanup failure, every release/in-flight retry, savepoint/
handle/recents/recovery integrity, speech/type/emitted fit. Owner-authorized end
gate includes typecheck/build/vitest/both Playwright suites, automation:check,
automation:artifacts:check/docs:check and current AGENTS. All tests/checks/type/
lint/docs/whitespace/build/browser/server/install/gates and new material deferred.
Git mutations bypass hooks. Report exact indexed/actual/combined receipts,
diff/cost/readers/deviations/commit/unrun limits. No qualification/main change.

## Final indexed receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final GO
at d9892fee8e4d9c12df90ce621378b0508c4af32a, with no correction or mandatory
migration. Independent records readiness is CLEAR after clarifying that work
is local and publication deferred. Root records before serial source work.
Two observer-only guards retain toast behavior, reporting latch, every release
and terminal Boolean result; ordinary refusal behavior stays exact. All native/
cleanup/typing/emitted/end-gate acceptance remains deferred.

## Actual source receipts (2026-10-02)

Root freezes sole hook +15/−3 against approval record 1b9e4a22. Independent actual
architecture, adversarial/readers and matching UX return CLEAR; no correction,
deviation or mandatory migration. Both existing guarded notices compute the
same reason once, preserve toast outside the new observer-only catch and deliver
to the modal. Latch, nested releases, outermost in-flight deletion, Boolean
result, ordinary refusal and save publication remain exact. Comment scope is
narrowed as indexed. Cost matches two strings/deliveries/catches; no new hook/
import/resource/dependency. Root commits locally with distinct Gradient/Toolbar
products also frozen and actual CLEAR. All native/type/emitted/end acceptance
remains deferred; combined review follows serial Jobs import.

## Combined closeout receipt (2026-10-02)

Independent combined architecture returns SOURCE CLEAR for immutable bdabfea7;
the Save addition preserves reviewed useDocumentIO and composes with Jobs and
editor controls. No correction or mandatory migration. Independent records
closeout is CLEAR after the PLAN chronology clarification. UX208 records exact
aggregate counts and import identity. Final appended-records review follows;
root holds all source frozen. Every native/type/emitted/end witness and
publication remains deferred; main stays unchanged.
