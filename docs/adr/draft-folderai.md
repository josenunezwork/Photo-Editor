# ADR draft — On the command line a model mends one photo at a time, and what a wish worked out is proposed as a recipe

Decided by the lane that built it, 31 December 2026, within the words that the lead set in
[ADR 2282](2282-ask-on-the-command-line-has-one-first-word-for-each-thing-a.md). It builds the two parts that record calls not built.

**What may now happen.**
- `mend` sends each photo that failed to the person's Claude, one by one: the photo and what was made of it as small pictures, enlarged parts of both,
  the program and knobs it was made by, and why it failed, in a person's own words where they said no in `review`. Nothing of another photo goes along.
- What the model writes runs in the same closed box with the same photo tools. Code measures what comes out and two looks judge it, as at the desk of the
  app. The row says `by: mend`. Twelve cents a photo at most; the most for all is said first, with the one question.
- `--keep-as NAME` turns the line of a wish into one function with knobs: ground, size and share where the line names them, and `own.box` for a place that
  was read off one photo. Over a few photos code proves it on each of them with no model. Over a set the looks at its photos count.
- Groups whose recipes differ only in what their thing is called come out as one recipe.

**What still may not happen.**
- No recipe is kept by itself. `--keep-as` gives the name; the word is a yes at the terminal once the results are there, or the command `keep`.
  `--yes` answers the question about the money and never this one.
- A photo that a mend did not help is not sent again unless it is named after `--only`, and the picture it had stays its picture.
- The commands that ask no model are as they were.
