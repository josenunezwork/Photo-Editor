# ADR draft — The checks by code have a Python twin, held to the app's own answers

Decided by the lane that built it, 31 December 2026, for Ask's work in Python on the desktop. The tools of `cg` run some of them on their own work
([record](draft-pytools.md)), and the end check runs others; the app's own checks are
unchanged and stay the measure.

**What may now happen.** `desktop/python/cg/check` measures a result after a step, with numpy and OpenCV alone. Each check takes pictures and masks and gives
`.ok`, one sentence with the place, and its numbers.

| Check | Not ok when |
|---|---|
| `changed`, `not_empty` | the result is the photo as it was; nothing but a ground is left |
| `unasked` | another shape, or a thing moved, resized or softer; another place took a color |
| `untouched` | something beside the mask changed |
| `color` | old color left, spilled, in spots, or not the color asked for |
| `rest`, `fill` | the thing still stands there; a piece, a patch or a smear is left; an edge of the ground breaks off in the place |
| `rim`, `whole` | the rim lies on no edge or is ragged; the photo cuts the thing off, or it stands aside of its foot |
| `pasted` | a new hard edge, a rest, the old ground on a rim, a strip |
| `thing`, `ground` | a bite, another color or softness, which in a new color is told by how fine the detail is; an uneven ground, or some of the old one |
| `print_place` | the print is not to be seen, or off its place |

**How it is held.** `tests/check/cases.py` makes the cases from the sample photos and from drawn pictures, good ones and spoiled ones.
`scripts/pythonChecks/writeAnswers.ts` has the app's own code answer them into `answers.json`. The test makes the cases again, knows by a print of their
bytes that they are the same, and wants the same verdict, the same faults at the same places, and numbers within 0.00001. That is room for sums added up in
another order and held in 32 bits. When one of the app's checks changes on purpose, the answers are written anew and the port follows.

**What still may not happen.**
- A check that means something else than the app's under the same name does not ship.
- No picture of a case is kept in the repo.
- A guess is not a fault: what the app holds for less than half sure is told in `.faults` and does not make a result not ok.

**What was measured.** 526 cases, no difference. The largest gap in a number that both give is below 0.000001. On 137 of them made again at 13 megapixels there was no difference
either. A check costs 9 to 500 milliseconds at 12 megapixels. OpenCV's own way of making a picture smaller had to go from two checks: it reckons its share in
32 bits, which moved the strength of a faint pattern by 0.00005.

**Mended after a second reader, on both sides alike.** Four verdicts were wrong, and the app's own checks had the same faults:
- Nothing taken away was called gone, for only new edges and new steps of light were looked for. Now a color in the mask that the ground around has nowhere, and that is nearer to what stood there than to the ground, is a rest of it.
- Half a thing in its old color passed, for a piece counted only by how much of its rim lies beside the new color. Now a large piece of the thing's main color that is as it was counts however it lies.
- Good dark colors were called softer, for a dark color has fainter detail; and a thing in nearly the color of its ground was called bitten. `keeps_color=False` now reads how much of the detail lies between one pixel and the next, and a bite
  has to end at an edge. With `keeps_color=True` nothing changed.
- A layer on clear ground was judged by the colors that lie hidden under what is clear. Now it is looked at on gray, as `color` did.

Not seen still: a thing that has nowhere another color than its ground, as white on white without a shade.

**Left out.**
- Whether a filling without a fault is only a guess (`isGuess`): the app tells it as a doubt and no fault.
- What only a whole set shows, as a ground unlike the others: that belongs to sets.
- What a finder says of its own cut, as pieces or a soft rim: it needs the finder. A hole in a mask is told and is no fault, for it may be a handle's opening.

**Not proven.** The verdicts are as good as the app's, and no better: whether they agree with an eye was not looked at here. The answers hold for the decoder
that read the samples on this Mac; where another one reads them otherwise, the test says so and does not pass.
