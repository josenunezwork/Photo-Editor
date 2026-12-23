# Draft ADR: a gap that was already taken is not looked for again

Date: 2026-12-22

Status: Draft. Decided by the lane.

## Context

Placing a product on a new background first looks for backdrop seen through gaps in the product. A gap takes in whatever hangs
loose inside it, with every pixel of any smaller gap there. The smaller gap was judged next, and the search for its first
pixel had no end. One ordinary photo, a sheet of number stickers, ran until the batch stopped it, three times. Prepare,
saved Looks, project Methods and Ask's white backgrounds share this code.

## Decision

- The search stops at the end of the patch's box. A patch with nothing left is skipped: its pixels already belong to the
  larger gap and get that gap's verdict.
- An emptied patch that an earlier step had already read is still judged, as before. It has no pixels to change, but its size
  counts among the bright flecks that decide whether a pale product's small gaps are opened. Skipping it too changed a drawn
  picture that finishes today.
- Declared as no change to saved Looks. A photo that finished before takes the same steps to the same bytes: 5,075 drawn
  pictures that finish on the old code came out identical. A photo that did not finish had no picture, only a batch hold for
  running out of time, so no saved Look can have been proven on one.

## Consequences

- Photos that never came back now finish, and can still be held for ordinary reasons.
- This removes one endless loop, not the lack of a time limit: Ask's preparation worker still has none.
