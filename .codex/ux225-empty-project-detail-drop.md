# UX225 — Empty Project Detail Drop

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX200, ProjectDetail
ingest ownership/resolver, projectDetailCopy and current Project Hub manual/readers.
Date: 2026-10-02. Product baseline 9a1656fa5; root owns the engine checkout, two
products/manual/records/Git. Isolated UX224 owns distinct MenuBar source after its
GOs. UX222–223 source/records closeout precedes implementation. No initial source
grant; every executable check and new test material remains owner-deferred.
Published main b2ddd3c1 remains fixed.

*Status note (2026-10-02):* The initial indexing-only grant clause is historical;
renewed final GOs and actual source receipts below govern the completed source.

## Evidence and goal

Native Project Hub → open a project → drop a folder onto the detail pane. An empty
folder, one with no eligible names or one whose images lie below the bounded scan
depth can resolve to sources:[] in resolveDropSources. Fulfilled handleIngestDrop
forwards that list; runIngest's empty/stale/aborted guard releases the owner without
an outcome. Preparation and Stop disappear, leaving the user no result or remedy.
Add Folder already reports an empty scan. An unreadable handle can also yield zero
sources, so no particular cause is confirmed. This is source chronology, not a
native reproduction or lost-data claim.

Goal: give a current genuine file/folder drop one accurate empty result with a
practical retry direction. Canceled/stale/text-only preparation remains silent.

## Ownership and suggested contract

1. Root alone owns the fulfilled handleIngestDrop seam in
   src/ui/projects/ProjectDetail.tsx, one new property in the existing
   src/ui/projects/projectDetailCopy.ts object, and the existing unsupported-drop
   paragraph in docs/manual/project-hub.md. No resolver/runIngest/Hub card/importer/
   persistence/schema/bounds/source-kind/UX200 progress or Stop projection change.
2. Preserve synchronous File/handle-promise capture and current owner reservation.
   Derive one hasFilePayload Boolean from files.length>0 || handlePromises.length>0
   in the native handler after capture, before source resolution. Retain only that
   predicate in the new fulfilled path rather than capturing the arrays there.
   After the existing exact-current/non-aborted check in the fulfilled callback,
   handle sources.length===0 separately, before existing truncated/success logic.
   Notify only when hasFilePayload is true. The captured handle-promises array
   already includes only file-kind items. Text-only drops still release silently.
3. Suggested zero branch: try the optional existing info toast when genuine;
   finally releaseIngest(owner), then return. Preserve the owner identity check in
   releaseIngest: reentrant toast, Stop/navigation or a new reservation cannot
   clear a replacement owner. Throwing/missing notification cannot guarantee
   delivery, but finally releases this exact owner. Do not catch/reclassify a
   toast exception as an import error, retry, mutate source lists or write data.
4. Exact new PROJECT_DETAIL_COPY.emptyDrop sentence:
   'No files were added from this drop. Try dropping supported files directly or placing them near the top of the folder.'
   Outcome-only copy does not diagnose unsupported, empty, depth or read failure.
   Reuse the existing object import/toast surface. Keep all ordinary successful,
   truncated, rejected, unsupported-per-file and cancellation paths exact.
5. Narrowly qualify the existing manual paragraph: project-card no-source refusal
   retains its existing message; Detail preparation resolving no sources gives
   the empty-result guidance. Per-file aggregate summaries remain unchanged.
6. Cost one Boolean branch, one per-drop Boolean retained until resolution, one
   copy object member and existing optional toast, with exact-owner release. No
   new arrays, File/pixel copies, await, React state, hook/listener/timer/resource/
   import edge or authority. The same ten component-scope outer bindings/dependencies
   remain; the copy object is module-scope and already imported. Source inventory
   and formal closure/emitted costs must be reported; no budget increase. Preserve
   pixels/math/data/Undo/consent/Stop/provider/accounting. Rollback both products
   and manual together; no migration/backfill.
7. Readers: ProjectDetail scan bounds/notices/tooltip readers, interactions Stop/
   replacement/navigation and UX200 owner projection; successful Detail drop
   browser readers and copy imports. No mandatory migration found in discovery;
   final reviewers confirm. No cases/assertions/fixtures/generated/new test material.
8. Final indexed independent architecture, adversarial/readers and matching UX
   GOs precede root source. Actual frozen three-role CLEAR precedes coherent
   commit; explicit isolated UX224 return and serial integration/combined review
   follow. Record falsified premises as dated DEVIATION and renew GOs before
   reliance. Root owns serial Git with hooks disabled; one writer per checkout.

## Deferred acceptance and report

Unwritten/unrun: genuine empty/unsupported/depth-only/unreadable drops; text-only,
Stop/navigation/replaced owner and reentrant/throwing/absent notifications; ordinary
successful/truncated/rejected import; controls/focus/speech/fit/type/closure/emitted
cost. At owner-authorized end use frozen AGENTS shared gate (typecheck/build/vitest/
both Playwright suites, automation:check, automation:artifacts:check/docs:check)
and native acceptance. No quick/check/test/type/lint/docs/whitespace/build/browser/
server/smoke/install/gate or new acceptance material now. Report scope/evidence/
cost/readers/deviations/ownership/receipts/commits/unrun limits. Source CLEAR is
not runtime/main/publication qualification; broader loop ACTIVE.

> **DEVIATION (implementation, 2026-10-02):** Independent architecture observes
> that the initial inline fulfilled-payload predicate retains two captured arrays
> until resolution. The contract now derives hasFilePayload synchronously from
> their existing lengths and retains one Boolean in the new path. This preserves
> the exact genuine file-kind predicate while avoiding additional array/File
> retention there. Ten component ports and existing dependencies remain unchanged;
> formal measurement is deferred. Renew final indexed GOs before source reliance.

## Final indexed receipts (2026-10-02)

Independent architecture /root/detail_drop_design, adversarial/readers
/root/handoff_actual_review and matching UX /root/hub_library_discovery each return
renewed final indexed GO at d29bda20ac0e65295001aecebdd6c4fc891b2025. These
supersede earlier 76b30d67/70b836a8 receipts and include the dated payload-lifetime
correction. No required correction or mandatory reader/data migration; the one
manual paragraph still needs its specified card/Detail/per-file distinction.

The actual genuine predicate remains identical while one Boolean replaces two
additional captured-array reads. Ten component bindings and seven dependencies
remain unchanged; the suggested fulfilled callback has eight external identifiers
by source inspection. Copy is already imported; no new array/File/pixel copy or
schema/authority/resource change. Formal closure/emitted/native proof is deferred.
The exact-owner guard and finally release preserve Stop, stale/navigation/replaced
owners and throwing/reentrant notifications. No guaranteed notification delivery.

UX222–223 combined source and Records CLEAR close in 7d9c964f. Root records all
renewed GOs before sole engine source; isolated UX224 owns the distinct MenuBar
callback and has returned ownership. Actual frozen three-role CLEAR precedes
coherent commits/serial integration/combined review. All executable/native/type/
emitted/end qualification and new acceptance material remain owner-deferred.

## Actual source receipts (2026-10-02)

Root freezes UX225 against clean source base 5bfc0f68681d9e6c44a67bb4c9dbaef641023a93
after exact UX224 serial import. The three owned files have no committed delta
against 9a1656fa5 before source; renewed GOs were recorded in ca5c8292 first.
Frozen actual delta: ProjectDetail +11/−0, existing copy +1/−0, one existing
manual paragraph +4/−1. Independent architecture /root/detail_drop_design,
adversarial/readers /root/handoff_actual_review and matching UX
/root/hub_library_discovery each return actual SOURCE CLEAR before coherent commit.
No required correction or mandatory reader/data migration or further manual change.

The captured Boolean, exact-current/non-aborted guard, zero-only optional info
notice, finally release and early return match the corrected contract. Text-only
completion stays silent; Stop/navigation/replacement decline stale completion.
The exact owner cannot clear a reentrant replacement; absent or throwing notice
still executes cleanup. A thrown notice may reject the discarded fulfillment
promise, without import-error reclassification. Successful/truncated/rejected
resolution and per-file summaries, UX200 projection and native persistence stay
exact. Approved copy and card/Detail/per-file manual distinction are present.

Actual source inventory: eight fulfilled external identifiers, ten unchanged
component bindings and seven unchanged dependencies. Cost is one retained Boolean,
one bounded branch/copy member and existing optional toast; no new array/File/pixel
copy, await, import edge, state/hook/controller/listener/timer/schema/resource or
authority. Formal closure/lifetime/emitted costs remain unknown. Root retains sole
ownership and commits, then freezes the UX224–225 combined source for architecture
and final records review. Every executable/native/type/speech/fit/emitted/end
qualification and new acceptance material remains deferred; main unchanged.

Coherent root source/manual/records commit 387e74e5 follows exact UX224 serial
import 5bfc0f686. Combined immutable product/manual source is
387e74e5c081afce3da724db0fdea2064eb6489c: three products +13/−1 and manual
+4/−1 versus 9a1656fa5. Independent combined architecture and final records review
follow, with no product/manual changes or executable qualification.

Independent /root/combined_source_architecture returns SOURCE CLEAR at immutable
387e74e5 for three products +13/−1 and manual +4/−1 versus 9a1656fa5. Exact owner
release/Stop and Show routing compose with existing imports, lazy bounds and prior
source. No required correction or migration. One retained Boolean and declared
source inventories match; native/formal/emitted evidence remains deferred. Final
records review follows with product/manual freeze unchanged.

Independent /root/checkpoint_records_review returns Records CLEAR at 387e74e5 for
the exact PLAN/spec224/spec225 records and committed index/Unreleased/manual claims.
Named actual receipts, revised predicate, counts, status/deviation, source/import
sequence and unrun qualification match; no required correction or migration.
Future Automation Show and Jobs deletion stay unindexed and unimplemented. Root
records this verdict before the clean local records checkpoint; source stays frozen.
