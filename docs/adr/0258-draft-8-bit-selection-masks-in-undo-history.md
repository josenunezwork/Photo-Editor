# ADR 0258 — Draft — 8-bit selection masks in undo history

## Status

Draft 2026-12-10 (lane w-selection8bit). Spike result: the saving is large, but it cannot be built inside
`src/model/Selection.ts`, so this is a costed plan, not a decision.

Phase 1 built 2026-12-10 (lane w-sel8-history); see "Phase 1 result" below.

Inactive tab sessions built 2026-12-10 (lane w-sel8-tabs); see "Inactive tabs result" below.

Paint after a selection built 2026-12-11 (lane w-sel8-paintshare); see "Paint after a selection" below.

## Context

`Selection.data` is a full-size `Float32Array`: 91.6 MB on a 6000 × 4000 (24 MP) document. Selection changes go
through `editorStore.setSelectionDirect`, whose history command keeps the before and after `Document` objects
reachable from its `do`/`undo` closures. Nothing is copied for history; every older selection simply stays alive.
History is billed through `documentPairSelectionBuffers`, `selectionMemoryBilling.ts`,
`lib/history/historyRetainedBuffers.ts`, `state/history.ts` and `lib/document/documentStats.ts`.

Measured with `scripts/bench/selectionMask/measure.ts` (24 MP, 10 selection commands: ellipse, feather 10, grow 20,
invert, shrink 5, invert, feather 4, …):

| | |
|---|---|
| Retained after 10 commands, Float32 today | 919 MB in 10 masks (1 live, 9 reachable only from history) |
| Same, history-only masks held as Uint8 | 298 MB, a saving of 621 MB (69 MB per history step) |
| Encode one mask / decode on undo | ~30 ms / ~27 ms at 24 MP (decode budget 30 ms) |
| Round trip, hard ellipse | exact |
| Round trip, antialiased ellipse; feather r1, r10, r100 | max 0.5/255; mean 0.000, 0.000, 0.003, 0.023 /255 |
| 10 re-encode cycles | byte-stable after the first |

The canvas already uploads the selection as `maskToR8` with the same rounding, so a decoded mask draws the same bytes.

## Why not inside `Selection.ts`

`Selection.ts` never learns when a selection stops being live; history holds the object itself. The only in-file
options (a lazy `data` getter, a proxy) break `{ ...selection }` spreads, structured cloning and the ~42 direct
readers of `selection.data`, and still need the history side to drop the Float32 reference. So the change belongs in
the history command, with the codec beside the model.

## Plan

Phase 1 (≤ 8 files): a new selectionMask8.ts module in src/model (+ test) holds `encodeSelectionMask8` / `decodeSelectionMask8`
(round to nearest, 256-entry decode table, carries `width`, `height`, `bounds`, `feather`, block summary).
`state/editorStore.ts` `setSelectionDirect`: the command keeps the `before` document with its selection swapped for
an encoded snapshot, and `undo` rebuilds the `Selection` (new id) before `setDocumentFromCommand`. Encode when the
command is pushed (or in idle time) so the Float32 can be collected. Billing: `selectionMemoryBilling.ts`,
`historyRetainedBuffers.ts`, `documentStats.ts` charge the Uint8 bytes. Tests: round-trip tolerance, undo/redo
cycles byte-stable, a memory test asserting ≥ 60 MB less at 24 MP after one selection undo step.

Phase 2 (≤ 8 files): the other history paths that keep a distinct selection per step (Quick mask commit,
move-selection, fuzzy select in `useCanvasInteraction.ts`, CanvasView selection commits, `documentTabs.ts` inactive
tab sessions) adopt the same snapshot.

Identity risk: undo returns a mask within 0.5/255 of the original, not the same floats; an operation run after
undo can therefore differ by that much from the same operation before the change. Method pipelines (batch,
`plainBackgroundCutout.ts`, `subjectBackgroundPreparation.ts`) do not use history and are unaffected; `Selection.ts`
and the saved-Look digest need no change. Gain is interactive only: a 300-photo batch run sees none.

Document identity: once the original is collected, Undo publishes a decoded copy, a new object. Side tables keyed
by exact Document identity (published-command proofs, file lineage, History checkpoints, project save receipts and
open links) use `DocumentIdentityWeakMap` from `selectionMask8.ts`, which follows the endpoint, so the copy keeps
the original's entries. Pure caches keyed by Document (previews, crop and subject caches) just recompute.

## Phase 1 result (lane w-sel8-history)

Built as planned, with one change of shape: the two commands that touch one document (the command that produced it,
whose Redo endpoint it is, and the next selection command, whose Undo endpoint it is) share one
`SelectionHistoryEndpoint` (src/model/selectionMask8.ts). Compacting only the next command's Undo side would save
nothing, because the producing command's Redo closure would still hold the same Float32 mask.

- `setSelectionDirect` and `applySelection` hold endpoints, not Documents. When a document a selection command
  produced becomes the Undo endpoint of the next one, it is encoded once (synchronously, before billing) and the
  endpoint keeps a selection-less shell of the Document plus the Uint8 snapshot and only a `WeakRef` to the original.
- Undo/Redo resolve the original object while anything else still holds it (identity checks keep holding), otherwise
  decode once (new Selection id, same bytes) and cache the decoded Document weakly. Repeated cycles are byte-stable;
  a decoded document is re-decoded only after it was collected.
- A document produced by any other command (paint, layer edit, …) is not compacted: that command keeps its Float32
  alive anyway, and a snapshot would add bytes.
- Billing: a registered command bills its endpoints' buffers (snapshot once compacted); compaction re-bills the
  commands that billed the endpoint before it compacted, before the next push recomputes the estimate.
  `historyRetainedBuffers.ts` and `documentStats.ts` needed no change: the live mask is still a Float32 buffer billed
  once through the after endpoint.

Measured at 24 MP (`editorStore.selectionMask8.test.ts`): one select + one undo-able step bills 114.4 MB instead of
183.1 MB; measured heap drop against a Float32 control in the same test 68.7 MB. Encode about 19–29 ms per selection
step; Undo with decode about 16–18 ms median. Every caller is a one-shot commit (no per-frame `setSelectionDirect`).

Phase 2, re-surveyed: commands that still hold Documents with distinct selections directly are the Quick mask commit
path when it does not go through `setSelectionDirect`, selection commits pushed through `pushCompletedCommand`
(saved-selection loads, refinement Apply when it publishes a completed document), selection changes made inside
compound commands (crop/canvas resize/transform that also rewrite the mask), and inactive tab sessions in
`documentTabs.ts`. Move selection, fuzzy select, colour range, quick-mask paint and CanvasView reviewed selections
already go through `setSelectionDirect`/`applySelection` and are covered by phase 1.


## Phase 2 re-survey (lane w-sel8-paths, 2026-12-10)

Every history path in the phase 2 file list already goes through `setSelectionDirect` or `applySelection`, so phase 1
covers it; none builds its own command:

- Quick mask: entering and leaving pushes no history; painting commits one `setSelectionDirect('Quick mask paint')`.
- `selectionSlices.ts`: Load saved selection calls `applySelection`; save, rename and delete change metadata only.
- `useCanvasInteraction.ts`: move selection, fuzzy select, lasso and marquee commit through `setSelectionDirect` or
  `applySelection` once, at commit; nothing encodes per pointer event.
- `CanvasView.tsx`: reviewed and refined selections commit through `setSelectionDirect`.

Measured at 24 MP in one session (ellipse, quick mask paint, move selection, fuzzy select, a CanvasView commit, load
saved selection; six commands): history plus the live mask retain 207.8 MB, which is one live Float32 mask (91.6 MB)
plus five 8-bit snapshots (5 × 22.9 MB). A Float32 history would hold 549.6 MB. The extra saving left for these
paths is 0 MB.

What is left needs `editorStore.ts`:

- Inactive tab sessions. The tab's `EditorDocumentSession` holds its live `document`, and the top Redo endpoint
  holds that same Document. The Float32 mask can only be released if `captureDocumentSession` hands the tab a
  document without the mask plus a snapshot, and `restoreDocumentSessionWithinTransaction` decodes it on
  activation. `documentTabs.ts` only estimates bytes; it never builds or restores sessions. The saving is about
  68.7 MB for each inactive 24 MP tab that has a selection, and decoding on activation costs about 16 to 18 ms
  (phase 1 measured that). The tab estimate in `estimateDocumentRetainedBytes` would then charge the Uint8 bytes.
- `pushCompletedCommand` selection commits and compound commands that rewrite the mask (crop, canvas resize,
  transform), as phase 1 listed.

## Inactive tabs result (lane w-sel8-tabs, 2026-12-10)

Built with one change of shape from the re-survey: the tab does not get a different Document. A decoded or
mask-less copy would be a new object, and about 150 readers in 37 files compare `session.document` by identity
(savepoints in `documentTabsStore.ts`, session equality, the transition rollback check, Creative Studio publication,
recovery coverage). Instead the inactive tab keeps its exact Document and only that object's own `selection`
property is parked:

- `editorStore.parkDocumentSession(session)` compacts `selectionHistoryEndpoint(document)` (if a selection command
  had not already), so the tab and history share one Uint8 snapshot, and replaces `document.selection` with an
  enumerable accessor (`parkDocumentSelection` in `documentTabs.ts`). The accessor returns the original Float32
  Selection while anything else still holds it, otherwise one decoded copy, cached weakly. Spreads, `structuredClone`
  and JSON read it like a plain property, so save, export, close review and recovery of an inactive tab see a valid
  selection (within 0.5/255).
- It refuses the live document, the active transition's rollback document and isolation-owned documents, so a
  refused switch still restores byte for byte. `useDocumentIO` parks the tab left behind only after a switch (or a
  new-tab open) published and released its transition; the active-tab sync never parks.
- `restoreDocumentSessionWithinTransaction` un-parks first (decode once if the original was collected); a store
  subscription un-parks a parked document published by any other path.
- Billing: `estimateDocumentRetainedBytes` and `historyBilledLiveSelectionBytes` read the parked snapshot from a
  side table (no decode in an estimate) and dedup it against history, which bills the same buffer once
  compaction re-bills its commands; the session's cached `estimatedMemoryBytes` is corrected in place by the
  compaction delta (the history object keeps its identity, which dirty tracking compares).

Measured at 24 MP (`editorStore.tabSelection8.test.ts`, three inactive tabs: hard rectangle, antialiased ellipse,
feather r10, with a selection step as their last history entry): retained heap 229.2 MB less than the same tabs held
as Float32 (median of 3 rounds: 206.0 / 229.2 / 229.2 MB), about 76 MB per tab; each tab's estimate drops by
68.7 MB (91.6 MB Float32 to 22.9 MB snapshot). Switch-away park (one encode) about 35 ms median; a main switch
without parking 0.2 ms. Activation after the original was collected 24 to 37 ms median across runs including the decode,
under test-runner load (phase 1 measured the decode alone at 16 to 18 ms). Ten park/activate cycles are byte-stable;
nothing decodes while a parked tab is unread; no dirty change, no history push.

Not covered: a tab whose last step is not a selection command whose older documents share the same Selection object
(a paint after a selection) keeps the Float32 through those documents; a dirty inactive tab's recovery checkpoint
decodes its mask when written.

## Paint after a selection (lane w-sel8-paintshare, 2026-12-11)

Re-confirmed first: three inactive 24 MP tabs, each "select, then one paint step" (a resource command) or "select,
then one adjustment" (a document-pair command). Parking saved nothing and added the snapshot: retained heap 68.7 MB
*more* than the Float32 control, because the paint step's documents (its predecessor, which is also the selection
command's Redo endpoint, its published and Redo documents) share the same `Selection` object and keep it alive, and
the paint command bills the Float32 buffer directly through `documentPairSelectionBuffers`.

Built at switch-away only (`parkDocumentSession`); nothing runs on the paint record path:

- History documents reachable through command witnesses (`completedDocumentCommandWitnesses`,
  `completedResourceCommandWitnesses`) whose own `selection` data property is the tab's exact Selection object are
  parked on the same snapshot as the tab. The descriptor is read, so a parked document is never decoded.
- One encode: the endpoint a selection command already made for one of those documents is compacted (the phase-1
  shape: the selection command's Redo endpoint and the paint's Undo document are one endpoint), else the tab
  document's own endpoint, as before.
- Commands that billed the Float32 buffer directly are re-billed to the snapshot (the descriptor holds the buffer
  strongly); the session's cached total is corrected in place, as before. The snapshot is billed once.
- Parked documents share one weakly cached decoded copy per snapshot buffer (`documentTabs.ts`), so Undo across the
  paint step after activation returns the same Selection object as the live tab, with no second decode. The store
  subscription already un-parks any parked document Undo/Redo publishes.
- Not reached: commands built only from closures with no witness (some `executeCommand` paths); their documents keep
  the Float32 as before.

Measured at 24 MP (`editorStore.tabSelectionPaint8.test.ts`): retained heap 229.2 MB less than Float32 for three tabs
ending on a paint step, and the same ending on an adjustment (rounds 206.0 / 229.2 / 229.2 MB, 76.4 MB per tab); each
tab's estimate drops by 68.7 MB. Activation after paint (decode included) 23 to 32 ms median when the machine was
loaded but not saturated, 114 ms at load average 49. Undo/redo across the paint step over 10 park/activate cycles:
hard mask exact, antialiased and feather r10 within 0.5/255 max and 0.03/255 mean, bounds and feather equal,
byte-stable. Paint record 0.07 ms median, unchanged (nothing added to that path).

Checkpoints: a dirty parked tab's first recovery checkpoint decoded the mask twice (the weak copy was collected
between the write's awaits); later writes of the unchanged tab return `unchanged` without reading the selection.
Decision: the writer (`sessionRecovery.ts`) holds the selection it read for the whole write, so one write decodes
once. Reusing the snapshot bytes directly would save that one decode but needs the writer to know about parking and
must not transfer the shared buffer to the encoder worker; not worth it for one decode per dirty-tab write. The
record is unchanged: same selection tile content hash and metadata as the unparked document's checkpoint.

