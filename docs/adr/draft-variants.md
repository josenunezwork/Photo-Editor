# Many finished files come from one layered file by code, and each one is checked

Decided by the lane `variants`, 30 December 2026, on the owner's page of that day: many variants from one layered file, exact and nearly free.

**Before.** Changed words of a layered file were drawn only when the text had one style and one line. A shadow, a stroke or an
adjustment layer anywhere meant no finished picture at all. Every wish for "one for each row" was a loop the model wrote by hand.

**Now.** One command, `variants(pattern, list, {put, name, sizes, as})`:
- It finds which column of the list fills which layer, by names, by the pattern's own words standing in the list, and by what is in the column.
- Words keep their font, size, color, spacing and effects. Words that are too long get smaller, to 60 % at the least, or a second line,
  and what stands below moves down. Photos fill their frame with the whole thing in it where that can be known.
- `sizes` lays the design out anew: the ground fills the page, the product and the words stand below or beside each other.
- Code checks each file: letters against the list, edges, plates, layers that lie on each other, a frame that is not filled. A file with a
  fault is named and not saved.
- Out come a layered file and a flat picture for each row, and one overview.

**The finished picture** is the one stored in the file; only the changed places are drawn anew. Words are first drawn as they were
and compared with the pixels in the file: where the two are not alike, the kit does not draw the new ones and says why.

**What the model sees.** The pattern once, and of each file only what differs, enlarged and numbered. A set of several sizes is shown
whole, because a cut-out among whole pictures was taken for a picture with something missing. It may ask for up to three large (`LARGE 3 17`); that
counts as one of its programs, so nobody is asked more often than the card says.

**One sample first?** The owner's page asked for one sample before the rest. Code makes 20 files in 15 seconds and nothing is saved before
the person says Keep, so all are shown at once, with the overview and what went where. `only: 1` makes a single one.

**Colors of other profiles.** What a program sees of a file in Adobe RGB or Display P3 is sRGB now, and goes back into the file in the
file's own numbers. Before, the bare numbers were saved as if they were sRGB.

**What still may not.** Nothing is sent that was not sent before, nothing is bought, nothing is on by default. Bevel, satin, patterns and most
adjustment layers are refused by name. A smart object that gets a new photo becomes a plain picture.

**Open.** No file written by Photoshop itself could be tried; every check of the drawing is against files written by our own library and
against the browser's shadows and strokes. Whether a frame cuts into a thing on a busy ground cannot be told by code: such files are named.
