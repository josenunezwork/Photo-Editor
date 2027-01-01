# ADR draft — The Mac app's window reaches the Python desk, and the app asks Claude for it

Decided by the lane that built it, 31 December 2026. Nobody meets it yet: the setting that sends Ask to the desk is off, and the desk answers a wish with “not yet”.

**What may now happen.**
- The app's main side starts the desk host (`desktop/src/sections/desk.ts`) at the first call from the window, one for the app, and passes the window's calls on
  as they are. A job outlives the page that began it, and while one works the app outlives its window.
- What the host wants to know of Claude main asks for it (`desktop/src/deskModels.ts`), by the code of every other wish: the person's own `claude` command, or
  their key inside the amount that the card named.
- A question goes only as the door gives it back (`deskQuestion.ts`, `deskDoor.ts`). Whose words a piece holds is told on main's side, from the job as the
  person started it. The app's own page is made there anew and has to be the same letter by letter. Of a picture's file only its size, its tables and its one
  scan go on; a file with more in it than a plain JPEG is refused. No picture is decoded for that. The check has a thread of its own and 20 seconds.
- Ask's strongest model writes what is hard, and only where the app knows that a Claude plan pays. That is the rule of `whoLeads.ts` and `writeProgram.ts`, called
  and not copied. With a key only models that have a price are asked.

**What still may not happen.**
- The key is in no message to the host and not in its environment. An answer, or a sentence, is all that crosses.
- Nothing starts by itself. Where the host died or the app was quit, a job is listed as one that broke off, and only a press (`desk.goOn`) takes it up. A wish of
  an earlier run of the app cannot be taken up: what it has spent of its amount is known only to the run that began it. It is asked anew, under a price.
- Where the sign-in is billed by use, or nobody knows, the card says that it costs money or may, an amount is refused because it could not be kept, and a wish that
  began on a plan is not billed in its middle. A question without an answer says that it may have cost something.
- A stop does not wait for the host: the question to Claude ends at once, and the job's processes are ended from main by the numbers that the host wrote down.

**Left out.** A button for a job that broke off: the window is told of it and the card does not show it yet. What a wish has cost is not kept on the disk.
