# ADR 2119 — A person arranges the Pro panels, and the column plans their heights

Status: accepted, 24 December 2026, decided under the owner's delegation of product decisions. Replaces the panel sizing
of [ADR 0110](0110-pro-dock-layer-room.md): its share for Inspector, its cap of six layer rows and its 80% ceiling.

ADR 0110 sized two fixed panels. Panels can now stand in any order, be hidden or be folded, so no rule may depend on
which panel stands above which.

- **Arranging.** In Pro, dragging a panel's header, or Option+Up and Option+Down on it, moves the panel. Hide takes it
  out of the dock, and Window > Panels brings it back, open, where it was. A command that needs a hidden panel shows it.
  Folded panels share one row of glyphs at the foot.
- **Heights** (`src/lib/shell/panelColumnPlan.ts`). Every open panel first gets the least it is useful at: three whole
  rows for Layers, less if the photo has fewer. The panel just opened then gets its comfortable height, then the others,
  then Layers up to five rows, then Adjust. In a tall column Layers grows to eight rows. Adjust takes what is left.
- **Too little room.** When a panel is opened and the column is short, the lowest open panel other than Layers and Adjust
  folds. Those two are folded only by hand. If it still does not fit, the column scrolls.
- **The divider** stands above whichever of Layers and Adjust comes second. A divider the person placed still wins, as in
  ADR 0110, but never pushes a panel under its least height.
- **What is stored** only grew: the panel order and the hidden panels, on this device. Reset Panels clears both.
  Essentials, the document and History are unchanged.
