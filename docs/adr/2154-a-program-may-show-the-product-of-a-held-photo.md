# ADR 2154 — a program may show the product of a held photo

Status: draft (2026-12-27). The lander numbers it. Builds on ADR 2145 (a person shows the product) and ADR 2076 (a named
reviewer answers for stuck photos).

## Context

Of photos taken in rooms, most are held because the product cannot be told from what is behind it. One act of a person
answers many of them, but nobody clicks through three hundred. A program that works on the run sees these photos anyway.

## Decision

- `method show` gives a program what the window has: a box, a numbered frame, a part added or taken away, one step back, the
  finished picture, keep or leave. It uses the window's own code for the outline, and the run's look and checks for the picture.
- Only a person starts it, for a finished `method run`. The command sends nothing. A program that opens its pictures sends them
  to its provider; the command says so each time, and the owner must have asked for it in that session. The app itself does not
  call anyone.
- Everything before the keep lies in a folder outside the run (`--pictures`). A keep writes the picture into `shown-products/`
  and its record; the run's own report stays as it is, so the photo stays held there. `--undo` brings the picture before it back.
- A keep needs two answers about the finished picture: what of the product is missing, and what is left that is not the product.
  Anything but "nothing" leaves the photo to the person, with that sentence.
- What a keep is worth follows the one switch of ADR 2076. While `AGENTS_MAY_ACCEPT` is off, an agent's picture is "suggested by"
  its name, in no package, until a person accepts it. A person at a terminal accepts at once. Nobody makes a photo Ready.
- Photos in which the device sees a person are refused, and so are photos it could not check, with a sentence that says which. Photos of rooms are allowed here, unlike in a review pack: they are what
  this command is for.

## What still may not happen

- No agent replaces or takes back what a person accepted, and an agent that failed the hidden checks of a run keeps nothing there.
- The command gives no authority over the open app, and no new sending.

## Before agents may accept

This way has no hidden checks: the second look stands in their place. Whoever turns the switch on decides about it here too.

Measured once with a small model (Haiku) on 56 photos of shops that nothing was tuned on: the app alone made 8, of them 6 right.
Of the 48 it held, the program kept 9, of them 6 right. That is 12 right and 5 wrong but accepted, against a goal of 18 and at most
2. So the switch should stay off. The two last looks refuse most faulty pictures and still let through a dark piece of table
under a dark product, a cut-off wire binding and an old shadow with a hard edge.
