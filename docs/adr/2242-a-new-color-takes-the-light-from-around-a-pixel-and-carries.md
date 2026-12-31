# ADR 2242 — A new color takes the light from around a pixel, and carries the stuff of the thing along

Decided by the lane `finecolor`, 30 December 2026, on the owner's page of that day: `recolor` must keep what makes a surface real.

**Before.** The curve that turns old light into new light was put on each pixel by itself. Measured on the originals, that made two faults:

- White to dark: nearly everywhere the noise shrank to about a half. Only where a pixel counted as a gleam did it grow, two to five times, because the
  noise alone decided which pixel was one. On a white candle in dark red the step from pixel to pixel went from 1.1 to 2.8 on the lit
  side: the gray grain. Knitted and woven cloth glittered for the same cause.
- Black to light: the dark side was stretched about 2.4 times, noise and all, and the lit side pressed to a quarter: leather lost its pores.

**Now** (`kit/surface.ts`, called by `kit/recolor.ts`):

- The curve is asked for the light around a pixel, not for the pixel. Print and the ground at the rim do not count there; a strong edge
  counts as light, so it gets no seam.
- What a pixel differs by from that light is texture. It keeps a strength that follows the new light, but not as far as the curve goes.
- Noise is measured on the evenest places of the picture. It comes out no stronger than this photo has it at the new light.
- A gleam is what holds together over three by three pixels. Cloth, told by its threads, has a lit side and no gleam.
- Colors are reckoned finer than 256 steps and mixed when rounded, so a soft light shows no bands. Something drawn has no noise and gets none.

There is no new option: a program calls `recolor` as before.

**What it costs.** A result depends on the place of a pixel, no longer on its color alone, so a table of colors cannot give it. It takes
longer than the version with that table, and less than the one before it. Pictures recolored before look different when made again.

**Not solved.** Black that holds nothing but the blocks of its JPEG comes out smooth: there is no leather in it to be found.
