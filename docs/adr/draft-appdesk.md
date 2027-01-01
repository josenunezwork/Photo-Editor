# ADR draft — The window and the Python desk speak about a job in rows

Decided by the lane that built it, 31 December 2026, for Ask's work in Python in the Mac app. It settles words only: no process is started by it, and
every call still answers `unavailable` on the Mac and is not there in a browser.

**What may now happen.** The bridge has a section `desk` with seven calls: `status`, `start`, `stop`, `answer`, `rows`, `give`, `take`. A job is a wish, a
program or a folder, and what it tells is a list of rows, each one line of JSON (`src/lib/deskWire.ts`). The same lines lie in the job's folder, so a window
that comes back reads on from the row it had. `rows` can wait for the next one, so there is no event beside it that could be missed.

**What still may not happen.**
- No path of the Mac crosses. A job has an id, pictures go in by a file name, and out comes only a file that one of its rows named.
- A wish names the way to Claude and the most it may cost, as the person agreed to them. The app's main side holds to both.
- Words of a program are never told as the app's own: `says` is ours, and `title`, `why`, `note` and `asks` may be the program's.
- A row of a known kind with a wrong field is refused. A kind that is not known is kept and passed on, so a file stays readable for another version.

**Left out.** A stronger model or a second try by a press, going on from an earlier job, and a folder's job that begins with a wish. Each comes with the part that does it.
