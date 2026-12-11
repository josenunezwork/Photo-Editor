# Draft — 8-bit selection masks in undo history

## Status

Draft 2026-12-10 (lane w-selection8bit). Spike result: the saving is large, but it cannot be built inside
`src/model/Selection.ts`, so this is a costed plan, not a decision.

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
