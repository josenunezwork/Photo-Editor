# ADR 2050 — Draft ADR: an opening that took a smaller one whole is not surely a gap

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
  opening keeps its pixels. An opening that took nothing in is cleared, as in any photo.
- A photo in doubt is held wherever the old backdrop in those openings would show on the new background: 3 CIELAB or more, a step
  of 9 levels of 255 between light greys. The limit for blank plates, 20, was made for a plate under 1% of the product. Here it
  let whole openings of light grey through on white. The colour is read from the backdrop model at the opening, as the Look's
  tone curves draw it, so grain or lettering in the opening is not taken for backdrop.
- A Method counts this in `background-residual`, in the draft as well as at Keep, as the grey step that shows as strongly. The
  least it reports is over 8, and the Looks the app writes allow 4 or 8, so such a photo is held. A Look saved with a higher
  limit there accepts what its limit says. Prepare has no such limit and holds the size, with the same reason.
- An emptied patch that an earlier step had already read is still judged, as before. It has no pixels to change, but its size
  counts among the bright flecks that decide whether a pale product's small gaps are opened. Skipping it too changes a drawn
  picture that finishes today; a test holds that picture.
- Declared as no change to saved Looks. A photo that finished before takes the same steps to the same bytes and the same
  leftover measure: 13,846 drawn pictures that finish on the old code came out identical. The doubt arises only where the old
  code never came back. Such a photo had no picture, only a batch hold for running out of time, so no saved Look can have been
  proven on one.

## Consequences

- Photos that never came back now finish. On a background like their old one they pass, with their lettering. On any other they
  are held for leftover backdrop, in a Method and in Prepare.
- This is wider than signs. One small hole anywhere is enough: the hole of a letter on a printed label, or of a tag hanging in
  one opening. Then every real opening of that product that took in even a stray speck stays shut, and a rack with a label is
  held on a new colour although a person would have it cleared. A hold is what such a photo got before, after a time-out.
- What still passes: an opening whose old backdrop is less than 3 CIELAB from the new background keeps that faint difference, for
  example 214 grey on 208 grey. A backdrop of 246 is held on white, one of 247 passes.
- Not fixed: lettering without holes, on a photo that finishes today, can still be cleared with its face. And an opening with a
  large object in it can still keep its old backdrop with every check passed. Changing either changes the pixels or holds of
  finished photos, so each needs its own decision.
- A draft of a photo whose old backdrop is 3 to 20 CIELAB from the new one now runs the gap search once more at full size, about
  0.15 s for 12 MP, so it can say what Keep will say.
- This removes one endless loop. It adds no time limit where a worker has none.
