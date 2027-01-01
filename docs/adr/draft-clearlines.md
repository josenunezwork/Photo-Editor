# ADR draft — The joints and fine lines of the ground are read at the rim of a large filled place at full size

Decided by the lane that built it, 1 January 2027. It adds to [what the desk calls a fine place](2323-the-python-desk-clears-a-thing-off-uneven-ground-as-the-app.md)
and to the looks of `draft-clearwall.md`, `draft-clearmore.md` and `draft-clearsky.md`.

**Why.** The fill model sees a place on a picture of 512 pixels, so a thing 2,700 pixels long on a photo of 48 megapixels is drawn ten times smaller than it is. A joint 5 pixels wide cannot be drawn so: it comes back 20 pixels wide, pale and reddish, with a step where it meets the true one. All looks at a filled
place work on a small copy, too, of 1,000 to 1,400 pixels, so none of them saw it, and the worse of two fillings was given.

**What may now happen.**
- `cg.check.fill`, and with it `cg.clear`, reads the joints and other fine lines that come up to a place of 600 pixels and more, at the photo's own size (`desktop/python/cg/check/_lines.py`). Each line is read along its own way in three bands of 24 pixels: in the place, right outside of it, and farther out. What it
  differs by in the place, in place, width or color, is held against what it differs by itself farther out. From six lines on, and where they differ on the mean by three tenths of themselves more than farther out, it is told: "Joints or other fine lines of the ground are of another width, color or place in the filled place".
- It counts as one fault there and as two at most, so of two fillings the one whose lines go on is given, whoever drew it. Where a long edge was told that breaks off, that is one thing seen twice, and only the stronger of the two counts (`desktop/python/cg/selfcheck.py`).

**What still may not happen.** No fixed size from which on the fill model is not asked: on real photos it draws the better rim at any size that was tried. Nobody is asked, nothing is fetched or paid.

**What was measured.**
- **Nothing told where nobody filled.** None of 264 places on 22 real photos, and none of 264 on the same photos made twice as large with fresh grain. 74 and 109 of them have six lines or more; the most that these differ there is 0.28 and 0.29, and the usual is 0.05.
- **On the photo it was made for**, 48 megapixels, with and without a shadow beside the thing: the single view of the fill model differs by 0.57 both times and is told. The app's own chain, which draws a large place with the same model in several nearer views, differs by 0.13 both times and is given now.
  Without the shadow nothing of the thing is to be seen any more, and the place is rightly called fine.
- **On 28 large things on 14 real photos**, 600 to 2,500 pixels long, the true ground is never told, the app's filling on four and the model's on two, wood both, where at full size the joints are cut. The model's lines are the nearer ones, or as near, in all but one, where neither is told. So no choice is turned there.
- **On the 15 gaps of the first trial**, where two judges who did not know which was which liked the model's filling better each time, its lines are the nearer ones each time, too. The app's is told on four, the model's on none.
- **Time.** 0.12 to 0.17 seconds for a filling at 48 megapixels, nothing for a place under 600 pixels.

**What stays.** One joint of several that breaks is not told, for on real ground one line in ten ends by itself. Lines are read at the rim only: a joint that goes in rightly and has a step in the middle of the place is not seen by this look. On wood neither filling holds the joints at full size;
to carry the photo's own line across the place is a work of its own.
