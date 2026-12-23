# Whitening the backdrop leaves the product alone

- Status: proposed
- Date: 2026-12-22

## Context

`catalogue:consistency` and `catalogue:fix` divide a photo by its backdrop's light, so the backdrop turns white. Parts of
the product with the backdrop's color were divided as well: on 43 of 133 whitened photos of three real sets, product
pixels moved by more than 4 steps, up to 90. White lettering, labels, cream cloth and glass went lighter.

## Decision

- Everything is product unless the backdrop reaches it from the photo's border over smooth steps. An enclosed area counts
  as an opening only when it holds the backdrop's color, or an even shade of it.
- A firm cast shadow turns gradually from the cleaned backdrop to the photo's own tone at the product.
- By default, only areas with damage well inside the product get their own tone back. A photo without any keeps every byte.
- With `--keep-tone` the whole product keeps its tone. `corrected-fully` then means that no pixel inside the product's
  outline moved, past a blend of two pixels at its edge. Otherwise, and on every backdrop darker than 250, a person is
  asked to look, because a pale rim cannot be told from the backdrop beside it.
- Where the outline is unsure, the backdrop stays gray rather than the product going white. The damage check may hold it.
- Planning the frame again reuses the first painting, and repaints only the rim that depends on the frame.

## Consequences

`CONSISTENCY_PHOTO_RULES` changes once, so the next plain run makes earlier outputs again. Some photos that passed with a
lightened product are now held for a gray gap or a gray rim. A white product whose edge fades into a near-white backdrop
can still be lightened; the damage check holds such photos.
