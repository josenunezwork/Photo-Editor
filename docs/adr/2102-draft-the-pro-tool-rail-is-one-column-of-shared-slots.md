# ADR 2102 — Draft: the Pro tool rail is one column of shared slots

Date: 2026-12-24. Decided by the tool rail lane of UI round 2, under the owner's delegation.

## Decision
- The Pro rail is one column at every window height. It replaces the two-column fit in
  `docs/DESIGN_SYSTEM.md` and `docs/ARCHITECTURE.md`.
- Related tools take turns in one slot (`sharesSlot` in `src/model/toolRegistry.ts`). The slot shows the
  one used last and carries a corner mark. Every tool keeps its id and its shortcut.
- A press held for 250 ms, a press dragged out to the right, a right-click, a press on the corner mark or
  the Right arrow key opens the slot's other tools.
- Pro slots give up height, from 36 px to no less than 24 px on a fine pointer, before the rail scrolls.
- Essentials keeps its tools, order and sizes.

## Consequence
The photo is 36 px wider in Pro. A tool that is not showing in its slot is one press-drag away, or one key.
