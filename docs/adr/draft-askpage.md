# A wish is told only what it needs

Status: accepted. Decided by the lane askpage on 29 December 2026, on the owner's word "half the tokens for the same results".

## What was found
Counted over the saved runs of Haiku on 163 wishes: a wish cost about 12,000 tokens. 61 % of them were second looks: the model saw
what its program had made, and kept it or wrote again. Of 355 such looks 7 made a result right, 5 made it wrong, and 24 wrong results
were kept. The page of commands was the same for every wish, though photos never need layers.

## What holds now
- **The page is chosen by code** (`program/writerPage.ts`): photos are not told of layers, Photoshop files not of finding things on a
  photo. `PAGE.md` stays the one truth. A line the table does not know always stays, and a program that stopped gets the whole page.
- **A second look has a rule** (`program/lookWorth.ts`, `look: 'worth'`): only a picture, and a refusal the program came to by a test of
  its own. Everything else is looked at by our own code alone (`kit/signs.ts`), as the app does already. No writer in the app uses it yet.
- **A look costs less:** three questions instead of seven, on a sheet half as large.

## What may not happen
Nothing new is sent to anybody, and nothing is sent more often. The card still shows the very text that leaves, because the window and
the request call the same function. The box runs a command that the page left out all the same: the page tells, it does not forbid.
