# ADR 2086 — Draft ADR: Crop starts its frame when it is picked

Date: 2026-12-24. Decided in the editor UI round on the owner's direction ("every editor tool should look better, feel more alive, be more efficient").

## Context

Picking Crop drew nothing to grab. The person had to know to drag on the photo or to press "Start from: Whole photo". After Apply the uncropped photo showed for a few frames, which read as "my crop was lost".

## Decision

- Picking Crop puts its frame round the whole photo at once, or round as much as the ratio allows. No notice, no focus move, no History step.
- That frame is not an unfinished edit until the person changes it. Save, Rotate, tab switches and Delete work as if it were not there, and Undo goes to the last edit (`cropFrameAtRest`).
- The untouched frame never fades the zoom bar, even where a grip's reach touches it. The bar steps aside only once the box is dragged or changed.
- A drag inside a frame round the whole photo draws a new box, because there is nothing to move. The pointer says so.
- Escape, Cancel and the new Reset button put the starting frame back. Enter on a frame round the whole photo does nothing. With a ratio chosen, the frame is smaller than the photo and Enter applies it.
- After Apply the shaded box stays until the cropped photo replaces it in the same paint, the view glides to the result, and a fresh frame starts when the photo lands. If nothing was cropped, the box stays.
- "Start from: Whole photo / Selection" becomes "Frame: Reset / From selection".

## Consequences

- What Apply writes is unchanged: one History step, the same crop.
- Code that asks whether a canvas edit is in progress must treat a frame at rest as none.
