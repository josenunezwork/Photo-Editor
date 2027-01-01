# ADR draft — On the Mac, Ask's hard work may run as Python in a locked process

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
- From a program to the person go pictures, layered files, and plain tables or texts. Each is known by its name and by what is in it, and is laid down as new bytes that nobody can start.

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

**What was measured** (one Mac with 30 cores, under load): the process starts in 0.12 to 0.19 s, and in 2.4 s the first time after the packages were laid down; an empty cell takes 1.2 ms; a picture of
12 megapixels goes to the app and comes back as a mask in 0.09 to 0.3 s, and in 0.04 s out of the store. The cut-out of a sample photo took 7 s, and 1 ms the second time.

**How the gate would hold it.** The gate's desktop step runs `pyDesk.test.ts` already, and that runs the tests of `cg`. Where the Python is missing they are skipped and say so, which is no proof. So the
gate would run `desktop/python/setup.sh` once on its Mac (one environment for all working copies, in the person's cache folder, named after a print of `requirements.txt`) and set `PYDESK_REQUIRED=1` for
its `desktop:test` step and for the heavy tests: then a missing Python, or a missing cut-out model in the heavy one, is red. This change does not touch the gate.

**Known and left open.**
- `sandbox-exec`, which lays the lock, is called deprecated by Apple. Another way has to be found before people get this.
- How Python comes to a person's Mac is not decided. For development `desktop/python/setup.sh` makes it, from pinned versions, in the person's cache folder.
- Memory and disk are looked at four times a second, and once a second between two cells, so a program can be over a limit for a moment.
- A program can still learn that a process of some number is there, its group, and how its program is signed; and the name of the person's account, which stands in the path of its own folder.
- A PNG or WebP goes to the person only where it is that from its first byte to its last, and a table only where no cell calls a function or a command. The other kinds of picture, and layered files, are known by how they
  begin. A real picture that is made to harm the program that opens it is not found. Making every picture anew would find it, and would cost quality, color profiles and time in each run.
- Cells that read the clock do not give the same result again.
- That there is no way out of the lock is not proven. The attempts that were made are tests (`pyDesk.test.ts`).
