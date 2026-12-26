# ADR 2088 — Draft ADR: a sheet that changes the photo does not cover it

Decided 2026-12-24 in the editor UI round, under the owner's delegation of design choices. Amends "One backdrop" in
`docs/DESIGN_SYSTEM.md`.

## Context

Every dialog dimmed and blurred the page. Color Range, New Guide and Guides change what is on the photo, and the blur hid
the result: Color Range already drew its match on the photo, where nobody could see it.

## Decision

- A sheet that changes what is on the photo has no scrim and no blur. It stands at the top right of the canvas, 12 px in
  and below the ruler, and is never taller than the canvas. On a canvas under 60rem wide (960 px at the usual text size)
  it stands over the panels instead, so the photo stays in sight; with less than 480 px for both it stays centred
  (amended 2026-12-26).
- It is still a modal dialog: the same focus trap, Escape, arrival and leaving. A press outside the canvas closes it.
- Color Range takes a press or drag on the photo as the choice of color, averaged as the Eyedropper is set to. A press
  on the canvas beside the photo does nothing. Neither changes the document.
- New Guide draws the guides being set on the photo. They are a picture only until Add Guide.
- `src/ui/dialogs/photoSheet.ts` holds the clear backdrop and the placement. Every other dialog keeps the one backdrop.

## Consequences

- What each sheet commits, and the maths behind it, are unchanged.
- The photo cannot be zoomed or panned while a photo sheet is open, as before.
