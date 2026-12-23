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
  The band of a few pixels beside the outline, firm shadows and shaded gaps stay as the backdrop's cleaning left them:
  they show backdrop, and in the photo's own tone they read as a gray rim on white.
- An area that may be product or backdrop is not repaired. When such areas cover more than 0.3% of the photo, a person is
  asked to look. On 305 real photos 21 that passed now ask, and 11 of those looked fine by eye. The share stays: a photo
  with a visible blocky patch in glass sits at 0.35%, below nearly all of the 11, so no other share parts them.
- With `--keep-tone` the whole product keeps its tone, exactly, past a band of a few pixels at its edge that blends into
  the cleaned backdrop. The band is narrower than the default's: a wider one moved solid product, against what the manual
  promises, and a narrower one brought the gray rim back. `corrected-fully` then means that no pixel inside the product's
  outline moved, past a blend of two pixels at its edge. Otherwise, and on every backdrop darker than 250, a person is
  asked to look, because a pale rim cannot be told from the backdrop beside it.
- Planning the frame again reuses the first painting, and repaints only the rim that depends on the frame.

## Consequences

`CONSISTENCY_PHOTO_RULES` changes once, so the next plain run makes earlier outputs again. Some photos that passed
now ask for a look, about half of them without a fault. A white product whose edge fades into the backdrop, and the last few
pixels of a pale product, can still be lightened. With `--keep-tone` a shaded gap may stay gray; the damage check then
holds the photo.
