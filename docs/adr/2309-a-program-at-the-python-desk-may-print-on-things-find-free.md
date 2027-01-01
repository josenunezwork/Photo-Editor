# ADR 2309 — A program at the Python desk may print on things, find free room, set paragraphs and ready-made lettering, and give a new surface the old light

Decided by the lane that built it, 31 December 2026. It adds to [the tools of the Python desk](2315-a-program-at-the-python-desk-may-call-the-app-s-tools-for.md), holds to their form, and has the same reach: no part of the app starts it.

**Why.** Numpy and OpenCV lay a picture on a picture. They do not know how a logo follows a mug, where words are in nobody's way, how a line breaks, or what of a cloth is its color and what is the light on it.
Ask's kit does, and a Python program could not reach it.

**What may now happen.** Behind each function stands the kit's own over the bridge, or a twin in Python where that is simpler and gives the same.

| `cg` | What it does | What stands behind it |
|---|---|---|
| `print_on` | a logo or words on a flat face, on cloth or round a body, in its light, folds and grain | the kit's `printOn`; for its curves and its light there is no short way in Python |
| `free_room` | the calmest places of a size, best first, each with why, and never on what is kept | Python: the kit gives one place, and here a program wants several to choose from |
| `paragraph`, `text_size` | words in lines to a width, or as large as they fit into a room; and their size beforehand | the kit's letters and its measure, asked line by line; the lines are stacked in Python, for a file needs to know them |
| `plate` | words on a plate, in a pill, or on a round badge | the letters are the kit's, the plate is painted in Python, so that the two can be two layers |
| `text_on_arc` | words round a circle | the kit's `textOnArc` |
| `write_on` | a title, caption, badge, price, tag or strip that finds its size, place, color and contrast on the photo | the kit's `write` |
| `sticker` | a cut-out thing with an even rim | the kit's `outline` |
| `shading_of` | the light alone on a surface | the kit's `shadingOf` |
| `apply_shading` | that light on a new cloth, pattern or color, laid back in the photo if asked | Python: a multiplication, and a rim without the old color, which the kit does not have |

The letters of all of them come from the one closed box that `cg.text` opens. It runs programs of ours alone; the words of a cell go into it as a quoted value.

**Words that stay text.** In a layered file a paragraph is one text with its lines, its alignment and the gap between them. Words on a plate are a group of the plate and the text. An arc and the ready-made lettering go in as pictures,
and the cell is told. Several lines are written into the file with the alignment they were set with. It was guessed from their place before: a paragraph set to the left, with as much room on both its sides, came out centered.

**What still may not happen.**
- Nothing changes outside the face of a print, outside the mask of a new surface, or beside the words that were written.
- A face that is not where the call says is refused. A print over an edge, a zip or lettering, or in the color of the thing, is made, and `.ok` is False with the reason; `anyway=True` says that it is meant so. At first such a print was
  refused, too, and the program had nothing to look at.
- Where no place is free, `cg.NothingFound` says so, and `free_room` says how large a free place there is.
- No new piece of design was invented: there is what the kit has.

**What the tools find in their own work,** in the form of the other tools, on the seven sample photos:

| Tool | Checks | Spoke up |
|---|---|---|
| `print_on` | what the kit doubts, and `print_place` | 0 of 36: three marks in three sizes on four things |
| `apply_shading`, laid back | `rim` of a mask that is no cut-out, as a doubt | 0 of 14: two colors on each photo |
| `write_on` | what the kit doubts, as a doubt | 0 of 35: five kinds on each photo |
| `sticker` | the old ground on the rim, for a cut-out made by hand | 0 of 7; made by hand 4 of 7 |

The lane looked at all that nothing was said of. The prints and the lettering were good. Of the new surfaces two had a scrap of a few pixels where the mask is frayed, on the edge of the lampshade and of the vase; the backpack and the shoe
took their leather and half of the sole along, as the masks have them.

**What was measured.**
- The light of a print of one color goes with the light of the photo under it: 0.98 on the mug and 1.00 on the cloth of the backpack (correlation of the lightness in Lab).
- That of a new red surface goes with the old one by 0.91 to 1.00 on six photos. On the shoe it is 0.63, for its white sole is color and not light; on its red knit alone it is 0.99.
- The first place of `free_room` is that of the kit in 224 of 224 cases on the sample photos. Paragraphs are the kit's to the pixel in 6 of 6, plates in 5 of 5 wherever anything is painted, and light laid on a color on 3 of 3.
- Seconds on one Mac, the first call and the same call again:

| | 2 megapixels | 12 megapixels |
|---|---|---|
| `print_on` | 0.20, then 0.05 | 0.82, then 0.18 |
| `free_room`, not kept | 0.02 | 0.03 |
| `paragraph`; as large as it fits | 0.28; 0.40, then under 0.01 | 0.34; 0.98, then 0.01 |
| `text_size` | 0.23, then under 0.01 | 0.23, then under 0.01 |
| `text_on_arc` | 0.26, then under 0.01 | 0.37, then 0.01 |
| `plate` | 0.24, then under 0.01 | 0.26, then 0.01 |
| `write_on` | 0.36, then 0.01 | 0.68, then 0.05 |
| `sticker` | 0.10, then 0.01 | 0.48, then 0.06 |
| `shading_of` | 0.15, then 0.02 | 0.34, then 0.07 |
| `apply_shading`; laid back, neither kept | 0.05; 0.09 | 0.30; 0.52 |

The 12 megapixels are a sample photo made larger. The first word of a desk takes about 2 s more, for the box to open.

**Known and left open.**
- A light cloth in strong light had a thin bright line, like a crack, where the light on it is just the usual one: those pixels alone were left out when it is held under white. It is mended in `cg.apply_shading`; the kit's own `relit`,
  from which it came, still draws it.
- A pattern is not bent along the thing. On a flat front it looks right; round a body it has to be warped first.
- A label with its own ground is printed like ink: ribs and speckles of the thing show through it a little. A paper label that covers them is not made.
- `cg.lay` sets a thing by its box, which begins at half covered pixels, and `doc.add` by the corner of the picture. The same words at the same place lie a pixel apart in the two.
- Of the kit's pieces these are not reached: lines from a name to a part, sizes with arrows, contact sheets, and words behind a thing.
- The desk's guide is at its limit of letters. Without these ten functions it tells each of the other 16 in a sentence; with them it tells 7 of 26 so, and the rest by their call alone. The limit has to be raised before a model
  writes by it.
- The check of a layered file for words that are only pixels looks for `cg.text` in the program. It does not know the new functions for words yet.
