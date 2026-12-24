# ADR 2105 — The giant canvas and menu files are split into named parts

Decided by the owner, 24 December 2026. Amends ADR 0068 (`docs/adr/0068-deliberate-largeness.md`), which said
`useCanvasInteraction.ts`, `CanvasView.tsx` and `MenuBar.tsx` work better big.

## Why

In the owner's words: "these files force one lane at a time. The goal is that two lanes can work in the canvas
or the menus at once, and that each part has a name a reader would guess."

ADR 0068's binding forces still hold for the code that stays: the press, move and release chain, the effect
order and the menu memo are statement-order semantics and are not cut. What is moved out is code at module
level, with no hook, ref or effect of its own, that only the file's coordinator calls.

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

## The other two files

`CanvasView.tsx` and `MenuBar.tsx` are split the same way, each after its own seam check names its parts and
the order.

## What keeps the files from growing back

Each move lowers the file's size record in `scripts/gate/edges/size/` (`npm run edges:check -- --shrink`) in
the same commit. The edges check fails when a file grows past its record, so the moved lines cannot come back.
