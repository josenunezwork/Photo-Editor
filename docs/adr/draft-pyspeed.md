# ADR draft — A program that is mended is not written whole again, and two results are compared while the new one is looked at

Decided by the owner, 31 December 2026: find where the seconds go in saved runs, take the largest cause away, lose no quality. How it is done was decided by the lane that built it.
It changes how the command of [the Python program](draft-pyonego.md) asks for a mend. What is sent, to whom, and what a run may cost stay as they were.

**Why.** Of 24 saved runs, about two fifths of the time with Opus went into the first program and a fifth into the answers after a doubt. Since programs are no longer asked for in stages, each such answer
was the whole program once more, of which most stays letter by letter as it was. About half of the time of an answer is the letters of the code, the rest is thinking.

**What happens now.**
- A program, or a stage, of more than 2,000 letters is mended by its changes: old lines and the new ones in their place. The model sees all that it saw before, thinks as much as before, and may still write all of it
  anew where most of it becomes another. Shorter code is written whole, as before.
- A change counts only if its old lines stand in the code exactly once. If one of several does not fit, none is laid in, and the whole code is asked for, once. So a program is never run with half a mend.
- After a doubt, the small model looks at the new result and compares it with the old one at the same time, not one after the other. The new result is taken only if both speak for it, as before. Where the comparison
  does not, the look at the new result is broken off: it could not change anything any more.

**What stays.** The number of looks, of tries and of questions to the writer before a run ends, the thinking of every model, the checks by code, and the rule by which a result is taken.
Where code found the fault, the comparison comes after the check, as before.

**What was measured.**
- The answers that saved runs had kept were given once more to the command before and after, in the place of the model, and the looks were stood in for. All 24 runs, each with its stages and without them, gave the same
  files to the byte, the same findings, the same facts and the same end.
- What needs no model takes as long as before: three times each, 13.3 s before and 13.5 s after in the median run, and 324 s both times for all 24 together.
- From the saved times and the length of the changes one can reckon that the median run with Opus gets about 13 % shorter, and with Sonnet about 5 %. That is reckoned, not measured.
- Four wishes with Opus, once before and once after, all ended sooner with the new command. Only one pair took the same way: 239 s and 189 s. Four runs prove nothing about quality.

**Known and left open.**
- Whether a model mends as well by changes as by writing anew was seen in those four wishes only. A measure on many wishes has to say it.
- The first program is now the largest part, and nearly all of that is the model itself.
- Where a person's own program is run again with a new last stage, six stages on 12 megapixels take about 4 s, of which 1.6 to 2.2 s bring the stages before it back. It was left as it is.
