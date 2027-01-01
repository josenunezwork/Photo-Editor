# ADR 2305 — What a wish by a Python program sends is said whole, and its results never take a person's place

Decided by the lane that mended the command, 31 December 2026, after a second reader had tried it. It adds to [a person's own program at the desk](2304-a-person-s-own-coding-agent-may-run-its-python-program-at.md) and to [wishes by one Python program](2310-from-the-command-line-a-model-may-do-a-wish-by-one-python.md).

**Why.** What a program prints goes back to Claude with the next question. So a program that printed what a photo's file notes sent the artist, the words and the place, and the question before had not said so. Paths of the
Mac went along in errors. Results could write over a file that the person had saved into the output folder meanwhile, and a second run in the same folder broke the first after it had cost money.

**What may now happen.**
- The one question before a wish names all that goes: the words, the names of the files, what stands in files of words, small pictures and close-ups of the photos and of what is made, and what the program reads in the files
  and reports back.
- A second wish may go into the folder of the first, also with the answer to its question. What this command laid there itself makes room, and the record of each wish stays (`.ask/python`, `.ask/python-1` and so on).

**What still may not happen.**
- The program of a wish gets a copy of each JPEG, PNG and WebP without what its file tells of a person: place, dates, names, camera and numbers, words, and the small preview. Only what is known to be of the picture is kept,
  so a kind of note that nobody thought of goes as well. Pixels are not touched. A file that cannot be cleaned, such as a TIFF or one that is badly broken, is named in the question.
- What the person typed, their files of words, and code that the model wrote go exactly as they are. Where the words or one of those files name a folder of this Mac, the question says which.
- All else passes one function on its way: what a program printed, and what this side says of it. It takes out the folders that a program can know and the whole name of the Mac, each only by its real path or name; what else
  lies in the person's home begins with `~`. Folders of the system stay, for code has to name them.
- On a plan the `claude` command adds words of its own. It sent along what the person's Claude had noted for the project it ran in, and the path of that folder. Now it runs in an empty folder of its own and without
  those notes. What it still says by itself no switch stops, so the question names it, in the words that the app uses, too (`whatCommandsAdd.ts`).
- Nothing of the person's is written over or taken away, whichever way a result came about: both ways lay it out by the same code, each file only under a name that is free.
- One run at a time writes to a folder. The second one ends before it changes or sends anything. The lock of a process that is gone counts for nothing; that of another Mac on a shared folder holds for a day.
  So a folder that was copied from another Mac while a run worked there, or after one had crashed, counts as busy for up to a day. The message names the file that says so, in `OUT/.ask/.batch-locks`; who is sure that no run
  works there deletes that file. An older copy of this code does not understand the new name of such a file and takes the folder for locked until the file is gone: there, too, deleting it is the way out.
- What a program writes cannot move the cursor, color or clear a terminal, or turn letters about.

**What was weighed.** To take out only the kinds of notes that are known was left: cameras add new ones each year. To clean the photos for `--run`, too, was left: nothing is sent there, and a person's own program may want
the dates. To keep programs from reporting anything was left: they are mended by what they print.

**Known and left open.**
- Places are cut from what a program reports only where they are recognized: as printed, as a web address, by `ascii()`, in JSON, as bytes, as `p.parts`, a line for each name, from `/` or from a folder on the way, and in
  capitals. A program can always find another way, such as one name alone or letter by letter. So the question says that one can go along. The sure mend is to let programs work in a folder whose path says nothing of a person.
- The name that a color profile gives itself stays, for the profile stays byte by byte.
- What stands written in a picture is seen in it, and what stands in a file of words goes as it is.
