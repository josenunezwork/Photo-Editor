# UX222 — History Bookmark Write Admission

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, historyBookmarks,
HistoryPanel and historyPanelCopy, existing snapshot readers and manual.
Date: 2026-10-02. Indexed product baseline e51088a0. UX219–221 integration and
combined review precede this implementation. Root owns engine products/manual/records; isolated
UX223 owns distinct layout handlers. Main b2ddd3c1 stays fixed. All executable
acceptance and new test material are owner-deferred. The initial indexing-only
approval clause is historical; dated final and actual receipts below govern source work.

## Evidence and goal

parseEnvelope in src/lib/history/historyBookmarks.ts rejects raw.length above
256 * 1024. persistHistoryBookmarks serializes the normalized, sorted, 24-document
envelope without that admission, then clears the current fallback and reports
persistent. A later HistoryPanel remount/document entry can silently load no names.
The constant's BYTES name does not change the actual JavaScript code-unit measure.

Independent source analysis refines the native chronology: 24 tiny documents;
one reversible command followed by Undo in each; 24 snapshots per document with
80-backslash names. Redo retains the baseline first-command token; names may repeat.
Native UUID paths yield bookmark ID 53, session ID 52, document ID 40, timestamp
13 digits and token at least 17 characters. A normalized record is at least 451
serialized code units. Manual arithmetic: 576 × 451 + 24 × 98 + 552 bookmark
commas + 23 document commas + 28 envelope characters = 262,731 > 262,144.
This is an analytical source trace, not an executed witness or acceptance result.

Goal: never newly write a name envelope this reader refuses. Preserve earlier
stored metadata and current names through the existing bounded runtime fallback.

## Ownership and suggested contract

1. Root alone owns src/lib/history/historyBookmarks.ts persistence serialization/
   admission, src/ui/panels/historyPanelCopy.ts existing notice, and two existing
   passages in docs/manual/history-and-undo.md (snapshot retention and storage
   troubleshooting). No HistoryPanel/store/command/anchor/schema changes.
2. Serialize the exact existing version/sorted/sliced envelope once into a local
   string. Before setItem, compare serialized.length > MAX_STORAGE_BYTES. On
   excess return the existing cacheRuntimeOnlyBookmarks(documentId,
   normalizedBookmarks, storage).storageState in the existing result shape.
   Do not write, delete success-cache state, enlarge admission, or evict additional
   stored documents to make this write fit. Preserve the prior stored envelope.
3. Keep normalization, timestamp, order, 24-document slicing, ordinary setItem,
   success-only fallback deletion, exception fallback, empty-list removal, current
   24-snapshot cap and existing 24-document runtime LRU exact. Fallback wins on
   same-runtime loads; a later fitting successful write clears it as before.
4. Widen only HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE to:
   'Snapshots are available for this editor runtime only because saving their names to browser storage could not be confirmed.'
   Existing HistoryPanel status consumption remains. This describes confirmation,
   including observer/storage failures, without claiming pixels are archived.
5. Align the two manual passages: exact 262,144-code-unit admission and oversized
   names use the existing bounded runtime fallback; names/anchors differ from
   pixels and reload still retires anchors. Shortening/deleting names may allow a
   later fitting write. Save Project preserves document work, not these anchors.
   Do not promise retention beyond existing LRU or salvage old oversized envelopes.
6. Cost one local serialized string and constant-time length comparison after
   serialization already performed; existing bounded cache on refusal. No import,
   hook/listener/timer/native pixel operation/authority or budget increase. Emitted
   cost unmeasured, limits unchanged. Schema-compatible rollback restores unsafe
   writer behavior; no migration/backfill. Pixels/math/Undo/consent/Stop/provider/
   resources/accounting remain exact.
7. Readers: historyBookmarks normal/corrupt/blocked/empty/LRU readers,
   HistoryPanel's imported notice/remount paths, historyPanelCopy.policy snapshot
   vocabulary. No mandatory code migration identified in discovery; final roles
   confirm. Two manual passages require alignment. No test/assertion/fixture,
   config/generated or new acceptance material. No editor-command parity change.
8. Independent final indexed data-boundary architecture, adversarial/readers and
   matching UX GOs precede root implementation. Frozen actual three-role CLEAR
   precedes coherent source commit; serial isolated import and combined review
   follow. False premises require dated DEVIATION and renewed GOs before reliance.
   One writer per checkout; root owns Git with hooks disabled and all records.

## Deferred acceptance and report

Unwritten/unrun: native population/remount, exact boundary, prior envelope retained,
current fallback load, later fitting write, deletion/ordinary/blocked/LRU behavior,
speech/type/emitted costs. At the owner-authorized end use frozen AGENTS shared
gate (typecheck/build/vitest/both Playwright suites, automation:check,
automation:artifacts:check/docs:check) and native acceptance. No quick/check/test/
type/lint/docs/whitespace/build/browser/server/smoke/install/gate or new material
now. Report scope/cost/readers/deviations/receipts/ownership/commits and unrun limits.
Source review grants no runtime/main/publication qualification; loop ACTIVE.

> **DEVIATION (implementation, 2026-10-02):** The initial chronology uses a
> valid 576-record envelope to show the budget mismatch, but must not be read as
> a final native stored payload. Independent persistence review confirms incremental
> writes can cross the existing cap by 575 records (minimum 262,279 code units).
> A subsequent current writer call may parse that oversized value as empty and
> lose earlier stored names. The analytical 576-record bound remains valid; this
> clarification makes the production schedule precise before source approval.
> The same prewrite admission/fallback design applies. Final indexed GOs must
> cover this clarification; no runtime witness or new acceptance material exists.

## Final indexed receipts (2026-10-02)

Independent persistence-boundary architecture /root/history_admission_design,
adversarial/readers /root/handoff_actual_review and matching UX /root/handoff_actual_ux
each return final indexed GO at f53e4cb2e, including the dated chronology clarification.
No required correction or mandatory reader/data migration. The same reader cap,
prior stored envelope, current bounded fallback, later fitting writes and truthful
notice/manual remain binding. Formal closure/emitted/native/end proof is deferred.
UX219–221 combined architecture and records CLEAR close the prerequisite checkpoint.
Root records all GOs before sole engine implementation; actual frozen three-role
CLEAR precedes local commit. Isolated UX223 is distinct and imports serially.

## Actual source receipts (2026-10-02)

At approval fed09bffd51c9cb84c1bca86c7ca41d6b8d235e0, root freezes the exact
two products +9/−3 and the two existing manual passages +16/−10. Independent
persistence architecture /root/history_admission_design, adversarial/readers
/root/handoff_actual_review and matching UX /root/handoff_actual_ux each return
actual SOURCE CLEAR before commit. No required correction or mandatory reader/data
migration. The dated analytical/incremental chronology clarification remains binding.

The actual string is serialized once; its reader-matching length refusal precedes
setItem and uses the existing bounded runtime fallback. Prior stored bytes survive;
fitting writes, success-only cache deletion, empty removal, exceptions, order and
24-document LRU remain exact. The existing status region wraps the approved notice
without changing History controls, keyboard flow or focus. Both manual passages
name the aggregate UTF-16 code-unit measure and distinguish names/anchors from pixels.

Cost is one local reference to the already serialized string, constant-time length
comparison and existing bounded fallback. No imports, hooks, timers, listeners,
schema, authority or resource change. Old oversized-envelope salvage and existing
cross-tab/LRU limits remain outside scope; rollback requires no migration and
restores the previous writer. Native boundary/remount, blocked storage, later
fitting writes, speech/fit/type/emitted/end qualification and new acceptance
material remain unrun. Root retains sole ownership and commits this coherent local
slice before serial UX223 import and frozen combined review. Main remains fixed.

Local source/manual commit 12e54ea6 precedes isolated UX223 import 9a1656fa5.
Combined frozen product/manual source is 9a1656fa5fc811b8c9cda6abdf889ff0c5d2a2c0;
independent /root/combined_source_architecture returns SOURCE CLEAR for the
four-product +29/−6 and manual +16/−10 batch versus fed09bffd. Cache, nullable
Save paths and prior UX219–221 source compose without required correction or
migration. Final records review follows without product/manual edits or qualification.

Independent /root/checkpoint_records_review returns Records CLEAR for the exact
UX222–223 records at 2fd1046f, with immutable source/manual 9a1656fa5. Counts,
named actual role receipts, serial import, initial historical status, index,
Unreleased/manual and deferred qualification match; no required correction or
migration. Root records this verdict before a clean local records checkpoint.
