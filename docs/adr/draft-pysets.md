# ADR draft — A program at the Python desk works on whole sets of photos, on layered files that are there, and makes a result for each row of a list

Decided by the lead, 31 December 2026; what stands behind each call, and its form, was decided by the lane that built them. It adds to [the tools of the Python desk](2315-a-program-at-the-python-desk-may-call-the-app-s-tools-for.md)
and has the same reach: no part of the app starts it.

**Why.** What a shop has to do most is a folder of unlike photos that must look like one shop, and many cards from one layered file. Ask's kit has tested functions for both. A Python program could reach none
of them, and had to cut, measure and lay each photo by itself.

**What may now happen.**
- `cg.photos()` opens the given photos as a set. Each is a picture with a name that also knows its thing: its place, its share of the picture, the line it stands on, its cut-out, and why it has no place in a set.
  `cg.usual` says what most of them have in common, which stand apart and which are there twice.
- `cg.same` brings them to one look: one ground, one size of the things, one foot line, one light, one strength of shadow. Only what is named gets the same. On their own grounds the ground goes on where a photo ends.
- `cg.sheet` lays any pictures in equal cells with their names, in given columns and gutters. `cg.grid` gives the places of rows and columns, which fill a page to the pixel, and `cg.fit` makes a picture, a thing, a row of
  things or words as large as a place holds.
- `cg.layered` opens a layered file: its layers as a list, other words, another picture, another color, hidden or shown, moved, saved.
- `cg.variants` makes a layered file and a flat picture for each row of a list, in several sizes if asked, many side by side.
- What of the list went nowhere, and which words are the same on all results, the cell is told and the person reads in the note, for a wrong price looks right. Where a column seems to belong to a layer that waits for one, by its name or
  because both hold money ("Retail" and “$24”), both are named, the cell gets the line that puts it right, and it counts as a fault until that is done or the program says that the layer stays. So is a row told that says nothing of a layer.
- No cell of a list is lost. A price such as 1,299 without quotes around it is read as one where nothing else can be meant, and said; another row with more cells than the first line names is left out and named. This stands in the app's own
  reader of lists (`listTable.ts`), so Ask's cards and the command for cards have it as well.
- Given photos of a kind that cannot be opened here, such as AVIF, are named, and so is a file that is damaged, empty or no picture: the good ones are made all the same. A photo whose cut-out lost a part does not shape what is usual in its set.
- `cg.finish` takes what these give as it is. Photos go out under their own names, a second one of the same name gets a number, and the person is told both that and what was left out and why, also where only a sheet of the set
  is handed over. Whatever has a picture as `.img` is taken wherever `cg` asks for a picture.
- Nobody looks at each cut-out of a large set, so each goes through [the check for left out parts](2311-a-check-at-the-python-desk-speaks-up-when-a-part-of-a-thing.md), and what it finds is told beside the photo's name. A photo of whose thing it misses a
  part is left, with the reason. It is taken only where the finder by words saw the cut, too, and the app has no doubt about it either. `one.img = cg.cutout(one.img, mask=mask)` puts a better cut-out in, and `one.img = one.cut` says that
  it is right as it is.
- On a Mac that is full a set goes on beyond the five minutes of one call, for at most twenty. A finder by words that gives no answer for 80 seconds is not asked again for five minutes; what is in doubt or left for want of it says so,
  and is cut anew once it answers. The closed program box is tried three times. Then the cell is told that it was the Mac's doing, and not that the program is wrong.
- Where more than eight photos are given, a result of somebody's own program is held against those that the program read, and where it read more than eight, against those that the result is named after.
  Where nothing says which photos are in it, it is held against none, and that is told as a doubt. What a program reads through OpenCV alone is not known.

**What still may not happen.**
- Nothing is forced. A photo that is cut off in the middle of its thing, too small, a page of words, or without a thing, is not made and is named with why; so is one whose cut-out lost a part, and a row whose words have no room or whose
  photo is not there.
- No old picture goes out as the new one. Some layers only Photoshop can draw, such as hue and saturation. With one of them a changed file has no finished picture: `card.img` and `cg.open` refuse, `cg.finish` hands over the layered file
  alone, and the note says so. In the file itself a white page takes the place of the old picture, marked as Photoshop marks it, for other programs show that picture. `cg.variants` then makes the layered files alone, if only those are asked.
- `light=True` takes the tint of a lamp away and no light. Nothing is taken for the usual where the photos do not agree: `fills=True` is refused then. Only where nothing at all is named do the things take the middle size of all, and
  the cell is told.
- The ground of a photo goes on only where it is even; else the photo is left. Nothing is painted anew over a thing.
- In a layered file no layer changes that was not named, except a plate that held only the words that were hidden, which is told. The given file is never written over.
- No model runs but the cut-out one of this Mac and, where it is there, its finder by words (SAM 3.1). Nothing is sent, and nothing is paid for.

**What stands behind each, and why there.**

| Call | Behind it | Where the pixels are made |
|---|---|---|
| `photos` | the cut and the measures of Ask's sets (`askSet/knowCut.ts`), in processes of their own | app |
| `usual`, and what `same` aims at | the kit's `PhotoSet`, `stepsOf` and `groupDoubles` | |
| `same` on a new ground | the cut above, `cg.lay`'s colors at the rim, the kit's shadow | Python |
| `same` on their own grounds | the kit's `carryOn`, `endsAt` and `isPlain` | app |
| `fit` for words, the names on a sheet | the kit's `words` and line breaks, in the closed program box | app |
| enlarging past 1.3 times | the kit's `enlargeWithDetail` | app |
| `layered` | the kit's `openFile` and `layers(…).set` | app |
| `variants` | the kit's `variants`, `pairsFor`, `rowNames`, 30 results to a box at most | app; the flat picture is the one that lies in the file |
| `grid`, `fit` for pictures, `sheet` | nothing: new, in Python | Python |

- The cut is the one of the sets and not that of `cg.cutout`: that one takes photo after photo, and without the finder by words it loses the front half of the sample shoe's white sole.
- Laying is done in Python, because a program goes on with the pixels there, and because the rim's colors are already worked out there. On the seven samples the things lie within 2 pixels of where the kit's own arithmetic puts
  them. Only the dog does not, for the kit counts faint hairs to its size: that makes up to 6 pixels with the finder by words, and up to 29 without it.
- A thing stands on the lowest line that covers 2 % of its width, so a thread does not carry it. A pixel counts from a quarter covered on, for fur and a paw in motion end softly. The kit takes 3 % and half covered; with that the dog's
  claws reach 3 pixels below the line of the others.
- One light is not the kit's rule for lines, which goes by the ground alone: it took colored paper for darkness or light, and made all five product photos of six darker and the dog too bright. Here a photo is as light as its lightest
  parts, and only a dark one changes.
- There was a sheet in the kit already. It knows no gutter, cuts photos to one frame, and would need every photo sent up whole. A grid of places there was not. `arrange` and `together`, which set things in rows by how large they look or
  really are, are not reached from Python yet.
- Where a card has a thing that stands free, a photo that comes with its ground is cut out by the cutter of the sets, not by the plainer one inside the box.

**What was measured** (one Mac, at a load of about 16 from other work, in seconds):

| | First | Again | In another request |
|---|---|---|---|
| The seven sample photos cut out and in one look, with the finder by words | 27.6, of them 7 to 10 until that finder has its model | 0.3 | 1.2 |
| The same without that finder | 18.7 | 0.4 | 1.3 |
| The same look with new shadows, from kept cuts | 1.0 | | |
| A sheet of the seven | 0.7 | | |
| 50 rows: 48 layered files, each with its flat picture | 5.0 | 0.3 | |
| A sheet of the 48 | 1.2 | | |

- Read off the finished pictures of 1200 by 1200: where 0.7 was asked each thing fills 0.700 or 0.701 of its picture (the dog 0.709 where no finder by words is there), all feet stand on line 1032 or 1033, the ground is one color, and none
  of the seven was left.
- By eye the seven and the 48 cards are of one kind: one ground, one foot line, things of one size, clean rims and soft shadows. The faults that were seen are named below.
- Two of the 50 rows were spoiled on purpose, one by a name that has no room and one by a photo that is not there. Both are named with why, and the other 48 have each their own name, price and photo.
- With other words in one layer of a layered file every other layer is the same to the byte, and the new words are read back as text.
- A program of four stages (the seven in one look, the 50 rows, a sheet, hand over) does its work in 9.5 s from kept cuts, and in a new process it goes back to its third stage in 2.3 s. Then the runner measures the 104 files that were
  handed over one after the other, which takes another 28 s.
- `cg.cutout`, called for the seven photos in turn, took 58 s with the finder by words and 43 s without it, at a load of about 35.
- On a Mac at a load of 90 to 100, where the finder by words gave no answer at first, the seven photos came through in 8 minutes. Before, the call had failed after five.

**Known and left open.**
- What the cut misses, the set shows. On the samples that is a light notch in the lower rim of the lampshade, an edge under the shoe's sole that is a little ragged, which is told, and the finest hair of the dog; where no finder by words
  is there, haze stays at its tail instead.
- Without that finder four of six copies of the shoe (turned, darker, bluer, gray) lose a part, up to all of the sole. All four are left and named; the six copies each of the mug and of the lamp, and the two other shoes, are whole.
- The check for left out parts is wrong on about one whole cut-out in fifteen. Where no finder by words is there such a photo is left, and taken after `one.img = one.cut`.
- Which column may belong to a layer is a guess by the look of the words. It names money, photos, colors and names that are nearly the same, and nothing else.
- On the seven unlike samples no size is usual. Nothing stands apart among fewer than four photos.

