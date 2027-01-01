# ADR 2314 — A program that is mended is not written whole again, and two results are compared while the new one is looked at

Decided by the owner, 31 December 2026: find where the seconds go in saved runs, take the largest cause away, lose no quality. How it is done was decided by the lane that built it.
It changes how the command of [the Python program](2310-from-the-command-line-a-model-may-do-a-wish-by-one-python.md) asks for a mend. What is sent, to whom, and what a run may cost stay as they were.

**Why.** Of 24 saved runs, about two fifths of the time with Opus went into the first program and a fifth into the answers after a doubt. Since programs are no longer asked for in stages, each such answer
was the whole program once more, of which most stays letter by letter as it was. About half of the time of an answer is the letters of the code, the rest is thinking.

**What happens now.**
- A program, or a stage, of more than 2,000 letters is mended by its changes: old lines and the new ones in their place. The model sees all that it saw before, thinks as much as before, and may still write all of it
  anew where most of it becomes another. Shorter code is written whole, as before.
- A change counts only if its old lines stand in the code exactly once. If one of several does not fit, or the answer breaks off in its middle, none is laid in, and the whole code is asked for, once.
  So a program is never run with half a mend.
- A part of the code never takes the place of the whole. An answer without the marks of a change is taken for the whole only if nothing shows that it is a part: marks that are set in, a diff, a word that something is
  left out, no handing over at the end, a name that only the old code made, or, where changes were asked for, less than half of its length. Where the whole was asked for, an answer of at
  least two thirds of the old length is the whole, whatever its names or dots, unless it holds marks of a change or a diff. Else the program stays as it was, and the next question still shows it.
- Every question to the writer for a mend counts, whatever its form and whether its answer could be used: three after crashes, two after doubts. An unfit answer uses one of them up, and nothing runs again for it: the next question is asked at once.
- After a doubt, the small model looks at the new result and compares it with the old one at the same time, not one after the other. The new result is taken only if both speak for it, as before. Where the comparison
  does not, the look at the new result is broken off: it could not change anything any more. With an API key a question that is broken off may have to be paid all the same; the record of the run counts it.

**What stays.** The number of looks, of tries and of questions to the writer before a run ends, the thinking of every model, the checks by code, and the rule by which a result is taken.
Where code found the fault, the comparison comes after the check, as before.

**What was measured.**
- The answers that 24 saved runs had kept were given once more to the command before and after, in the place of the model, and the looks were stood in for. All 24, by stages and as one program, gave the same files to
  the byte, the same findings, the same facts and the same end. In one of them by stages the
  new command did not run an answer that the old one ran and that could only crash. That covers changes that fit, made by code from the saved programs, in 12 of the 24 runs as one program and 2 by stages. It does not cover what a model really answers, changes that do
  not fit, a look that is broken off, or a comparison that says no: these are held by tests with made-up answers.
- As one program, about 234,000 letters were written for mends instead of 307,000. These are the shortest changes that code can find, so a model saves less.
- What needs no model takes as long as before: 13.3 s and 13.5 s in the median run, three times each, and 324 s both times for all 24 together. That was measured before parts were told from wholes, which reads text and runs nothing.
- Of 78 saved rewrites each was known as a whole. Of the 576 parts in which they differ from the code before, none was taken for a whole where changes were asked for. Where the whole was asked for,
  40 would be: 39 for one stage of several, and one, longer than the old program, for a program in one piece.

**Known and left open.**
- How many seconds a wish gets shorter with a real model is not shown. It has to be measured on many wishes, and with it whether a model mends as well by changes as by writing anew.
- A stage that is written anew with less than half of its length, where changes were asked for, is asked for once more. One of the 78 rewrites was such a one.
- Names are read from the text and not by Python, so some right programs are still refused. Where the whole was asked for: one shorter than two thirds of the old one that gives names as pairs in brackets or after a
  semicolon, calls a function of Python whose name the old one had used for something else, or begins a line with dots; and one of any length with a line that looks like a mark or a diff. If each answer is so, a crash ends
  without a result. Where changes were asked for, the same right program in any length costs one question, and the next one asks for the whole.
- Where the whole is asked for, a part can still be taken for it: of two thirds or more whatever it uses, and, for one stage of several, of more than a quarter if it uses no name that only the rest makes. What the lost lines
  did is then gone, and no check by code knows that it was meant: a coloring was lost so, and the run said that it was done. Only the look can catch it.
- The first program is now the largest part, and nearly all of that is the model itself.
- Where a person's own program is run again with a new last stage, six stages on 12 megapixels take about 4 s, of which 1.6 to 2.2 s bring the stages before it back. It was left as it is.
