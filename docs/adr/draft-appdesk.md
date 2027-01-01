# ADR draft — The window and the Python desk speak about a job in rows

Decided by the lane that built it, 31 December 2026, for Ask's work in Python in the Mac app. It settles words only: no process is started by it, and
every call still answers `unavailable` on the Mac and is not there in a browser.

**What may now happen.** The bridge has a section `desk` with eight calls: `status`, `start`, `goOn`, `stop`, `answer`, `rows`, `give`, `take`. A job is a wish, a
program or a folder, and what it tells is a list of rows, each one line of JSON (`src/lib/deskWire.ts`). The same lines lie in the job's folder, so a window
that comes back reads on from the row it had. `rows` can wait for the next one, so there is no event beside it that could be missed.

**What still may not happen.**
- No path of the Mac crosses. A job has an id, pictures go in by a file name, and out comes only a file that one of its rows named. One rule says what such a
  name is (`isDeskFileName`): it begins at the job's folder and does not climb, and all else that a Mac takes in a name is taken, since programs save under it.
- A wish names the way to Claude and the most it may cost, as the person agreed to them. The app's main side holds to both.
- Words of a program are never told as the app's own. Each field that holds words says whose they are, or the code does not compile, and `othersWordsIn` tells it.
- Nobody writes a row with a wrong field (`isDeskRow`). Whoever reads keeps every row (`isAnyDeskRow`), also one of another version with values it does not
  know, and never loses a reply over one. A job is over when an `ended` or `stopped` without a `photo` stands after its last
  `started`: neither a word that is new nor a row that comes late has it run twice, and the end of one photo does not end a folder.

- No job starts with two files that the disk would take for one (`sameDeskNames`): `Cup.jpg` and `cup.jpg`, or two spellings of an accent.

**The limits, and why.**

| What | Most | Why |
|---|---|---|
| `desk.start` beside its pictures | 4 MB, where other calls have 64 KB | a folder's job names its photos once: 5,000, as many as a linked folder lists, under long names, with the longest program |
| a program | 24,576 letters | nearly four times the longest that a model has written so far |
| one row | 4,000,000 letters and values | 5,000 files under long names; a folder's last row names none, since each photo's row does |
| rows in a reply | 1,000 | the rest comes with the next |
| money of a wish | 2 dollars; above 0 by key, 0 or more on a plan | a plan costs nothing |
| jobs that are over in `status` | the last 20 | a window that was closed when they ended has no id to ask with |

**Left out.** A stronger model or a second try by a press, going on from an earlier job, and a folder's job that begins with a wish. Each comes with the part that does it.
