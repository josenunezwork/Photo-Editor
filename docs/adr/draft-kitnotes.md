# ADR draft — What lies in a file beside its picture stays on the Mac when Ask works on it

Status: draft. Decided by lane kitnotes on 31 December 2026, on the owner's order, after a reading of the code. It takes the place of two
sentences of ADR 2198 and ADR 2202: that a program may know the day a photo was taken, and that a Photoshop file goes into the box whole.

## Why
Whatever a program in the box knows it can print, and a model reads what it prints. Three ways led past the card:
- `readText` read any file that is no photo here as words. A HEIC or a GIF holds the place, names and descriptions as plain letters, and so
  does a photo with a new name that ends in .txt. Such a list went to whoever looks at the result, too.
- `fileFacts` gave the day and time a photo was taken.
- A Photoshop file went in with its camera data, XMP, printer and remarks, with the same in the photos inside it, and with the
  paths of linked files, which name the person's own folder.

## What holds now
- **Only words are read as words** (`programBox/wordFiles.ts`): .csv, .tsv, .txt, .json and .md, up to 16 MB, and only when they hold plain
  letters. The app asks before it hands a file over, the kit asks again, and so does whatever else tells a model of a list.
- **Nobody is told when a photo was taken.** `fileFacts` gives bytes, size in pixels and kind.
- **Notes in a layered file are blanked on the way in and put back on the way out** (`programBox/hiddenNotes.ts`). Each keeps its length, so
  nothing else in the file moves. They come back only at a place where such a note stands, in a layered file or a file that lay in one; in the
  name of a layer or in a list a program wrote, a mark stays a mark. A file whose parts cannot be told apart is handed over as a broken one.
- **The line over Ask names the names:** of the files, or of the photo and its layers. The command line says it, too, and starts the
  signed-in `claude` in a folder that is none of the person's.

## What a wish loses
- Sorting or naming photos by the day they were taken: no program can do that any more. If it is wanted, the app can hand over their order
  and no day; that is a new decision, for the order would have to be on the card.
- Nothing else: no command used the blanked parts, smart objects open and change as before, and the person's copy has all of its notes.

## Not covered
What one sees or reads in the file is the work itself and goes as the card says: pixels, names and words of layers, names of smart objects.
