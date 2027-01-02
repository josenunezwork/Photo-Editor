# ADR draft — A small place in a large photo is cleared in its surroundings, and a place is looked at once

Decided by the lane that built it, 1 January 2027. It adds to [what the desk calls a fine place](2323-the-python-desk-clears-a-thing-off-uneven-ground-as-the-app.md)
and to `draft-clearonce.md`. It changes no look and no limit.

**Why.** Clearing a speck from a photo of 48 megapixels took as long as clearing a chair: the whole photo went to the app and back for every way that was tried, and every check read all of it again for every filling. The app also holds its fillings against each other on a copy of 1400 pixels, where a small place in a large photo is only a few spots.

**What may now happen.**
- `cg.clear` cuts out the part of the photo that has to do with the place, clears it there as if it were a photo by itself, and lays it back (`desktop/python/cg/clearing.py`). That part is twice the length of the place on every side and 700 pixels at least. It is taken only where it is less than half of the photo; otherwise the whole photo is used, as before.
- All that is said of a filling names its places in the photo, not in the part.
- What is true of the photo and the mask alone is worked out once for all fillings of a place, and of each filling no more is made small than the looks read (`desktop/python/cg/check/_cleared.py`).
- Where a part of a tool breaks off and the tool can answer without it, the record of the desk names the error (`broke`), and the answer is not kept (`desktop/scripts/pydesk/pyDesk.ts`). Before, `cg.clear` went on with its next way, and nobody heard that the app's own chain had failed.

**What still may not happen.** Nothing outside the place, its soft rim and its shadow changes. Nobody is asked, nothing is fetched or paid. A cell hears nothing of a part that broke off but what the next way gives, for the error is the app's and not the program's.
