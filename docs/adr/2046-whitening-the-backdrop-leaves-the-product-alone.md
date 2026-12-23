# ADR 2046 — Whitening the backdrop leaves the product alone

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
- One darker opening with most of the damage, up to 1% of the photo, is a gap, as between two legs, and stays white.
- An area that may be product or backdrop is not repaired. When more than 0.2% of the photo lies in such areas and was
  lightened by more than 10 steps, a person is asked to look. Counting every lift over 4 steps asked for too many photos:
  15 of 57 that had passed in a fresh set of 73, most without a visible fault. Now 9 of those 57 ask, and 16 of
  106 in the three sets above.
- With `--keep-tone` the whole product keeps its tone, exactly, past a band of a few pixels at its edge that blends into
  the cleaned backdrop. The band is narrower than the default's: a wider one moved solid product, against what the manual
  promises, and a narrower one brought the gray rim back. `corrected-fully` then means that no pixel inside the product's
  outline moved, past a blend of two pixels at its edge. Otherwise, and on every backdrop darker than 250, a person is
  asked to look, because a pale rim cannot be told from the backdrop beside it.
- Planning the frame again reuses the first painting, and repaints only the rim that depends on the frame.

## Consequences

`CONSISTENCY_PHOTO_RULES` changes once, so the next plain run makes earlier outputs again. Some photos that passed
now ask for a look, several of them without a visible fault. A white product whose edge fades into the backdrop, and the last few
pixels of a pale product, can still be lightened. With `--keep-tone` a shaded gap may stay gray; the damage check then
holds the photo.

Known limits:

- With `--keep-tone`, a flat enclosed part in the backdrop's own gray, or up to about 12 even steps darker, is taken for an
  opening and whitened, where the version before kept it: a panel of 213 on a backdrop of 225 became 242. Accepted, because
  such a photo is always `corrected-partly` with the reason, and the manual says so.
- By default, parts taken for an opening, a shadow or the backdrop itself are lightened without a word, as before: that
  same panel, or a gray base of 185 on 225, which went 22 steps lighter on 8.3% of the photo.
- One gray label under 1% of the photo is taken for a gap and stays lightened.
- A pass is not a promise. People who looked at every pass still found a few with a fault; the version before delivered
  those too.
