# ADR 0238 — Draft ADR: energy outside Ask (Look runs, Keep, samples being tried)

Status: draft (lane energyrest), 2026-12-08. Decided under the owner's delegation. Extends ADR 0235 and ADR 0236,
which limited the energy language to Ask.

## Context

Ask's work is shown by energy: light only while work runs, in the photo's tones, outside the photo, honest about
progress, nothing lit at rest. The project page showed the same kind of work differently: a turning accent ring and a
faint accent bar on each working tile, a blue progress bar for a Look run and for Keep All, a pulsing frame for a
sample being tried, and an accent dot on the band while results or a suggested look simply waited.

## Decisions

1. **Energy is the language for on-device and AI work everywhere**, not only in Ask. Ask's rule that work which is not
   Ask's must not light the Ask button holds: the primitives take `ask={false}` for that work, so the presence count
   the Ask button reads is unchanged.
2. **A working tile** gets a small energy edge beside its thumbnail (2 px light, 5 px bloom, 6 px halo, so it stays in
   the gap between tiles), tinted from the thumbnail and judged against the page. Only working tiles mount it. The run
   reports no per-photo fraction, so it travels. The caption's Working ring stands still; the edge is the one thing
   that moves.
3. **The band's dot becomes the energy mark** while a Look run or Keep All runs, filling with the settled share (the
   number in the band's words); before the first photo settles it travels.
4. **Known progress bars** of a Look run and of Keep All fill in the Ask hue instead of the action blue.
5. **A sample being tried** in the suggested look shows the energy edge around its After frame instead of a pulse.
6. **Less at rest.** Band stages that only wait for the person (ready, suggested look, first-run nudge) keep a grey
   dot. Import and export keep their accent dot (not AI work); attention stays warn.

## What does not change

Run, Keep and download logic; job records; automation modules; copy. Reduced motion keeps every state still.

## Not done

Per-photo progress inside a Look run and byte progress for the bundled and fetched on-device models: those signals do
not exist yet (see the lane report).
