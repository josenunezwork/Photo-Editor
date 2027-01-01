# ADR 2345 — Draft ADR: A wide card made here puts its product beside its words

- Status: accepted
- Date: 2027-01-01

## Context

`ask cards --sizes` lays one card file out in other sizes. It keeps the order of the file: product above, words below. In a size much wider than high that can give a small product and two empty halves. A person's layered file says how its maker wants it. A card that a line makes from nothing was only ever drawn in one size, and says nothing about the others.

## Decision

- From 1.2 times as wide as high, a file that was made from nothing here gets the product over the full height at one side, and the words in a column beside it, both in the middle of the height. Everything else keeps the layout of its file.
- A file says itself that it was made here: `newFile` leaves four bytes in it (`kit/madeHere.ts`), a check number of its size and of the places of its layers. When somebody moves, adds or resizes a layer, the number no longer fits, and the file counts as theirs. Four bytes, because longer parts that nobody knows are blanked before a program reads a file, and that guard stays as it is.
- Each thing is as large as its margin in that place lets it: at most 0.8 of the width and 0.82 of the height. So a flat tray is as wide as a mug, and no photo with much ground around it makes a small product.
- Letters have one size for each size of card. A long name takes up to three lines before that size goes down. A name that does not fit in three lines at the usual size is set smaller alone, down to 30 %, and the run says so: one endless word makes no other card smaller.
- A price alone in its row is at least nine tenths as large as the name where the longest price leaves room for it. Name and price are one block, whose middle is that of the product.
- Marks in the corners take height from the product only in their own columns. A file whose words stood beside the product already keeps its sides, and up to 0.54 of the width for its product.
- A new shadow is never deeper than half the height of the thing in its column. Seen from above, a flat thing's depth is part of its height; without that bound the shadow of a plate showed above the plate.
- A photo without a ground is measured on white, in the table of a set too, as the Python tools do. Rows kept from before are measured anew.

## Consequences

Card files made by an older version, or by a Python program, carry no mark and keep the old layout. So does one whose words were changed by hand in another program, as soon as their layer got another size.
