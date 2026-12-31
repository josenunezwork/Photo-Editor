# ADR 2280 — Variants give a picture for each row, and a layered file only when asked

Decided by the lead, 31 December 2026. It changes the default of
[ADR 2262](2262-many-finished-files-come-from-one-layered-file-by-code-and.md), for programs in the closed box.

**What may now happen.**
- `variants` gives a `.jpg` for each row and size. A layered file for each comes when the program says so: `as: ['psd', 'jpg']`. Before, both came, and
  500 rows were more results than one program may give.
- A long list goes over several boxes, 100 variants a program. Names, and which column goes to which layer, are reckoned from the whole list in every
  box, so each file is the one that a single program would have given, byte for byte.
- Rows that name the same photo are made one after the other, so a photo is read once.
- A file whose row, pattern, size, name and photos are unchanged can be known by its key: one changed price makes one file anew.

**What still may not happen.**
- No row disappears without a word. A row that cannot be set is left out and named with why. A list too long for one program is refused before the first
  file, with how many rows fit.
- Two rows may not give the same file name. They are refused before the first file, and both are named.
- A named layer that no row fills makes the check fail.
- A logo inside a layered file is said to be not checked.

**What was measured.** 100 rows in three sizes gave 287 of 300 pictures in 17 seconds, about 58 milliseconds each. The other 13 had titles too long for
their size and were named. A row with a photo in a frame went from 488 to 71 milliseconds where the photo had been seen before.

**Not proven.** The guide of front 3 still speaks of both files for each row in one place, while `variants` gives only the picture without `as`.
