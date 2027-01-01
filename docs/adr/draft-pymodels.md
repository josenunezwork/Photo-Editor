# ADR draft — The Python desk clears a thing off uneven ground as the app does, with its larger fill where that is on the Mac

Decided by the lead, 31 December 2026; how the model is run and when it is kept was decided by the lane that built it.
It adds to [the desk's tools](draft-pytools.md) and uses the chain of [ADR 2234](2234-ask-takes-a-thing-off-its-ground-with-the-app-s-own-fill.md) and [ADR 2289](2289-clearing-a-thing-away-tells-whose-shadow-is-whose-and-says.md).

**Why.** On boards, cloth, sand or a patterned floor `cg.clear` laid only the light of the ground into the place. That shows at once, and its help sent programs to `cv2.inpaint`, which did worst of all ways that were measured.
The app has had better ones for long.

**What may now happen.**
- On ground that is not even `cg.clear` asks the app's own chain (`clearAway`): the soft shadow gets its light back, lines go on, the ground is copied from beside the place, and of all ways the best is kept (`desktop/scripts/askHarness/pyDeskFill.ts`).
  With `shadow=False`, or for a mark of many pieces, the same filling works inside the mask and four pixels around it, and nothing farther changes.
- Uneven ground is filled in that second way, too, and the less strange of the two fillings is kept, told as the app tells it. Somebody far off throws no shadow, but the sea and the sand in a rough mark are darker than the sky and passed
  for one; then the ground around got light that it never lacked, and a pale patch stayed. Where a shadow did get its light back, the second way would leave it standing, and has to be clearly less strange.
- Where the app's larger fill (Big LaMa) is on this Mac, each place is drawn by it, too, and the app's own rule keeps the better of the two (`fillHere.ts`). Where its picture has less than 0.85 of the fine texture of the photo there, it gets the photo's grain.
- The model runs in a hidden page of Electron beside the desk's lock (`graphicsModels.ts`), in the app's own code for the graphics chip. The page reaches no address and no file but its own. It opens at the first place, ends after a minute without work, and a place that it
  does not fill within 20 seconds is filled without it. Its file is read by length and SHA-256 at each start. The locked Python gets no new right.
- `npm run desk:models` brings the file. It says from where and how much, and fetches only after a yes, by the code and from the address that the app uses. `--from` takes a file that is here already. 204 MB are fetched and 102 MB kept, in the folder of the models of the command line.
- A filling that shows is given back all the same. `.ok` is false then, and `.why` says what shows and where, in the photo's own pixels. The soft filling is left for places where no ground can go on.

**What still may not happen.** Nothing is fetched by a call, nothing leaves the Mac, and nothing is paid. Bytes that are not the model's are neither kept nor run. Without the model all works as said above, and `.why` names the command that brings it.

**What changed in the app's own chain.**
- Where a wall meets a floor, the shade of the wall could be taken for the shadow of the thing, and the line between them went with it, unseen by the checks. A line of the photo that goes where only its light should come back is a fault now (`wipedLine`), and the next way is taken.
- Whoever asks for it (`isShown`) gets the least faulty filling beside a refusal. Ask does not.

**What was measured.** A thing with a soft shadow was laid on bare ground whose picture is known: 12 grounds, nine of them uneven and tried at three more places, and eleven with a line, an edge or a pattern through the place, at four places each.
Of these 83 places 77 were filled softly before. Light: how far off it is on average, in steps of 255; texture: how far the share of the fine texture is from 1; lines: the share of the larger pattern that is kept.

| the 77 uneven places | before | the chain | with the larger fill |
|---|---|---|---|
| light | 11.0 | 7.2 | 6.5 |
| worst light | 33 | 22 | 19 |
| texture off by | 0.27 | 0.12 | 0.14 |
| seam | 23.3 | 17.3 | 14.1 |
| lines | 0.05 | 0.65 | 0.66 |

The other six come out to the byte as before. In nine places the light is farther from the truth than that of the soft filling, in one of the two ways or both: veins of marble, folds of a cloth, a rug in a shadow, old boards, sand and a shore, which nobody can foresee.
Seen by eye they look like ground, which the soft ones did not, or `.ok` is false.

The chain of Ask itself was held against the one of before on the same 83 places: 82 come out to the byte as before, in the same time, and the one that differs is the line that went (light 6.2 before, 1.3 now).

Chosen blind from 48 pairs, the larger fill with the missing grain was clearly better in 18 and clearly worse in 5, two of which the app's rule takes back.

On the sample photo of a beach somebody far off and the mirror image, outlined closely, are gone without a trace, and so is the dog with its shadow, with the larger fill.
The same person was set at five other places of that shore, where the photo itself is the truth, and marked in six ways, from a close outline to a wide box: 30 marks. With the first way alone four of them left a pale patch (light off by 12 to 23); with the choice
none does, and the mean went from 5.0 to 3.0. On the grounds above the choice changes one place of 80, for the better.

With `shadow=False` on 23 of the grounds, the 21 masks that held the shadow and were filled anew came from 10.4 to 5.9 in light and from 0.09 to 0.74 in lines, 19 letterings with a ring from 5.6 to 3.3 and from 0.27 to 0.70. Ground without a pattern keeps the soft filling.

Seconds of a call as a program sees it, with the look of the tool at its own work in it: the first, later ones, and the same call again.

| | 2 megapixels | 12 megapixels |
|---|---|---|
| with the larger fill | 5.4, then 4.4; 0.5 | 8.6, then 8.5; 1.0 |
| without it | 3.8, then 3.3; 0.5 | 6.9, then 6.4; 1.0 |

The page takes 0.27 GB of memory of its own beside 0.2 to 0.3 GB that Electron shares among its processes, and gives all of it back after a minute.

**What stays open.** The app's page lays grain over the larger fill only where it was enlarged. The same missing grain would help there, but the worker that fills a selection has no room left for it.
