# ADR 2105 — The giant canvas and menu files are split into named parts

Decided by the owner, 24 December 2026. Amends ADR 0068 (`docs/adr/0068-deliberate-largeness.md`), which said
`useCanvasInteraction.ts`, `CanvasView.tsx` and `MenuBar.tsx` work better big.

## Why

In the owner's words: "these files force one lane at a time. The goal is that two lanes can work in the canvas
or the menus at once, and that each part has a name a reader would guess."

ADR 0068's binding forces still hold for the code that stays: the press, move and release chain and the effect
order are statement-order semantics and are not cut. The menu memo, its order and its dependency list stay
whole; a menu's rows may be a plain function called inside it. What is moved out is code at module level, with
no hook, ref or effect of its own, that only the file's coordinator calls.

## How a part is moved

- One named part per commit, moved not rewritten: the moved lines are byte-identical apart from added `export`
  keywords and import lines. Type check after each. No behaviour change, never reformat.
- A part's name is the word on screen or the word the code already uses, so one `git grep` finds it.
- Each part sits beside its file, and only that file and tests import it. The file re-exports the names other
  files import from it today, so no importer changes in a move commit, and no chunk or start-up list grows.
- A move that would change behaviour, render counts or effect timing, or a part that cannot be named honestly,
  stops the split.

## `src/ui/canvas/hooks/useCanvasInteraction.ts`, steps 1 to 3

| Part | Holds |
|---|---|
| `gesturePolicies.ts` | Ruler, slop, drag and threshold constants, pressure, refusal copy and gates, heal dab geometry, the tool sets |
| `canvasInteractionPorts.ts` | `CanvasInteractionPorts`, `CanvasInteractionResult`, the inline-text settlement and the Circle-it ring port |
| `interactionTypes.ts` (existing) | Also the wand preview, magnetic livewire and brush flush session types |
| `layerSessionMachines.ts` | Frame flush and async tile save, the layer session lifecycle, and the clone, blur/sharpen, smudge and liquify machines |

Later steps (the lasso, colour picker, wand and bucket gestures, then the gesture keys) follow only after
their own seam check; two of them were vetoed as first planned.

## `src/ui/canvas/CanvasView.tsx`, first landing

Only module-level code above the `CanvasView` component moves: no hook, ref, state or effect of the component.

| Part | Holds |
|---|---|
| `LocalSelectionFirstUse.tsx` | The Local Selection first-use dialog, its retry boundary, the object selection mount and the Circle it ring review mount |
| `canvasActionOutcomes.ts` | `canvasActionNoOp`, `canvasActionAppliedAtRevision`, `canvasActionApplied` |
| `compositeSnapshotIdentity.ts` | The composite and library snapshot identity checks, the reviewed export bound and the source digest stamp |
| `placeDocumentCompositeCopy.ts` | The four guards of a copy placed from another document |
| `canvasFileRouting.ts` | Which files and names open, the project archive and Photoshop sniffs, the project file name |
| `canvasIdleRenderController.ts` | The observed dirty and presence refs and the idle render controller |
| `overlay/overlayLiveSignature.ts` | `OverlayLiveSignature`, the marching ants step, the idle repaint fence and the live cursor test |
| `overlay/CanvasZoomReadout.tsx` | The zoom percentage shown while zooming |
| `overlay/rectMeasurementPlacement.ts` | Where the size chip goes, and the size of a transformed quad |

`CanvasView.tsx` re-exports the names tests import from it today.

## `src/ui/canvas/CanvasView.tsx`, second landing: the overlay's painters

The painters were functions inside the overlay effect. Each moves out with its body unchanged but for the effect's
indent, and takes the loop's `OverlayPaintFrame` for what it used to read from the effect. The loop itself, its
listener, its dependency list and the quick mask tint stay, so no hook or repaint moves.

| Part | Holds |
|---|---|
| `overlay/overlayPaintFrame.ts` | `OverlayPaintFrame`, what the loop hands its painters; the values the loop replaces are getters |
| `overlay/guidePainters.ts` | `drawGuides` (with the layout frames) and `drawSymmetryAxes` |
| `overlay/pickerSamplePainters.ts` | `drawPickerSampleFootprint` and `drawLastPickMark` |
| `overlay/transformFramePainter.ts` | `drawTransformQuad`, the outline and handles of the frame in hand |
| `overlay/cropFramePainters.ts` (existing) | Also `drawCropShield`, the shade over what a crop drops |
| `overlay/rectMeasurementPainters.ts` | `drawRect`, `drawSizeChip` and `drawRectMeasurement`: a dragged rectangle and the chip with its size |

## `src/ui/canvas/CanvasView.tsx`, third landing: regions of the JSX, then callbacks

Draft. The owner asked for these last two cuts and confirmed them on 24 December 2026. State, refs and effects stay in
`CanvasView`; a part is handed the ref object itself, never its value, because two of those refs are observed and
schedule a repaint when they are set. A region renders in the place it stood, always, with its condition inside it.

| Part | Holds |
|---|---|
| `overlay/CropActionStripSeat.tsx` | The crop strip in its row above the canvas, and what its controls do to the crop box |
| `overlay/InlineTextSeat.tsx` | Text being typed on the photo: its input, its frame and the strip that ends the edit |
| `ArchiveImportDialogs.tsx` | The progress, the result and the empty-import questions of a project archive being imported |
| `hooks/useTiledSessionRestore.ts` | `restoreTiledSession`: opens a recovery checkpoint stored as tiles |
| `hooks/useContentAwareScale.ts` | `contentAwareScale`: carves the photo to a new size in one cancellable job |
| `hooks/useReviewedMaskFills.ts` | The fill, the opaque cover and the blur of a mask that was reviewed first |
| `hooks/useCompositeSnapshot.ts` | `snapshotComposite` and `captureHistoryThumbnail`: a picture of the photo as it looks now, and History's small one |

A callback's hook is called where the callback stood, and its dependency list is the one it had. Lint knows a ref made in the
same component is stable but not one that is passed in, so a list that leaves such a ref out carries a directive saying so.
These parts may import an earlier part of the same file; nothing else does.

`runSelectionFill`, and `contentAwareFill` that wraps it, were planned for `useReviewedMaskFills.ts` and stay in `CanvasView`:
another change was being made to the first on the day. `CanvasReviewDialogs` was vetoed: three unrelated dialogs under one
name. The History thumbnail effect, the editor coach's hooks and `inspectImage` stay together in `CanvasView`, as the seam
check asked.

## `src/ui/layout/MenuBar.tsx`, first landing

The parts are in `src/ui/layout/menuBar/`. The memo that builds the menus keeps its order and its dependency list. A menu
with its own file is a plain function called inside the memo, in the place its rows stood. It is handed what
it reads as shorthand names only: lint then still checks the dependency list, and no value can be passed under
another's name, which no test would notice.

| Part | Holds |
|---|---|
| `lazyMenuBarDialogs.ts` | The dialogs and hosts the menu bar opens, each loaded on first use |
| `MenuBarMenu.tsx` | One menu of the bar: its trigger and its dropdown |
| `menuCommandTitle.ts` | The registered title and palette id behind a row |
| `selectMenu.ts`, `viewMenu.ts`, `windowMenu.ts`, `filterMenu.ts`, `imageMenu.ts`, `fileMenu.ts`, `layerMenu.ts` | The rows of the menu each is named for |
| `layerMaskRows.ts` | The Layer menu's mask rows |
| `paletteCommandList.ts` | The commands Search Commands and Ask read |

Edit and the rest of Layer stay in the file: each reads so many values that the call would be longer than most
menus. The Help menu (two rows), the dialogs' mounting and the menu row's open and focus state stay too.

## What keeps the files from growing back

Each move lowers the file's size record in `scripts/gate/edges/size/` (`npm run edges:check -- --shrink`) in
the same commit. The edges check fails when a file grows past its record, so the moved lines cannot come back.
