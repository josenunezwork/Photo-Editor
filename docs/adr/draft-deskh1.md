# ADR draft — Python jobs of the Mac app run in a process of their own

Decided by the lane that built it, 31 December 2026. Nothing in the app starts this process yet.

**What may now happen.** `desktop/scripts/buildDeskHost.mjs` makes one file of `scripts/deskHost/host.ts`. Whoever starts it gives it the folder of the jobs and
speaks with it over one channel (`hostWire.ts`), in the calls and shapes of the bridge's `desk` section. It runs one job after the other. Each has a folder with the
job, what was handed in, and its rows. A job whose process went down has no last row, so the next process names it, and it goes on after the stages that are done.

**What still may not happen.**
- It has no key: it does not start where its environment names one, and throws away all else that it does not need. A question to a model goes to whoever started it.
- It makes no connection. The build fails where the bundle names a module of the network, and at its start the process shuts Node's own ways to connect, listen, send
  and look up a name. That holds against our own mistakes. A program never runs in this process: it runs in the Python, in the system's lock.
- Only files that a row of the job named go out.

**Stop.** One job works at a time, so every child of the process is that job's. A stop ends them all, again and again until the job has let go, since a desk that is
just starting its Python or measuring a result would start another. This has to change before two jobs may work side by side.

**Left out, and answered “not yet”.** A wish, a folder photo by photo, an answer to a program's question, and words set by the app. The tools of the command line work
on the process's own loop, so while one of them works nothing else is heard, a stop included.
