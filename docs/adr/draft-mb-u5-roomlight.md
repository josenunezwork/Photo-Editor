# ADR draft — Shadows-Highlights goes by an area that stops at strong edges

Status: draft. The integrator numbers it. Decided by the lane (product decisions are delegated).

## Context

A dark room with a bright window is the photo this tool is for, and there it left a wide dark cloud on the wall round
the window. The tool decides what is shadow by the lightness of a plain blur, as GEGL does. Near the window that blur
holds the window's light, so the wall counts as light and is not lifted. A larger Radius only widens the cloud.

## Decision

- What counts as shadow or highlight is the lightness of the area round a pixel, taken only from what is about as light
  as the pixel's own surroundings (`src/engine/ops/areaLightness.ts`, on the graphics card
  `src/engine/shaders/ops/areaLightness.ts`). It is a bilateral grid at eight fixed levels of lightness (Chen, Paris and
  Durand 2007; Yang, Tan and Ahuja 2009), read at the lightness of the close surroundings (a small guided filter, He, Sun
  and Tang 2010), so that texture keeps its contrast. Where nothing near differs much, it equals the plain blur.
- The correction itself, the sliders and their ranges stay GEGL's (`GIMP_ALGORITHMS.md` §2). Only the mask changes.
- The area is worked out once per photo and radius and kept, as the blur was; a drag of Shadows or Highlights costs the
  same as before.
- Blocks and cells are a share of the radius and are counted from the whole picture's corner. A smaller preview, a cropped
  window and the export therefore agree.
- New adjustments carry the hidden setting `stopsAtEdges: 1`, by the rules of
  [0286](0286-adr-draft-sharpen-and-clarity-draw-no-coloured-or-dark.md). A saved one without it keeps every pixel.
- The plain blur still serves radii finer than the grid (under 2 to 5 pixels, by the photo's size) and graphics cards
  without float targets.

## Tried and left

- Looking the area up from the small grid in the correction itself: a step of a slider drag then cost 1.1 ms on the
  graphics card instead of 0.7 ms. The area is written out once at full size instead.

## Evidence

- The wall beside the window at Shadows 74 %, lift in L* in eight bands outward from the frame. Above it: before
  0.0 0.0 0.0 0.7 2.6 5.0 7.2 8.9, now 6.7 8.0 8.7 9.3 9.7 10.0 10.3 10.5.
- Ten photos at 25, 50 and 100 %, away from strong edges, difference in L* (mean): 0.01–0.04, 0.06–0.16, 0.44–1.02.
- 24 MP on the graphics card, first draw at the normal radius: 3.4 ms before, 2.4 ms now; the worst radius (60 px) 3.5 and
  4.4 ms. A step of a slider drag: 0.8 ms for both.
- A window of the photo differs from the whole by at most 0.09 of 255; the export does not differ.

## Consequences

- Dark things right beside light ones now get the full effect. With both sliders at 100 %, hair in front of a bright wall
  is lifted strongly and a bright horizon turns dark.
- A faint, narrow shade is left right beside the frame.
- Every renderer needs the rule. `src/engine/ops/areaLevels.ts` holds it for the processor. The worker and command-line
  renderer (`layerProgramAdjustments.ts`) must read it there, or a new adjustment looks different there than in the
  editor.
