# ADR 2106 — Draft ADR — The canvas is resized on the photo

Decided 2026-12-24 in the fourth interface round, under the owner's delegation of design choices. Amends ADR 2088 for
Canvas Size only.

- Canvas Size stands over the panels, as the filter sheets do (ADR 2101). While it is open the view moves so that the
  photo and its new frame are clear of it with room round them; the wheel still zooms. Closing puts the view back.
  Applying keeps the photo where it was on screen.
- The edges and corners of the new canvas can be pulled. A pull only fills in the dialog: no History, no document change.
- A canvas change is a size and an anchor, as before. So opposite sides change by the same amount or one of them not at
  all, and an edge that could only move by breaking that has no grip.
- New Canvas remembers the last five sizes used, on this device only (`gimpshop.recentCanvasSizes.v1`).
