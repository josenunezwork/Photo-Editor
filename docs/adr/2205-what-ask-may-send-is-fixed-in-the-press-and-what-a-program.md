# ADR 2205 — What Ask may send is fixed in the press, and what a program finished is never lost

Status: draft, behind the same switch as draft-codebox.md, which is off. Decided by lane askmend on 29 December 2026 on the
owner's page, after lane askattack had found 17 kinds of holes.

## What is fixed in the press of Send
- The photo as it was on the card, its small picture, or the chosen files. New layers are looked at on that picture, never on what is
  on the canvas by then. When the photo was changed or another one is open, no further question is sent and no layer is read.
- Answers belong to the photo or files they were given about. With others they are neither sent nor shown.
- All of this is one file, `whatMayLeave.ts`. A new question to a model goes through it.
- Words of a person's files never begin a line like the app's own words do (a heading, a block of code, a “Careful: ”), and a
  name is always told in one line.

## What is never lost
- Each result leaves the box before the program gets its next file, so a time limit, a mistake, Stop or a closed box leaves all that was
  finished. The person sees it named as unfinished, saves it, or lets the program go on with the other files.
- A finished result stands when the model does not answer the next question; the person is told that no answer came.
- Files that lie nowhere but in the window are asked about before it closes. Stop comes first while a program works.
- The results of a program that lies about one of them are believed in none, however it ended.
- Which files are left to do is told by the app's own record: the file a program had in hand when a result came. Names tell it only when a
  program read all files first. The first three of many take the place of no finished file.
- What is on its way to Downloads when the window goes away is not offered again; what does not arrive there is.
- Not covered: the app itself ends (a crash, a power cut). Nothing of a run is stored on the disk before a press on Save.

## Time and bad files
- Time counts for each file: 60 s, 5 s more for each new file, and always 60 s again after a new one, but at most four minutes
  without a new file, whatever many files have saved up. There is no limit for the whole any
  more, so a program over 1,000 files that uses all of it could run for 16 hours. The person sees each file and can stop it.
- A file that cannot be read, is cut off, or at which the program stops is left out and named; the program begins again without
  it. A file is to blame only when the same program can do another one. While a model writes, a mistake still goes back to the model.
- A new beginning does the files before it again. Joining the parts instead would be faster, and wrong for every program that numbers
  its files or makes one sheet of them.

## Names
One file, `fileNames.ts`, says what a result may be called and when two names are one file; the kit, the app and the command ask it. Names a
Mac takes are taken (quotes, colons, two spaces); a name with a control sign gets a space there. It was tried against the disk with 38,733 signs.
