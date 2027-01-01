# ADR 2310 — From the command line, a model may do a wish by one Python program, stops to look only where it wants to, and writes again only what is certainly wrong

Decided by the owner, 31 December 2026 (hard work belongs on the desktop, in stages); later that day, after a blind trial: stages are not forced, looking is the choice of the model. The rest was decided by the lane that built it.
It opens the door that the record of the Python desk ([draft](2303-on-the-mac-ask-s-hard-work-may-run-as-python-in-a-locked.md)) had left shut. The app has none: this is the command line alone, on macOS alone.

**Why.** Programs that had to be written in stages were right no more often than plain ones and took about twice as long. Writing a stage again for a doubt of the small model was kept 2 times of 14 with
Sonnet and 6 of 9 with Opus, so it stays for Opus alone. A model that was free to look when it wanted had done best of all. So nothing is asked for but one program.

**What may now happen.**
- `npm run ask -- python --in … --out … --say …` sends the words of the wish, small pictures of the photos, and what stands in the files of words beside them (a price list) to Claude. It says so
  first, with the most it may cost, and nothing leaves before the one yes. It goes by the person's plan or their key, as every wish of this command does; 60 cents at most, or what `--most` says.
- Claude writes one program: Opus on a person's plan, Sonnet by key, and on the plan where Opus gives no answer: then the run says so and goes on. Our code runs it in the lock of the desk. What crashes is asked for again, three times at most in a run. If the writer gave the program lines
  `# stage: …`, only the stage that crashed is.
- With `cg.look("…")` a program stops where the model wants to see something. The model is sent what it put up with `cg.show` and what it printed, every name stays in memory, and it writes how it goes on. Six times
  at most in a run.
- The result is measured by code. A finding of code has the program, or the stage it belongs to, written again, twice at most. The new result is taken if code finds less against it, unless two looks, one in
  each order, both call it worse as a whole.
- One finding is of layered files: the words of the wish are there only as pixels. It counts only where the program set words itself, no layer of the file is text, and a layer is named for words or the wish or the
  goals speak of them.
- The small model looks at the result, asked twice side by side, and tells its doubts. Where Opus writes, the program or stage is written again for a doubt, too, twice at most in a run, and the new result is taken only
  if less speaks against it and both looks find it better. Where Sonnet writes, doubts are only told. `--redo code` or `--redo look` says it by hand.
- A doubt that something changed which nobody asked for is told and moves nothing, for a repair looks like that: with a yellow cast gone the ground, too, has another color.
- Code checks every result; the look sees the first four. The run is not done where a result was not seen, and it says which.
- A program that asks something of the person ends with that question. The guide does not offer it, as long as nobody can answer in the middle of a run.
- A file of words over 6,000 letters is cut for the writer, who is told so and where the whole of it lies. A run that failed tells the person the line that names the error.
- A layered file that a program saved, and a file that its note names, count as results even if the program forgot them. All else that it saved is handed over beside them ([record](2304-a-person-s-own-coding-agent-may-run-its-python-program-at.md)).
- The run ends as done, in doubt with what is not true, or refused with why. Every result, stage, answer and price of it lies in `.ask/python` of the output folder.
- A result that is there is handed over also when the person presses Stop or the 20 minutes are over, with what code had found, and a doubt says that it was stopped and that nobody finished checking it. After a Stop no program runs and nobody is asked.
  What the program saved beside the result goes along, unless a mend had begun that may have written over it; then the run says so. The command ends with 1, as every run that was stopped.
- `--relay` sends to an address on this computer in the place of Claude, for trials.

**What still may not happen.**
- Nothing is called done that nobody could look at.
- No program of a model runs where results are measured and shown: that is a process of its own.
- A check by code that does not fit the wish is not held against the result. `ground` and `thing` count only where the program's own goals speak of a plain ground or of a thing that stays as it is,
  and where nothing is laid on it; `thing` not where the wish, a goal or a step of the program gives it another color or light; the signs of `pasted` only say where to look.
- A relay is never sent the person's key, and an address that is not on this computer is refused.
- No file that is there already is written over, and nothing changes a document.

**How a part is gone back to.** Before each part the names in memory are copied, with every picture that it could change in place; one that stayed as it was is copied once. Where
something cannot be copied, the process starts again and runs the earlier stages, with their costly calls out of the store.

**The guide** is made from the help texts of the package `cg`, so a function that is added is in it. It holds every one with the whole of its help, and has no limit ([record](2304-a-person-s-own-coding-agent-may-run-its-python-program-at.md)). At first it had
3,000 letters, and each function that came made the help of the others shorter.

**What was measured.** Two wishes on sample photos, one run each, Opus on a plan. A sale picture with a layered file: 144 seconds, 7 answers, 3 looks and 1 crash; both lines of words are text in the file. Red laces
on a shoe: 163 seconds, 9 answers, 5 looks and 1 crash; 0.8 % of the pixels changed. The answers after the looks took 93 and 122 of these seconds. In both something was mended after a look (a pink rim, pale edges
of the laces), and the small model found nothing at the end. The first run named its layered file and did not hand it over, which is why such files now go along by themselves.

**Known and left open.**
- Opus looked in both, although the guide says that most wishes need none. Whether its looks are worth their time is not measured.
- That it is right more often than one program without any of this is not measured.
- The goals are the program's own. If it reads the wish wrongly, only the question about the wish itself can say so.
- `rim`, `color`, `rest` and `fill` are run by the tools themselves on their own work ([record](2315-a-program-at-the-python-desk-may-call-the-app-s-tools-for.md)), and what they find counts here only where it is seen in the result. For what a program does with numpy alone they are
  not called: it does not say which of its names is the mask or the place.
- Whether words are pixels is told from the program's text and from names. Words that came with a photo, or in another language than the few it knows, are not noticed.
- Files that a later stage saved are still in the folder when an earlier one is done again.
- The copies cost memory: a program with many large pictures of its own comes to the limit sooner.
