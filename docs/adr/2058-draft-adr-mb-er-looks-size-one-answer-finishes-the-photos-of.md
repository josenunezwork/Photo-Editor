# ADR 2058 — Draft ADR mb-er-looks-size: one answer finishes the photos of a Look run whose product is too small

Status: draft (lane mb-er-looks-size, 2026-12-23). The Look file, the project screens and the catalogue
release are unchanged.

## What was wrong

A Look enlarges a product at most 1.25 times, unless it sets another limit. A photo that needs more is held, even when nothing
else is wrong with it. In a trial of 278 real shop photos, 33 were held for this reason alone, and the only way on was photo
by photo. The catalogue release already finishes such photos, but its steps were part of the release and came with what it
does to logos.

## Decision

1. **A person answers once for the run.** `method run --small-photos` takes `ask` (the default, and what happened before),
   `finish` (the size asked for, the product smaller in the frame), `larger` (the release's limit of 1.5 instead of the Look's)
   or `keep-size` (the product at its own pixels).
2. **An answer touches only the photos held for size alone.** A photo the Look finishes comes out byte for byte the same with
   any answer. A photo held for something else stays held, and so does one that fails a check once it has been resized.
3. **The size asked for is kept.** `finish` first tries the largest product the Look's limit allows, then the product's own
   size. It never makes a smaller picture. What still does not fit is held.
4. **An answer belongs to the run, not to the Look.** It is stored in the run's settings and its receipt. Going on with the
   same folder and another answer asks for `--resume`, and then makes every photo again.
5. **The run says it.** Without an answer it ends with one line: how many photos only need this answer, and which flag to add.
   With one, each photo it finished carries the product's scale and margin, and the run ends with one line on what was done.
   The line follows the options of the run: it never names a change that the same command would refuse, so a run with
   `--baseline` is offered `keep-size` and one with `--allow-smaller` is told to replace that option.
6. **One place holds the steps.** `methodSmallPhoto.ts` holds the answers and the release's steps, moved there unchanged.
7. **Ctrl+C stops a run cleanly.** The first press starts no new photo and lets the photos in hand finish, so the same command
   goes on where the run stopped. A `--fresh` run that has started over goes on without that option, and the message says so.
   The second press ends at once.

`methodRunAnswers.ts` also names two answers that no run takes yet: what to do with things beside the product (`beside`) and
with pictures of several pieces (`pieces`).

## Why `--allow-smaller` stays

It is not the same as `finish`: it may give a smaller picture than the one asked for. The release is built on it, and saved
runs recorded it. The two cannot be given together. `finish` cannot be given with `--baseline`, which sets the product's place
inside the margin that `finish` would change; `larger` and `keep-size` can.

## Trade-offs

- `finish` gives pictures in which products differ in size. In the trial they filled 35% to 85% of the frame.
- `larger` still holds a photo that needs more than 1.5 times. The note at the end says so.
- After Ctrl+C a photo in hand that needs the large on-device model can take a minute on a busy machine. The second press is
  for that. The processes of a run now have their own process group, so that Ctrl+C reaches only the command; they end when it does.

## Not done

The project screens do not ask this question yet, and `beside` and `pieces` have no effect.
