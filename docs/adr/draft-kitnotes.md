# ADR draft — What lies in a file beside its picture stays on the Mac when Ask works on it, and so do the person's own notes for Claude

Status: draft. Decided by lane kitnotes on 31 December 2026, on the owner's order, after a reading of the code and a second reading of the
first mend. It takes the place of two sentences of ADR 2198 and ADR 2202: that a program may know the day a photo was taken, and that a
Photoshop file goes into the box whole.

## Why
Whatever a program in the box knows it can print, and a model reads what it prints. These ways led past the card:
- `readText` read any file that is no photo here as words. A HEIC or a GIF holds the place, names and descriptions as plain letters, and so
  does a photo with a new name that ends in .txt. Such a list went to whoever looks at the result, too.
- `fileFacts` gave the day and time a photo was taken.
- A Photoshop file went in with its camera data, XMP, printer, remarks, addresses of slices and what plug-ins left there, with the same in
  the photos inside it, and with paths of linked files and of maps, which name the person's own folder.
- The person's own `claude` command read its notes files (CLAUDE.md, rules, and the memory it writes by itself for each folder) into our
  question, on the command line and wherever the app gave no sentence of its own.

## What holds now
- **Only words are read as words** (`programBox/wordFiles.ts`): .csv, .tsv, .txt, .json and .md, up to 16 MB, in one or two bytes a letter,
  and only when they hold plain letters. The app asks before it hands a file over, the kit asks again, and so does whatever else tells a
  model of a list.
- **No program is told when a photo was taken.** `fileFacts` gives bytes, size in pixels and kind. A kept program that asks for the day stops
  and says why.
- **Of a layered file only the parts go in as they are that the kit works with,** and they are named in one place (`kit/container.ts`).
  Every other part, known or unknown, is blanked (`programBox/hiddenNotes.ts`) and keeps its length, so nothing else in the file moves.
- **What was blanked comes back in two places only,** both on the way to the person: in a layered file at the same kind of place, which is
  blanked anew when the file goes into a box, and in a file that lay inside another and came out byte for byte as it went in. Never under the
  name of a list, and never in anything else that a program wrote.
- **Each start of `claude` for a question of ours is alone** (`desktop/src/claudeAlone.ts`): an empty folder of its own, no notes files, no
  settings, no folder, system or day in the question. 
  `scripts/nothingPrivateGoesOut.heavy.test.ts` puts made-up words into every notes file and asks over every road, with the real commands and a
  stand-in for the provider.
- **Codex has no switch for its notes file** (AGENTS.md), so it is started in an empty home with a link to its sign-in, by the
  app and by every run of the image engine. Where its sign-in is no file and notes lie there, it is not started.
- **What the command adds all the same is said where the person agrees** (`provider/whatCommandsAdd.ts`): the e-mail address and number of
  the account, a number for the Mac and its system. The line over Ask names the names: of the files, or of the photo and its layers.

## What a wish loses
- Sorting or naming photos by the day they were taken: no program can do that any more. If it is wanted, the app can hand over their order
  and no day; that is a new decision, for the order would have to be on the card.
- Nothing else: no command used the blanked parts, smart objects open and change as before, and the person's copy has all of its notes.

## Not covered
- What one sees or reads in the file is the work itself and goes as the card says: pixels, names and words of layers, names of smart
  objects, the color profile with the name it carries. A name of a file can hold a day; it goes as it is.
- Antigravity reads the person's own rules and has no switch against it. The cards of its pictures say so; the app asks it nothing else.
- Names and words of hidden layers are layers all the same, and a wish may be about them (“show the badge”). They go as the card says.
