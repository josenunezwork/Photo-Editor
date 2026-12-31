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

**What still may not happen.**
- No network of any kind from a cell, no other program started, no file read or written outside the places above, and nothing of the app's environment handed in.
- Without the lock it does not open. So it opens on macOS alone, and nothing of it is in the web app.
- No door to it in the app or on the command line comes with this record. A door, and a model that leads, need a record of their own that says what is sent, to whom, and at what price.
- What a cell says is not believed. The app counts the print of a picture itself before it keeps an answer under it, takes only the two calls in the form that `cg` gives them, holds sizes to limits
  before it makes room, and follows no link when it takes a result out of `work`.
- Nothing changes the document. A result is a file in the folder of the request until a person takes it.

**What was measured** (one Mac with 30 cores, under load): the process starts in 0.12 to 0.19 s, and in 2.4 s the first time after the packages were laid down; an empty cell takes 1.2 ms; a picture of
12 megapixels goes to the app and comes back as a mask in 0.09 to 0.3 s, and in 0.04 s out of the store. The cut-out of a sample photo took 7 s, and 1 ms the second time.

**How the gate would hold it.** The gate's desktop step runs `pyDesk.test.ts` already, and that runs the tests of `cg`. Where the Python is missing they are skipped and say so, which is no proof. So the
gate would run `desktop/python/setup.sh` once on its Mac (one environment for all working copies, in the person's cache folder, named after a print of `requirements.txt`) and set `PYDESK_REQUIRED=1` for
its `desktop:test` step and for the heavy tests: then a missing Python, or a missing cut-out model in the heavy one, is red. This change does not touch the gate.

**Known and left open.**
- `sandbox-exec`, which lays the lock, is called deprecated by Apple. Another way has to be found before people get this.
- How Python comes to a person's Mac is not decided. For development `desktop/python/setup.sh` makes it, from pinned versions, in the person's cache folder.
- Memory is looked at four times a second, so a cell can be over its limit for a moment. There is no limit on the disk it fills in `work`.
- Cells that read the clock do not give the same result again.
- That there is no way out of the lock is not proven. Twelve attempts are tests.
