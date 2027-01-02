# ADR draft — A cleared place is looked at once, and a broken part of a tool is recorded

Decided by the lane that built it, 1 January 2027. It adds to [what the desk calls a fine place](2323-the-python-desk-clears-a-thing-off-uneven-ground-as-the-app.md)
and to `draft-clearonce.md`. It changes no look and no limit.

**Why.** Every check read the whole photo again for every filling of a place. Also, when a part of a tool broke off and the tool answered without it, the cell went on with its next way and nobody heard that the app's own chain had failed.

**What may now happen.**
- What is true of the photo and the mask alone is worked out once for all fillings of a place, and of each filling no more is made small than the looks read (`desktop/python/cg/check/_cleared.py`).
- Where a part of a tool breaks off and the tool can answer without it, the record of the desk names the error (`broke`), and the answer is not kept (`desktop/scripts/pydesk/pyDesk.ts`). Before, `cg.clear` went on with its next way, and nobody heard that the app's own chain had failed.

**What still may not happen.** Nothing outside the place, its soft rim and its shadow changes. Nobody is asked, nothing is fetched or paid. A cell hears nothing of a part that broke off but what the next way gives, for the error is the app's and not the program's.
