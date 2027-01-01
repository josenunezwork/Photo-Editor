# ADR draft — iPhone photos, Excel lists and SVG drawings go into the Python desk

Decided by the lane that built it, 31 December 2026, on the owner's word that files which shops have must work there. It adds to [the Python desk](draft-pydesk.md).

**Why.** Python in the lock opens JPEG, PNG, WebP and TIFF. Shops have photos from an iPhone, lists in Excel, and logos as SVG. They were left out of a wish or ended in an error.

**What may now happen.**
- Before a run the app makes such a file readable, outside of the lock (`readableFiles` in `desktop/scripts/ask/askReadable.ts`). The two commands, a wish and a program of one's own, each call it once.
- A HEIC is opened by the app's own decoder, whatever the file is called. The program gets it under its own name as upright sRGB pixels in full size, without place, date, camera or any other note.
- Of an Excel file the first sheet that is not hidden becomes a CSV beside its name: `prices.xlsx.csv`, each value as Excel shows it on this Mac, no formula. Hidden rows and columns stay out, for what a shop
  hid, such as what it pays itself, is not to go to a model unseen. In a wish the table goes where a CSV goes, in the same part and after the same question, which names the file.
- An SVG is drawn by the app's own code for logos as often as `cg.open` asks, each time in a hidden window of its own that is gone afterwards (`desktop/scripts/askHarness/svgDrawing.ts`). It counts as a photo of the
  wish, so a small picture of it goes to the model. The file that the program gets has lost its comments, titles, scripts and the notes of drawing programs.
- The person is told a line for each: what was read, and what of it was not.

**What still may not happen.**
- Python in the lock got no new library and no new right.
- The window that draws has no files, no network, no scripts of the drawing and the system's sandbox around it. A picture, style or font from outside is not fetched, in the net or on the disk, and that is told.
- A drawing of more than 200,000 parts, with names that grow into more, over 10,000 pixels long or 25 million large is not drawn. One that takes longer than 15 seconds or more than 2 GB is ended. Each ends in a plain sentence.
- An Excel file is unpacked only as far as it says itself, up to 100 MB a part, and 500,000 cells.

**What was decided on the way.**
- No library was added. `fflate` was there for the zip, and the formats of Excel are read by 200 lines of our own (`excelNumber.ts`). Where one is not followed, a fraction or a rule such as `[>100]`, the number stands plainly and the person is told.
- An article number of 13 digits keeps them all, where a narrow cell shows 4.00638E+12. The comma and the short date are those of this Mac, for Excel does not write them into the file.

**What stays open.** A list with a password and the old `.xls` are refused with a word on what to do. Pictures in cells are not read. A photo that lies inside of an SVG keeps its own notes.
