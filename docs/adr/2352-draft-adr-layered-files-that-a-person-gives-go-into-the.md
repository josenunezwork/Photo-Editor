# ADR 2352 — Draft ADR — Layered files that a person gives go into the Python desk

Decided by the lane that built it, 1 January 2027, on the order of its lead. It adds to [what else goes into the desk](2306-iphone-photos-excel-lists-and-svg-drawings-go-into-the.md).

**Why.** `cg.layered` and `cg.variants` change a layered file, but one that a person gave to `npm run ask -- python --say` was left out.

**What may now happen.**
- A .psd or .psb counts as one of the eight photos of a wish. The program gets a copy of it under its name.
- After the one question, which names it, these go to the model: a small picture of the finished picture in the file, and a list of its layers from the top, with their names, kinds, places and the beginning of their words. The list ends at 7,000 letters for all files together (2,000 for one of them at least) and says how many layers it does not tell.
- What the program reads in the file and prints goes along as with a photo. The look at the result gets the picture and not the list.

**What still may not happen.**
- The notes on the file (place, date, names, camera, the small preview) are taken out of the copy before (`desktop/scripts/pydesk/layeredFile.ts`). A smart object holds a whole file with notes of its own, and those stay: where a file has one, the question says so.
- The person's own file is never written to.
- A file of more than 480 MB or 64 million pixels, or one that is not whole, is left out, and the person is told why. These are the limits that `cg.layered` and the writer of results had already.
