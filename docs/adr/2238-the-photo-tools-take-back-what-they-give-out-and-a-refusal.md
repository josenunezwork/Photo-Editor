# ADR 2238 — The photo tools take back what they give out, and a refusal of our own never costs a good result

Status: proposed, lane boardfix, 30 December 2026. It works only in the new Ask, which is off unless a person turns it on.

## What was decided
- **A place counts in every form in which the kit gives one** (`programBox/kit/places.ts`): four numbers, a box by its sides as `areas` returns it,
  an outline, or a thing that `traced` drew. An empty `keep` keeps nothing. Up to 60 small places go in turns of twelve. In the recorded runs about 75
  programs were sent back for such a form alone, and each one cost a whole new program.
- **A cloth, a wall or a ground gets a new color by its place** (`kit/mainColor.ts`), without a cut-out: what has the main color of that box changes.
  A box that is mostly white, gray or black is refused, for nobody can tell whether the ground or the print is meant.
- **Where the ground shows through a thing is asked, not guessed.** By color alone, a gap in a handle and print of the same color are one and the same.
  The tool names such places once; the writer, who sees the photo, says which are gaps. Print and flowers stay.
- **One photo of a set is judged for itself.** Light and color for many photos do not go through the set of cut-outs, a look at one is told that it is one of many,
  and its size is held against its own photo.
- **A later "cannot" does not take away an earlier good result**, and a gentle change of light in the whole photo counts as something done.
- **A crop that cuts lettering or a thing is told to the look**, and cropping a title off is no answer to "take it away".
- **The program box opens a second time** when the first page does not come up on a busy Mac. Its rules and its closed doors are unchanged.

## What was not done
- No measure tells a brown boot from pink paper by hue: things of a like color still need `keep`.
- No new question to a model, no new limit, nothing new sent or stored.
