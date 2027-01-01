# ADR draft — The Python desk clears a thing off uneven ground as the app does, with its larger fill where that is on the Mac

Decided by the lead, 31 December 2026; how the model is run and when it is kept was decided by the lane that built it.
It adds to [the desk's tools](draft-pytools.md) and uses the chain of [ADR 2234](2234-ask-takes-a-thing-off-its-ground-with-the-app-s-own-fill.md) and [ADR 2289](2289-clearing-a-thing-away-tells-whose-shadow-is-whose-and-says.md).

**Why.** On boards, cloth, sand or a patterned floor `cg.clear` laid only the light of the ground into the place. That shows at once, and its help sent programs to `cv2.inpaint`, which did worst of all ways that were measured.
The app has had better ones for long.

**What may now happen.**
- On ground that is not even `cg.clear` asks the app's own chain (`clearAway`): the soft shadow gets its light back, lines go on, the ground is copied from beside the place, and of all ways the best is kept (`desktop/scripts/askHarness/pyDeskFill.ts`).
  With `shadow=False`, or for a mark of many pieces, the same filling works inside the mask and four pixels around it, and nothing farther changes.
- Where the app's larger fill (Big LaMa) is on this Mac, each place is drawn by it, too, and the app's own rule keeps the better of the two (`fillHere.ts`). Where its picture has less than 0.85 of the fine texture of the photo there, it gets the photo's grain.
- The model runs in a hidden page of Electron beside the desk's lock (`graphicsModels.ts`), in the app's own code for the graphics chip. The page reaches no address and no file but its own. It opens at the first place, ends after a minute without work, and a place that it
  does not fill within 20 seconds is filled without it. Its file is read by length and SHA-256 at each start. The locked Python gets no new right.
- `npm run desk:models` brings the file. It says from where and how much, and fetches only after a yes, by the code and from the address that the app uses. `--from` takes a file that is here already. 204 MB are fetched and 102 MB kept, in the folder of the models of the command line.
- A filling that shows is given back all the same. `.ok` is false then, and `.why` says what shows and where, in the photo's own pixels. The soft filling is left for places where no ground can go on.

**What still may not happen.** Nothing is fetched by a call, nothing leaves the Mac, and nothing is paid. Bytes that are not the model's are neither kept nor run. Without the model all works as said above, and `.why` names the command that brings it.

**What changed in the app's own chain.**
- Where a wall meets a floor, the shade of the wall could be taken for the shadow of the thing, and the line between them went with it, unseen by the checks. A line of the photo that goes where only its light should come back is a fault now (`wipedLine`), and the next way is taken.
- Whoever asks for it (`isShown`) gets the least faulty filling beside a refusal. Ask does not.

**What was measured.** A thing with a soft shadow was laid on bare ground whose picture is known: 12 grounds, then the nine uneven ones and eleven with a line, an edge or a pattern through the place, at four places each.
74 places came out of it, of which 71 were filled softly before. Light: how far off it is on average, in steps of 255. Texture: the share of the fine texture; lines: of the larger pattern that is kept, 1 as in the photo.

| the 71 uneven places | before | the chain | with the larger fill |
|---|---|---|---|
| light | 10.6 | 6.7 | 6.3 |
| worst light | 32 | 21 | 18 |
| texture off by | 0.26 | 0.12 | 0.14 |
| seam | 22.8 | 16.2 | 13.6 |
| lines | 0.05 | 0.65 | 0.65 |

Even grounds come out to the byte as before. Seven places are farther from the truth in their light than the soft filling was: veins of marble, folds of a cloth and sand, which nobody can foresee; seen by eye they look like ground, and the soft ones did not.

Chosen blind from 48 pairs, the larger fill with the missing grain was clearly better in 18 and clearly worse in 5, two of which the app's rule takes back.

GAPS

**What stays open.** The app's page lays grain over the larger fill only where it was enlarged. The same missing grain would help there, but the worker that fills a selection has no room left for it.
