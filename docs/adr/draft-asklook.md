# Draft: a finished picture is looked at close before "Done"

Status: draft, lane asklook, 29 December 2026. In the measuring harness only (`runWishes.ts --looker`); nothing in the app calls it yet.

**Why.** Of 39 results that the judges called right, a person would have sent 5 back: a ring where a shadow was, a rest of a red stroke, a white rim, gray corners, a white strip. Whoever wrote the program saw only a small sheet, and nearly every wrong result said "Done".

**What.** `src/lib/automation/askLook/`:
1. `signs.ts` finds by program, for nothing, where a result may be bad: a new hard edge where the change ends, a rest in the old color, old ground on a cut-out's rim, an even strip along a side. A sign is no verdict: words that were asked for make new edges, too.
2. `pairs.ts` cuts at most six close pairs, before and now, with the cutting code of `askChain/shown.ts`.
3. `look.ts` asks the small model, which did not make the picture. An answer that cannot be read means "nobody looked", never "fine".
4. A doubt leads to one more program that starts again from the given files. The result with fewer pictures in doubt is kept.
5. `done.ts` holds what the "Done" rests on: what was made of what, files that were opened and left or never opened, pictures nobody checked, and each doubt with its close pair. Why a file was left is the writer's to say; the program only knows whether it was opened.

**Limits.** At most six pictures of one answer are looked at; the rest is named as not checked. A Photoshop file whose words were changed still draws the old ones, so the looker is given the layer list and goes by that.

**What is sent.** To the model provider: the wish, file names, the result and its source at up to 640 pixels, up to six close pairs at full sharpness (480 pixels for each half), other given pictures small on one sheet, and changed lines of a layer list. Whoever connects this to the app must say so where the person presses Send.
