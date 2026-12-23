# Draft ADR: an opening that took a smaller one whole is not surely a gap

Date: 2026-12-22

Status: Draft. Decided by the lane.

## Context

Placing a product on a new background first looks for backdrop seen through gaps in the product. A gap takes in whatever hangs
loose inside it, with every pixel of any smaller gap there. The smaller gap was judged next, and the search for its first
pixel had no end. One ordinary photo, a sheet of number stickers, ran until the batch stopped it, three times. Prepare,
saved Looks and project Methods share this code. Ask's own backgrounds do not ask for the search.

Ending the search was not enough. The smaller gap is often the hole of a letter: a framed sign, or a sticker with an 8 on it,
whose lettering is too small beside its white face to be recognised as lettering. The face then counted as a gap and was
cleared, lettering and all. Before this change such a photo never came back; with only the search ended it came back blank,
with every check passed.

## Decision

- Each patch's first pixel is remembered when the patch is found, so nothing is searched for.
- A patch whose pixels were all taken before it was read is skipped, and the photo is in doubt: every opening in it that took
  something in may be a printed face. Not only the opening around that patch, because a 1 has no hole and an 8 has. Such an
  opening keeps its pixels and counts as leftover backdrop, as a blank plate that may be a gap already does.
- An emptied patch that an earlier step had already read is still judged, as before. It has no pixels to change, but its size
  counts among the bright flecks that decide whether a pale product's small gaps are opened. Skipping it too changes a drawn
  picture that finishes today; a test holds that picture.
- Declared as no change to saved Looks. A photo that finished before takes the same steps to the same bytes and the same
  leftover measure: 6,854 drawn pictures that finish on the old code came out identical. The doubt arises only where the old
  code never came back. Such a photo had no picture, only a batch hold for running out of time, so no saved Look can have been
  proven on one. It is now held for leftover backdrop, or comes out with its openings as they were in the photo.

## Consequences

- Photos that never came back now finish. In a Method, on a background that plainly differs from the old one, they are held
  for leftover backdrop. On white, and on a tint so near the old backdrop that a person would hardly see it, they pass.
- A real gap with a holed tag in it is treated the same way. In a Method it is held, or on a near tint keeps the old
  backdrop's colour in the gap.
- Prepare does not read the leftover measure, here or for blank plates. On a dark background it delivers such a gap with the
  old backdrop still in it. A gap left as it was is a smaller fault than a sign without its words.
- Not fixed: lettering without holes, on a photo that finishes today, can still be cleared with its face. Changing that
  changes the pixels of finished photos, so it needs its own decision.
- This removes one endless loop. It adds no time limit where a worker has none.
