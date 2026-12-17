# ADR 0291 — ADR — Draft — Ask and the image engine share one drawn glyph family and one motion grammar, and never claim a draft that is not there

## Status

Proposed by lane mb-ax-round, decided under the owner's delegation on 2026-12-17. Builds on
[0112](0112-graphite-theme.md) (theme) and the energy marks added in December 2026.

## Context

The owner asked for the assistant and the image engine to look "dynamic, alive, and easy to work with", with
"better tasteful svgs". A survey of the Ask panel, the engine's progress and failure surfaces, the marks drawn over the
photo and the engine's project screens found three things:

- Stock icons stood in for the assistant's own ideas (a kind of edit, a phase of work, an outcome, where a request
  goes), with mixed stroke weights and sizes, and many states had no picture at all.
- State changes were often a swap of words. Where things moved, each surface had its own durations and curves, and
  several loops ran whether or not work was happening.
- Some marks and sentences could say more than the app knew. The clearest case was older than this round: with no
  engine connected, Ask answered a request it could not do with "Here is the on-device version" before any draft had
  been tried, whether or not one appeared.

## Decision

**One glyph family.** `src/ui/primitives/askGlyphs.tsx` (with `askSpark.ts`, `askStatusGlyphs.tsx` and
`askAreaGlyphs.tsx`) holds the drawn glyphs for Ask and the engine: a 16-unit grid, 1.5 stroke, round caps and joins,
`currentColor`, built around the Ask spark. A surface that needs a glyph for an assistant idea takes it from the
family or draws a local one on the same rules; it does not import a stock icon for it. A glyph fills its optical box
at the size it is shown, so a drawing made for the inside of a ring is redrawn, not reused bare.

**One motion grammar.** `src/theme/motion.css` and `src/ui/primitives/motion.ts` hold the durations, curves, the
named motions (reveal, dismiss, confirm, launch, nudge) and the `mo-press` class. Motion explains a change of state and
then rests. A loop runs only while the thing it describes is happening, shares one tempo, and pauses while the tab is
hidden. Reduced motion gets the end state with no movement. Movement is transform and opacity; inside a glyph a stroke
may also draw (`stroke-dashoffset`) and a small SVG part may shift. `motion.ts` imports nothing from the Ask or engine
chunks, so boot chrome may use it.

**A mark says only what the app knows.** A turn is marked Kept only while that Keep is still in History and only on
the turn that was kept. The engine chip says "Not checked yet" until something has looked, "Checking" while a check
is in flight, and makes no "on this device" claim while an engine is connected. The Send button's route glyph follows
the same route decision Send uses. The chip starts no engine check by itself; a click may.

**The on-device reply is an offer until there is a draft.** When Ask cannot do a request without the engine, it says
what it can do on this device. If nothing could be drafted it says that nothing changed, and names the image engine
only when the row shows a way to set it up or open it. An earlier draft still on the photo keeps its own line. It no
longer says "Here is" before a draft exists.

**New ways to act, all presentation.** The composer gains a Send button that shows readiness and route, example
requests that can be accepted with the arrow key, a `/` list that writes words into the box, a reference pill and a
chip for the marked area that lights with a tag on the photo. The thread gains turn and outcome marks, ask-again,
a change list, next-step chips and scroll cues. The engine rail gains drawn phase glyphs, a plain-words live line,
the parts of the request ticking off, a visible queued follow-up and a Stop control. Engine problems carry the one
existing fix as a button. Project screens gain a strip of the photos being made, one tally bar, drawn hold reasons
and authoring steps.

## What may now happen, and what still may not

- Nothing in this change sends more off the device, spends, pairs with an engine, changes consent or recipients, or
  changes what Keep, Discard and Undo do. An animation never delays or gates Send, Keep, Discard or Undo.
- Copying the engine's restart command makes the app look for the engine again; it does not pair. Pairing still
  waits for the person.
- The `/` list, next-step chips, ask-again and the change list write words into the box. They send nothing.
- Small behaviour changes came with the review fixes: Tab no longer picks the highlighted `/` verb (Enter does), the
  open-photo drop target stays dark for a drag the browser lists with no image file, a check the person starts shows as checking for at least
  400 ms, turn marks are matched by turn id, and the draft bar's exit plays only after Keep or Discard.

## Consequences

- New assistant surfaces start from the family and the grammar; a local duration, curve or stock icon there needs a
  reason.
- The chunk-policy test gained entries for the new engine files, and its import walker skips stylesheet imports.
- Visual quality was checked by eye in the running app at 1440x900 and 1280x720. States that need a live engine were
  looked at on specimen pages with made-up data, not in a real run.
