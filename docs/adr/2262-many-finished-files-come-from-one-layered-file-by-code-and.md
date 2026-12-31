# ADR 2262 — Many finished files come from one layered file by code, and each one is checked

Decided by the lane `variants`, 30 December 2026, on the owner's page of that day: many variants from one layered file, exact and nearly free.

**Before.** Changed words of a layered file were drawn only when the text had one style and one line. A shadow, a stroke or an
adjustment layer anywhere meant no finished picture at all. Every wish for "one for each row" was a loop the model wrote by hand.

**Now.** One command, `variants(pattern, list, {put, name, sizes, as})`:
- It finds which column of the list fills which layer, by names, by the pattern's own words standing in the list, and by what is in the column.
- Words keep their font, size, color, spacing and effects. Words that are too long get smaller, to 60 % at the least, or a second line,
  and what stands below moves down. Photos fill their frame with the whole thing in it where that can be known.
- `sizes` lays the design out anew: the ground fills the page, the product and the words stand below or beside each other, words that stood
  above and below the product stay so or stand together beside it, and a logo stays in its corner. A table or a list of hours stays one block.
  A size is refused by name, and the others are made, when its letters would be under 6 pixels, something would run over the edge, or layers
  would lie on each other that did not before. Letters under 10 pixels are told.
- An empty cell takes the words and their lone button away and says so; a column that a row does not have leaves the layer alone. An empty photo
  or color is a fault, for the pattern's own would stay.
- Photos or colors of the list that went to no layer are the first thing that is said.
- A photo with a ground goes into a frame. Where a thing without ground belongs, it is cut out, its hard shadow taken off, or refused when thing
  and ground are too alike. The app's own cutter is not asked: it may cost money, and one list could ask it a hundred times.
- Code checks each file: letters against the list, edges, plates, layers that lie on each other, a frame that is not filled. A file with a
  fault is named and not saved. Told, and saved: a frame that cuts into the thing, a photo much too small, words that hardly stand out
  from their ground, a thing that was cut out here.
- Out come a layered file and a flat picture for each row, and one overview.

**The finished picture** is the one stored in the file; only the changed places are drawn anew. Words are first drawn as they were
and compared with the pixels in the file: where the two are not alike, the kit does not draw the new ones and says why.

**From a flat picture.** `layered(photo, {words})` makes the pattern where only a finished .jpg is left: the model reads the words and gives their boxes, code
finds ground, product, plates, font and color, and compares the result with the picture. A font that is not on this Mac stays a picture, and a product on
uneven ground stays in the photo; both are said.

**What the model sees.** The pattern once, and of each file only what differs, enlarged and numbered. A set of several sizes is shown
whole, because a cut-out among whole pictures was taken for a picture with something missing. It may ask for up to three large (`LARGE 3 17`); that
counts as one of its programs, so nobody is asked more often than the card says. Cells are 320 pixels: on 40 variants with 8 planted faults Haiku found, in one
reading each, 11, 12 and 13 of 16 at 224, 320 and 448, for about 3,300, 5,700 and 10,200 tokens, and at 448 it also named five good ones. Pieces found 7 of 8 where whole
pictures found 5 or 6. No size found all, so what code can know (cut off, stretched, too pale, lying on something) is code's work and not the model's.

**One sample first?** The owner's page asked for one sample before the rest. Code makes 20 files in 15 seconds and nothing is saved before
the person says Keep, so all are shown at once, with the overview and what went where. `only: 1` makes a single one.

**Colors of other profiles.** What a program sees of a file in Adobe RGB or Display P3 is sRGB now, and goes back into the file in the
file's own numbers. Before, the bare numbers were saved as if they were sRGB.

**What still may not.** Nothing is sent that was not sent before, nothing is bought, nothing is on by default. Bevel, satin, patterns and most
adjustment layers are refused by name. A smart object that gets a new photo becomes a plain picture.

**Open.** No file written by Photoshop itself could be tried; every check of the drawing is against files written by our own library and
against the browser's shadows and strokes. Whether a frame cuts into a thing on a busy ground cannot be told by code: such files are named.
