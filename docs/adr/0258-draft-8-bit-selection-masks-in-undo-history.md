# ADR 0258 — Draft — 8-bit selection masks in undo history

## Status

Draft 2026-12-10 (lane w-selection8bit). Spike result: the saving is large, but it cannot be built inside
`src/model/Selection.ts`, so this is a costed plan, not a decision.

Phase 1 built 2026-12-10 (lane w-sel8-history); see "Phase 1 result" below.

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

