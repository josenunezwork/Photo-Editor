# ADR draft — From the command line, a model may do a wish by one Python program, and only the stage at fault is written again

Decided by the owner, 31 December 2026 (hard work belongs on the desktop, in stages); the form of the program, the check and the redo were decided by the lane that built them.
It opens the door that the record of the Python desk ([draft](draft-pydesk.md)) had left shut. The app has none: this is the command line alone, on macOS alone.

**Why.** A model that looked at its whole result and went on, up to six times, was right hardly more often than one that wrote its program once. Most wrong results had one step at
fault, and doing that step again mended most of them. So the model writes once. The stages are for our code: it runs them one by one, knows which one changed a place, and can go back to it.

**What may now happen.**
- `npm run ask -- python --in … --out … --say …` sends the words of the wish, small pictures of the photos, and what stands in the files of words beside them (a price list) to Claude. It says so
  first, with the most it may cost, and nothing leaves before the one yes. It goes by the person's plan or their key, as every wish of this command does; 60 cents at most, or what `--most` says.
- Claude writes one program in stages: Opus on a person's plan, Sonnet by key. Our code runs it in the lock of the desk. A stage that crashes is asked for again by itself, three times at most in a run.
- The result is checked once: by code, and by the small model, asked twice side by side, against the program's own goals and seven narrow questions, with the changed places enlarged.
- A finding goes to a stage: the one that the model names, unless code sees that the place was last changed before it. That one stage is written again, and it and those after it run again; twice
  at most. The new result takes the place of the old one only if less speaks against it, and two looks, one in each order, find it better at the place and no worse as a whole.
- The run ends as done, in doubt with what is not true, or refused with why. Every result, stage, answer and price of it lies in `.ask/python` of the output folder.
- `--relay` sends to an address on this computer in the place of Claude, for trials.

**What still may not happen.**
- Nothing is called done that nobody could look at.
- No program of a model runs where results are measured and shown: that is a process of its own.
- A check by code that does not fit the wish is not held against the result. `ground` and `thing` count only where the program's own goals speak of a plain ground or of a thing that stays as it is,
  and where nothing is laid on it; the signs of `pasted` only say where to look.
- A relay is never sent the person's key, and an address that is not on this computer is refused.
- No file that is there already is written over, and nothing changes a document.

**How a stage is gone back to.** Before each stage the names in memory are copied, with every picture that a stage could change in place; one that stayed as it was is copied once. Where
something cannot be copied, the process starts again and runs the earlier stages, with their costly calls out of the store.

**The guide** is made from the help texts of the package `cg`, so a function that is added is in it. It stays under 3,000 letters: each function is told as fully as there is room for, and if not even the
calls fit, it fails.

**What was measured.** Two wishes of several steps on sample photos, one run each, Sonnet writing and Haiku looking: a price picture in 30 seconds for 4 cents, 3 answers, no finding; a poster in 67 seconds
for 14 cents, 13 answers. In the poster the feet of the dog were cut by a bar. The stage of the layout was done again and they were whole; a second redo, of the fur's edge, was not better and was not
kept, so the run ended in doubt.

**Known and left open.**
- That it is right more often than one program without any of this is not measured.
- The goals are the program's own. If it reads the wish wrongly, only the question about the wish itself can say so.
- `rim`, `color`, `rest`, `fill`, `untouched` and `print_place` are not called at the end: they need the mask or the place that a stage meant, and a program does not say which of its names that is.
- Files that a later stage saved are still in the folder when an earlier one is done again.
- The copies cost memory: a program with many large pictures of its own comes to the limit sooner.
