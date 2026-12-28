# ADR 2147 — Draft ADR (`brushpick`): The app finds the places, the model picks one by its number

- **Status:** Draft (decided by `brushpick`, 2026-12-27)
- **Context:** Small models know what is wrong with a photo, but the points they place lie beside the thing. An outline that the app measures in the photo is better than one that a model guesses.
- **Decision:** When a wish plainly names a stain, a gray patch, a dark face or a missing shadow (`HAND_FAULTS` in `src/lib/hand/contract.ts`), the app looks through the whole photo for it (`src/lib/hand/offerPlaces.ts`), without a hint from the model. It offers at most six places, numbered in reading order. Each is drawn as a thin line with its number into the picture of the whole photo. The model answers `{"what": "stain", "pick": 3}`, and `strokePicked` turns that into an ordinary stroke with the outline and amount that were measured. One correction is possible: `"resize": "larger"` or `"smaller"`, or another number. If no number fits, the model places the stroke itself, as before. The command line does the same with `look PHOTO --find KIND`.
- **Looking again (`brushpick2`, 2026-12-27):** A small model does not see that its stroke left a rim or missed. After each stroke the app compares the photo before and after (`src/lib/hand/lookAgain.ts`) and says at most three plain facts: the place still stands out, the stroke left an edge of its own, it ran over something else, the grain is gone. They go to the model with the other measured numbers, and nothing is mended without it.
- **Stain order (`plainstain`, 2026-12-27):** Stains are numbered surest first instead of reading order so the plain stain gets #1 ahead of fainter or smaller ones.
- **Left out:**
  - `glare` was built and came out right 0 of 3 times on photos nobody had looked at, so it is not in the list.
  - Scratches, spots and drawn lines were found too rarely (1, 2 and 4 of 6). Cables are placed well enough without numbers.
  - Their code is not in the app. The finder for glare is in this branch's history.
- **What may now happen:** The app looks for these three things on the device, in a worker of its own (`handFind.worker`), after the person pressed Send. For a dark face it uses the face finder that is already in the app.
- **What still may not happen:**
  - No new tool and no new power: every picked stroke passes `readHandPlan` like any other, and a face only gets light.
  - Nothing more leaves the device. The lines and numbers are drawn over the picture that was sent before too, after the same Send. They are never drawn into the photo or the draft.
  - Nothing stays without the person's **Keep**; one Undo takes it back.
  - Strokes with an outline and an amount of their own do exactly what they did.
