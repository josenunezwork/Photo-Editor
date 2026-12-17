# ADR 0282 — Content-Aware Fill and Smooth Fill finish at full size

## Status

Proposed. Decided by the mb-fill lane on the owner's instruction that a fill must not show. Amends what
[ARCHITECTURE.md](../ARCHITECTURE.md) said of both commands; no earlier ADR covers them.

## Context

Both commands worked on a small copy of the selection and its surround, at most 384 px (Content-Aware) or 256 px
(Smooth) on the long side, and enlarged the answer. On a large photo the result was a soft patch with a hard outline:
fine detail inside it measured 19–43 % of its surround on the first three photos tried. Nothing blended the edge.

## Decision

**Find the structure small, then copy real pixels.** `src/lib/fill/textureFill.ts` completes the hole on a copy small
enough for a patch to see across it, then passes the *places to copy from*, never the picture, to each finer level. The
last level copies one full-size pixel per hole pixel. Enlarging a coarse picture, or averaging patches at full size,
brings the softness back.

**Even out what the copies disagree on.** One smooth correction, the healing brush's membrane solver, closes the step
at the outline and at the joins between copied pieces. It carries only small differences. A large one means another
material meets the hole, and spreading that would cast a shadow inward.

**Take lighting out first, where there is only lighting.** Where nearly all of the outline lies on a smooth surface,
matching sees the texture without its shading. Where an edge crosses the outline this step is skipped, because a smooth
surface across an edge smears it.

**Copy only from what resembles the hole's own surround.** A product elsewhere on a backdrop is not a source for it.

**Smooth Fill keeps its meaning and gains grain.** Colour still flows in from the outline, now at full size, and takes
the surround's grain. A perfectly smooth patch shows on any photo.

**The selection decides what changes.** Every pixel the selection touches is treated as hole, so nothing being removed
is copied back, and then blends in by its own selection strength. The old fill replaced whole pixels above half strength
and ignored the rest of a feather. Alpha never changes. Clear pixels are neither filled nor copied from.

**It runs in a worker of its own**, with progress by quarters. Cancel and Escape end the worker. The document, layer
and live-stroke checks run again after it, before anything is written. The worker file is in the install list, so a
first fill works offline as it did before; that adds 9 kB (compressed) to each install and update.

## What keeps the old fill

`src/lib/patchMatch.ts` and `fillSelectionRegion` are unchanged. The engine's image programs, saved methods and the
agent's reviewed-mask fill call them, and their results must not change without a version of their own. A recipe that
holds a Content-Aware Fill step runs the editor command, so it gives the new result.

## Limits

- It copies; it does not know what things are. Removing an object in front of several meeting surfaces, or part of a
  pile of small objects, still leaves invented or fused shapes.
- A line that crosses a large hole may come out broken when little of it lies outside.
- A shadow or glow that reaches the outline is carried into the hole.
- Smooth Fill on coarse fabric still reads as a smooth patch. That is Content-Aware Fill's work.
