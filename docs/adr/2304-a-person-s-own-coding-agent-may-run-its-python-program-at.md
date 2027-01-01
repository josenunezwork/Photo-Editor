# ADR 2304 — A person's own coding agent may run its Python program at the desk, and nobody is asked for it

Decided by the owner, 31 December 2026: people at a desktop write Python with a coding agent already, and that is the place for hard work. How the command goes on, what it hands over and what it tells was
decided by the lane that built it. It adds to [the Python desk](2303-on-the-mac-ask-s-hard-work-may-run-as-python-in-a-locked.md) and to [wishes by one Python program](2310-from-the-command-line-a-model-may-do-a-wish-by-one-python.md). [The page for the command](../agents/ask-cli.md) has every word and flag.

**Why.** With `--say` our side asks a model to write the program. An agent that a person works with already writes Python itself and sees pictures itself, but it could reach neither the lock of the desk nor the
app's tools.

**What may now happen.**
- `npm run ask -- python --run program.py --in … --out …` runs a file that somebody wrote, in the lock of the desk and with every tool of `cg`. No model is asked, nothing is sent and nothing is paid, so there is
  nothing to say yes to. Under kept rule 3 this is a command that somebody types. It gives an agent no reach that it does not have in its own terminal, and the program has less: no network, no other program, nothing
  to read but what it was given, and nothing to write outside its folder.
- The output folder stays that of the request. The same command does only what comes from the first changed stage on. The stages before it run again out of sight, to bring their names and files back, and what they
  had asked the app for comes out of the store. A photo, a tool or a `cg` that changed makes all of it anew.
- `--show` shows a photo, a result, or anything the last run left in memory, at one or more places and enlarged; what is no picture it prints. `--in` and `--out` alone give the first look at the photos.
- `--guide` prints the guide that our own writer is given. Its limit of 3,000 letters is gone: every function of `cg`, the checks and what a layered file can do stand in it with the whole of their help.
- After `cg.finish` code holds each result against the photos, by the checks that the program's goals call for and by what the tools say against their own work. It says what it checked, keeps what it is not sure of
  apart, repeats the goals for the eyes of whoever looks, and names views of the places that count.
- **All that a program saved is handed over**, with `--run` and with `--say`, except what its name calls scratch. Before, only what `cg.finish` was given, a layered file, and what the note named came out. Where other
  tries of a wish ran in between, the program that stands runs once more, out of the store, for they may have written over its files. A file that nobody looked at is told as such.
- The program of a wish lies as a file beside its record, and a person or their agent can go on from it by hand in the same folder.

**What still may not happen.**
- `--run`, `--show` and `--guide` take none of the words that send or spend. A command that has one of them is refused, and so is one that says `--say` as well.
- `--say` sends as before: one yes, or `--yes` together with `--most` where nobody sits at a terminal, also with `--with plan`.
- No file in the output folder that this command did not make, or that somebody changed since, is written over or taken away. What it laid there itself makes room for the next result and stays in the record.
- Nothing is called right. The command says that code found nothing, and that nobody has looked.
- The app has no door to it.

**What changed on the way.**
- A call whose answer is kept is answered before any tool is loaded, and for a program of one's own the command loads only what that needs. So the name of the desk's tools is now a print of the files that hold them
  (`desktop/scripts/askHarness/pyDeskToolsName.ts`): after a change there nothing kept from before counts.
- A Mac without the desk's Python is told in one sentence what to run, what it fetches and how much.

**What was tried.** Three wishes on sample photos, each by a fresh Opus on a person's plan that had the skill, the guide, this one command, and reading and writing in a folder of its own. None knew the command.

| Wish | Minutes | Turns | Runs that stopped | What came out |
|---|---|---|---|---|
| a sale poster from a photo, flat and in layers | 1.8 | 29 | 0 | clean rims, a shadow from the foot on, both lines stay text |
| a word printed on a round, speckled mug | 2.2 | 27 | 0 | it follows the curve, and speckles and light show through; nothing else changed |
| a blue bag in olive, and the same bag from behind | 2.4 | 36 | 0 | the bag with its leather and shadow; the second part refused, for no photo shows it |

What they had to guess is mended where it lay in the command, the guide or the skill: what `cut` is, how a page in layers is built, that a rim needs a closer look than the first views give, which goals code can measure.
What lay in the help texts of `cg` was passed on to those who write them. Before that, two tries on the older package took as long and came out as well.

**What was measured** (one Mac with 30 cores, half busy; with all of it busy two to four times as long). A program of three stages on a photo of 2 megapixels: 2.5 s for a changed last stage with the end check, 0.9 s where
nothing changed, 1.3 s for a look into memory. Loading everything, as the other words do, takes 4.5 s by itself. Six stages on 12 megapixels: 6.7 s for a changed last stage, 4.2 of them for the five before it to come back. The
guide has 15,500 letters, about 4,000 tokens; by key that adds about one cent to a wish.

**Known and left open.**
- The own work of earlier stages runs again at each command. Of 24 programs that models had written for twelve wishes it took 1.2 s in the middle and 22 s at most, on 2 megapixels. Keeping the memory on the disk instead was
  weighed and left: a stage at 12 megapixels leaves about a gigabyte, and what a program changed inside a library would be lost without a word.
- `run.json`, `review`, `failed` and `mend` do not know these folders.
- The record has no limit on the disk: every result stays in it.
- A thing that moved can only be looked at twice, not beside its photo: `cg.show` shows one place of both.
- Bending words round a thing was worked out anew by each agent that needed it.
