# ADR 2303 — On the Mac, Ask's hard work may run as Python in a locked process

Decided by the owner, 31 December 2026 (the desktop is the place for this work, in stages); the lock, the store and the bridge were decided by the lane that built them.
Off: no part of the app starts it, and no command offers it.

**Why.** Models know numpy and OpenCV without a guide. A program in our closed box has to be told our own names first, and it runs in one go: after a fault the whole of it runs again.

**What may now happen.**
- The desktop side may start one Python process for a request (`desktop/scripts/pydesk/`, `desktop/python/kernel.py`). It runs text that a model wrote, a cell at a time, and names stay from cell to cell.
- The process is inside a lock of macOS (`desktop/python/lock.sb`) that refuses all that it does not name. It may read its own libraries, the fonts and libraries of the system, and the folder of
  the request; it may write in `work` inside that folder and nowhere else.
- A cell may ask the app for two things, `find` and `cutout`. They are the cut-out tools that Ask has already, on this Mac (`desktop/scripts/askHarness/pyDeskTools.ts`). What they gave is kept on disk under a print of the pixels, the values
  and the tools, and the same call is not worked out twice.
- A cell that runs over its time or memory is ended from outside. A new process then runs the earlier cells again, with their costly calls out of the store.
- Of the Mac a program may learn what it can do: processors, memory, the version of macOS, the kind of Mac, how busy it is.
- From a program to the person go PNG, JPEG, WebP and TIFF pictures, layered files, and plain tables or texts, and of none of them the program's own file. Outside of the lock, by code that no program can touch, a picture
  is decoded and written anew from its pixels with the app's own sRGB profile, and a layered file from its layers (`desktop/scripts/pydesk/forPerson.ts`). What cannot be read stays behind, with the reason.
- In a table an apostrophe is put before every cell that a spreadsheet would run as a formula; numbers, prices, dates and telephone numbers stay as they are. The person is told how many cells it were.

**What still may not happen.**
- No network of any kind from a cell, no other program started, no file read or written outside the places above, and nothing of the app's environment handed in.
- No look at any other process. The system gives the words and the environment that each process was started with to whoever asks, and so the key of the app, which the app had already taken out of its own
  environment. What may be asked of the system therefore goes by a list of names. By the same list, and by refusing some things one by one that `(deny default)` lets through, a program does not get the serial number and
  the hardware number of the Mac, the addresses of its network cards, the addresses in the home network, or what the person calls the Mac. `os.uname` and `platform.uname` say `mac` for that name; a program that asks the
  system itself gets an error.
- No memory, lock or letter box that is shared with other processes and outlives this one.
- A program does not hold off a person who wants it to end: Stop ends the process wherever it is, also while it starts, comes back, or while its result is measured. Only the app's own work for a call stops the clock of a cell.
  While the app waits for the pixels of a call the clock goes on, and a second call beside the first ends the process.
- The app reads nothing that a program left unless it is a plain file. It follows no link on the way, waits for no pipe, and reads no further than the file reached when it was opened.
- Any other file, such as one that can be started or a web page, stays in the folder of the request, and the person is told so in one line.
- What a program says reaches nobody with signs that steer a terminal. A note, a question, a goal or a name is one line. Whoever looks at a result for the app gets those words in quotation marks, and is told to take no orders
  from them.
- Without the lock it does not open. So it opens on macOS alone, and nothing of it is in the web app.
- No door to it in the app or on the command line comes with this record. A door, and a model that leads, need a record of their own that says what is sent, to whom, and at what price.
- What a cell says is not believed. The app counts the print of a picture itself before it keeps an answer under it, takes only the two calls in the form that `cg` gives them, holds sizes to limits
  before it makes room, and makes none for bytes that it did not ask for.
- Nothing changes the document. A result is a file in the folder of the request until a person takes it.

**A new limit, 31 December 2026: the last room on the disk.** A program that fills the disk takes more than itself down: with no room left macOS cannot write its own memory out, and what the person has open may be lost.
So a program is stopped when less than 2 GB are free and more than 1 GB went since its Python began. It lets through a small stick that is nearly full, a Mac that was full before and a program that writes a little, and a set of
layered files of 60 GB on a large disk. There is no limit on how much a program writes while there is room.

**New limits, 31 December 2026: how large a file may be that goes to the person.** To be made anew it has to lie in the memory of the app, and one file could take all there is. A picture may have 64 million pixels, which is what
the app itself opens, and 400 MB; a layered file 1,500 MB; a table or text 100 MB. They let through a poster of 64 megapixels as PNG, a page of 24 megapixels with ten full layers, and a list of a million products. A program may hand over 2,000 files, such as 300
photos in five sizes; of more the person is told.

**What was measured** (one Mac with 30 cores, under load): the process starts in 0.12 to 0.19 s, and in 2.4 s the first time after the packages were laid down; an empty cell takes 1.2 ms; a picture of
12 megapixels goes to the app and comes back as a mask in 0.09 to 0.3 s, and in 0.04 s out of the store. The cut-out of a sample photo took 7 s, and 1 ms the second time.

**How the gate would hold it.** The gate's desktop step runs `pyDesk.test.ts` already, and `cgTests.test.ts`, which runs the tests of `cg`. Where the Python is missing they are skipped and say so, which is no proof. So the
gate would run `desktop/python/setup.sh` once on its Mac (one environment for all working copies, in the person's cache folder, named after a print of `pinned.json`) and set `PYDESK_REQUIRED=1` for
its `desktop:test` step and for the heavy tests: then a missing Python, or a missing cut-out model in the heavy one, is red. This change does not touch the gate.

**Known and left open.**
- `sandbox-exec`, which lays the lock, is called deprecated by Apple. Another way has to be found before people get this.
- How Python comes to a person's Mac: the app carries it, the same that `desktop/python/setup.sh` makes for development (`2313-the-mac-app-carries-the-python-of-the-desk.md`).
- Memory and disk are looked at four times a second, and once a second between two cells, so a program can be over a limit for a moment.
- A program can still learn that a process of some number is there, its group, and how its program is signed.
- Of the program's own bytes a layered file that was written anew still has the names of its layers, its words with their fonts and sizes, its pixels, and the numbers of its effects and adjustments. Its notes,
  profile and preview are gone.
- A picture that is made anew keeps its size in pixels and its print density, and a PNG its 16 bits and greys. A JPEG or WebP is packed a second time, as finely as it was and with its colors at half the size where they were. A
  file that still grows by more than a fourth is named to the person with both sizes. What becomes plainer is told in one line: 16 bits
  of a TIFF or a layered file become 8, CMYK becomes RGB, of an animation or of several pages the first picture stays, smart objects become plain pixels and artboards plain groups.
- PDF, SVG, HTML, GIF, AVIF and HEIC are not handed over. The guide says so before a program is written, and whoever wrote one that hands over such a file is told at once why and what goes instead; where nobody writes it again,
  the person is told. The reasons, the date and the wishes that lead there stand beside the limit in `forPerson.ts`. A PDF or GIF would take a writer of our own around pictures that were made anew, an AVIF a reader that
  needs no browser.
- A program can read the name of the person's account in the path of its working folder, of its Python and of `cg`. What it says is told with `~` in the place of the person's folder; a program that means to can write the
  name in another way.
- Words that a program paints into its result can reach the small model that looks at it, and no code can keep that model from believing them. Two looks that have to agree, and doubts that are always told to the person, are
  the guard.
- Cells that read the clock do not give the same result again.
- That there is no way out of the lock is not proven. The attempts that were made are tests (`pyDesk.test.ts`).
