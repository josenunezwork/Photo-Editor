# ADR 2243 — What the free runs did by hand over and over is one line in the kit

Counted over 240 free runs: most misses were rims (a haze, a step, a bite) and places on an uneven ground, and the small model
wrote twenty lines for each where the large one wrote five. So the kit does these, on the device, without a paid call:

- **`maskOf(photo, place).letters()`** (`kit/strokes.ts`): only the letters, lines or thin marks there, to the pixel.
- **`clear(photo, mask)`** (`kit/clearMask.ts`): exactly what the mask covers goes; the light runs through from rim to rim and the
  ground's own grain lies on it. The older `clear` with a box stays the way for things on an even ground.
- **`traced` with a few rough points** (`kit/pulledLine.ts`, `kit/traced.ts`): the line asks what lies on both sides of it, so it does not
  go over a gap to the stronger edge of the next thing, and the rim comes out even.
- **A hazy rim is drawn anew unasked** (`kit/withoutHaze.ts`, `kit/rimPath.ts`), as one even line, only where all of this holds: the cut fades
  over more than about five pixels, the edge in the photo is faint, the ground beside it is even, and the thing is not out of focus.
  It replaces the mender of `kit/evenRim.ts`, which left crumbs on cloth and skin.

Tried and taken out again: a sheet with the whole rim for the model to read, and a cut that nobody but the model judges. Both cost
time and won nothing in the trial.
