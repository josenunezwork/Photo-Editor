# ADR draft — The Mac app's window reaches the Python desk, and the app asks Claude for it

Decided by the lane that built it, 31 December 2026. Nobody meets it yet: the setting that sends Ask to the desk is off.

**What may now happen.**
- The app's main side starts the desk host (`desktop/src/sections/desk.ts`) at the first call from the window, one for the app, and passes the window's calls on
  as they are. A job outlives the page that began it, and while one works the app outlives its window.
- What the host wants to know of Claude main asks for it (`desktop/src/deskModels.ts`), by the code of every other wish: the person's own `claude` command, or
  their key inside the amount that the card named.
- A question goes only as the door gives it back (`deskQuestion.ts`, `deskDoor.ts`). Whose words a piece holds is told on main's side, from the job as the
  person started it. The app's own page is made there anew and has to be the same letter by letter. Of a picture's file only its size, its tables and its one
  scan go on: notes, profiles and what stands behind its end are left out. What is no plain JPEG of one scan is refused. No picture is decoded for that. The check has a thread of its own and 20 seconds.
- Claude Sonnet writes and looks, however the person pays. Claude Opus is asked only by a step of its own, and only where the app knows that a Claude plan pays. With
  a key a wish never costs more than one dollar: main holds it to that, whatever amount the window asks for. What a question can cost at most is
  set aside before it goes, by the kind of its letters, and by as much more as Claude counted for the earlier answers of the same wish (`claudeByKey.ts`). With a key the questions of one wish go one after the other.

**What still may not happen.**
- The key is in no message to the host and not in its environment. An answer, or a sentence, is all that crosses.
- Nothing starts by itself. Where the host died or the app was quit, a job is listed as one that broke off, and only a press (`desk.goOn`) takes it up. A wish of
  an earlier run of the app cannot be taken up: what it has spent of its amount is known only to the run that began it. It is asked anew, under a price.
- A wish says what its card named as paying. Where that is no longer so when a question is about to go, it is refused, nothing is sent, and the card stands there
  again with what is true now.
- Where the sign-in is billed by use, or nobody knows, the card says that it costs money or may, and an amount is refused because it could not be kept. A
  question without an answer says that it may have cost something.
- Without an amount no wish asks Claude more than 40 times. At 30 the person reads that it takes long and can be stopped. Past 40 the best result so far is
  handed over, and that is said.
- The card sends Stop at once, also while the host still starts: a start that the host has not heard of is taken back, and the program never begins.
- A stop does not wait for the host: the question to Claude ends at once, and the job's processes are ended from main by the numbers that the host wrote down.

**Left out.** A button that goes on with a job that broke off: the card offers what was made until then, and asks anew. What a wish has cost is not kept on the disk.
