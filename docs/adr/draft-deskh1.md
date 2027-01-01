# ADR draft — Python jobs of the Mac app run in a process of their own

Decided by the lane that built it, 31 December 2026. Nothing in the app starts this process yet.

**What may now happen.** `desktop/scripts/buildDeskHost.mjs` makes one file of `scripts/deskHost/host.ts`. Whoever starts it gives it the folder of the jobs and
speaks with it over one channel (`hostWire.ts`), in the calls and shapes of the bridge's `desk` section. It runs one job after the other. Each has a folder with the
job, what was handed in, and its rows.

**How a job ends.** Every end goes through one place and leaves a last row, before the work itself is ended. A disk without room for that row still takes another
name for the job's file, and that says the same. What a program had handed over is told also where a stop came before it was measured. A job without an end is broken
off: the next process names it and starts nothing. It goes on, after the stages that are done, only when it is started again, which is for a person to say.

**What still may not happen.**
- It has no key: it does not start where its environment names one, and throws away all else that it does not need. A question to a model goes to whoever started it.
- It makes no connection. The build fails where the bundle names a module of the network, and at its start the process shuts Node's own ways to connect, listen, send
  and look up a name. That holds against our own mistakes. A program never runs in this process: it runs in the Python, in the system's lock.
- Only files that a row of the job named go out. No link is followed, in the place of a file or of a folder.
- Two of these processes never work in one folder. The one that holds `host.lock` there has it from the system, which takes it back when that process is gone.

**Stop.** Every process that a job starts is written down with its number and its start before it does anything, as a row and in a file of the job. So whoever started the
host ends them from outside as well, and a tool that keeps the host busy for seconds delays nothing; the next host ends what one that was killed left behind. A process
that a tool starts after the stop is ended at once.

**The limits, and why** (31 December 2026).

| What | Most | Why |
|---|---|---|
| one row | 1 MB | 200 files, the most a program's try has, under the longest names come to a third of it |
| the rows of a job | 64 MB | 5,000 photos that tell thirty rows each come to half of it |
| a reply with rows | 1 MB | no less than a row; the rest comes with the next call |

Past the first two the job ends and says so. What a stage prints is cut to 8,000 letters by the desk, which says how many it left out.

**Left out, and answered “not yet”.** A wish, a folder photo by photo, an answer to a program's question, and words set by the app. The tools of the command line work
on the process's own loop, so while one of them works nothing else is heard: a second job side by side needs them off it.
