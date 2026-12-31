# ADR draft — A person's own coding agent may run its Python program at the desk, and nobody is asked for it

Decided by the owner, 31 December 2026: people at a desktop write Python with a coding agent already, and that is the place for hard work. How the command goes on, what it hands over and what it tells was
decided by the lane that built it. It adds to [the Python desk](draft-pydesk.md) and to [wishes by one Python program](draft-pyonego.md). [The page for the command](../agents/ask-cli.md) has every word and flag.

**Why.** With `--say` our side asks a model to write the program. An agent that a person works with already writes Python itself and sees pictures itself, but it could reach neither the lock of the desk nor the
app's tools.

**What may now happen.**
- `npm run ask -- python --run program.py --in … --out …` runs a file that somebody wrote, in the lock of the desk and with every tool of `cg`. No model is asked, nothing is sent and nothing is paid, so there is
  nothing to say yes to. Under kept rule 3 this is a command that somebody types. It gives an agent no reach that it does not have in its own terminal, and the program has less: no network, no other program, nothing
  to read but what it was given, and nothing to write outside its folder.
- The output folder stays that of the request. The same command does only what comes from the first changed stage on. The stages before it run again out of sight, to bring their names and files back, and what they
  had asked the app for comes out of the store. A photo, a tool or a `cg` that changed makes all of it anew.
- `--show` shows a photo, a result, or anything the last run left in memory, at a place and enlarged. Alone, `--in` and `--out` give the first look at the photos.
- `--guide` prints the guide that our own writer is given. Its limit of 3,000 letters is gone: every function of `cg`, the checks and what a layered file can do stand in it with the whole of their help.
- After `cg.finish` code holds the result against the photos, by the checks that the program's goals call for and by what the tools say against their own work. It says what it checked, repeats the goals for the eyes
  of whoever looks, and names views of the places that count.
- **All that a program saved is handed over**, with `--run` and with `--say`, except what its name calls scratch. Before, only what `cg.finish` was given, a layered file, and what the note named came out. Where other
  tries of a wish ran in between, the program that stands runs once more, out of the store, for they may have written over its files. A file that nobody looked at is told as such.
- The program of a wish lies as a file beside its record, so that a person or their agent can go on from it by hand.

**What still may not happen.**
- `--run`, `--show` and `--guide` take none of the words that send or spend. A command that has one of them is refused, and so is one that says `--say` as well.
- `--say` sends as before: one yes, or `--yes` together with `--most` where nobody sits at a terminal, also with `--with plan`.
- No file in the output folder that this command did not make, or that somebody changed since, is written over or taken away. What it laid there itself makes room for the next result and stays in the record.
- Nothing is called right. The command says that code found nothing, and that nobody has looked.
- The app has no door to it.

**What changed on the way.**
- A call whose answer is kept is answered before any tool is loaded, and the command loads for a program of one's own only what that needs. So the name of the desk's tools carries their version now: raise it when one of
  them gives something else for the same call.
- A Mac without the desk's Python is told in one sentence what to run, what it fetches and how much.

