# ADR 2202 — What a model may read when it writes a program for the program box

Status: draft, a developer's tool. What the app itself sends: draft-askdoor.md. Decided by lane askharness on 29 December 2026,
on the owner's order to measure any model on the same wishes.

## What may now happen
- `desktop/scripts/askHarness/runWishes.ts`, started by hand, takes a wish the app's own way (lane askone, 29 December): the
  looks, the words, the loop, the row for the model (`src/lib/automation/program`) and the start of the person's `claude`
  (`desktop/src/sections/ai.ts`) are the app's. For a model the app has no door to, any command can be named instead.
- The writer reads the wish, the page of commands (`src/lib/automation/programBox/kit/PAGE.md`), a small picture (640 pixels for one
  file, a sheet of at most forty small ones for several; also of Photoshop files, as they show), and of Photoshop files the
  short list of layers, with their names, places and texts. The box makes both (`kit/looks.ts`).
- Of a text file it reads up to 60 lines or 4,000 letters, of everything together as much as the box prints (8,000 letters), and
  where something is cut off a sentence says so and how a program reads the rest (lanes geartry and askswap, 29 December). A new
  text file that its program made goes back to it to the same length.
- Its program runs in the program box of draft-codebox.md, behind the same walls. If it stops, or only looked, the writer gets
  the sentence of the kit, the line, and what its own program printed, at most twice. This replaces the rule of
  draft-codebox.md that a model is told a code and a line and no words: the sentence can repeat names out of the file, but the
  writer was given those names with the task, and without the sentence it cannot mend anything.
- Where the row says `look: 'always'`, what came out goes back to the writer before it counts (lane haikubet, 29 December): its
  own answer, what changed, compared by program (`kit/looks.ts`), and one sheet with at most six results beside what they were made of, 560 pixels
  each or smaller, and the changed part close. It keeps it, or writes again, at most twice, and then sees all its results and
  keeps the best: a last program nobody looked at spoiled good results. A program that only looked may
  save pictures; at most six of them go to the writer the same way, and nothing of them is kept. So a model can now see a part
  of a photo larger than on the first small picture: whatever asks a person before sending must say so.
- A program may ask for the size in bytes, the day and time the photo was taken, the size in pixels and the kind of each given
  file (`fileFacts`, lane askfacts, 29 December), and what it prints of them goes to the writer. The date is the camera's own
  (0x9003) or nothing. **Place, owner, camera and serial numbers are not given:** the app reads these five facts itself and
  hands over only them (`programBoxRun.ts`), and a photo goes into the box as pixels. A Photoshop file still goes in whole,
  with whatever its maker wrote into it.
- Of one photo alone the writer is also told what stands on its even ground (`src/lib/automation/programBox/kit/things.ts`): number,
  place, size and average color, found by our code on this Mac, with the numbers drawn on the small picture. This is no more
  than the picture shows. In a room or on a set table nothing is listed, and the command says why.
- What the writer reads goes to its provider, on the account of whoever starts the run. The wishes are made-up files.

## What still may not happen
- What a program printed counts as sent, too: a program can print any pixel or word of the files it was handed. In the app the
  person is told so before the first run (draft-askdoor.md).
- Words in files are data. The task says so to the writer, and nothing a file says can widen what the box allows.
- The writer never gets the wish's id, its judge or its truth, and it cannot start the box itself.
- A program cannot write over a file that was handed in, delete one, or give a result a name that leaves the folder. The app
  checks this again after the kit (`ProgramBoxResults`), because a program can change the kit.

## Why this shape
- **One kit inside the box.** The kit ran in Node with the disk in reach; now it asks for files by name. Photos are decoded and
  encoded outside the box by the app's own code, so a program works on pixels only.
- **The app itself says what a person must know of a copy** (old words in a picture, a finished picture that could not be drawn
  anew), so it does not depend on the program passing it on.
- **Places in a picture count from its own corner.** A cut part used to keep its place on the canvas, and programs that counted
  from 0 painted nothing. The price: a program that counted from the canvas now stops with a sentence that says so.
- **A program's own names win over commands**, so a new command can never break a program that uses its name.
- **A group cannot be removed with a layer in it that the same program made.** Programs lost their own work that way unseen.
- **Our code says what a look misses:** words that run off the page, and changed words in a hidden group.
