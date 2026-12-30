# ADR 2212 — What a writer of programs is told without being asked, and what was tried and left out

Status: draft, a developer's tool; nothing in the app calls a model for this. Lane askskills, 29 December 2026, on the owner's
question which habits of coding tools ("skills", checks, saved recipes, better errors) help a model write programs for a shop.

## Decided
- **Signs come from our own code, not from the model** (`src/lib/automation/programBox/kit/signs.ts`). After a program ran, four things
  are looked for in the files it made: copies in which nothing is changed, new words that nobody sees because a layer or its
  group is hidden, a layer that runs off the page now, and a file that lost half or more of the layers that were seen. A sign costs no tokens. It is handed to the
  writer with the result, and a runner that goes without a look takes one when it finds a line that begins with `Careful: `.
- **A sign is no verdict.** Nothing is dropped or refused by it: a complete set, a plain copy or an emptied file can be wanted.
  The writer decides, and may keep its result.
- **A program's own names win over those of the page.** `const words = …` was an error before; now that name is the program's.
- **An error says what was handed over**, not only what was expected, where a picture was expected.
- **One word of a line can take a color** (`setColor(color, {on})`; it was `words` until the lanes were joined).
- The runner keeps every program beside its results (`programs/<wish>/<number>.js`).

## Tried and left out
- **Checks the model writes before its program:** up to four times the tokens, and a check that was itself wrong threw a good
  result away. Our own signs found the same mistakes.
- **Saved recipes** (the nearest program that was right, shown with the next wish): no more right, a quarter more tokens.

## What it sends
Nothing new leaves the device: a sign names files and layers that the writer was given with the task.
