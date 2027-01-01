# Draft ADR: Vibrance guards skin from light to very dark alike

Built 1 January 2027.

**What was wrong.** Vibrance holds back where a color is strong already, and took the distance between the largest and the smallest channel for its
strength. In dark colors that distance is always small, so dark skin counted as dull and got the largest push: at full Vibrance
the color of very dark skin grew by 84 to 92 %, that of light skin by 50 to 68 %.

**What changed.**
- In the hues of skin the distance is measured against the pixel's own brightness, and counts as 0.35 at most, which is about what light skin has.
  Ten drawn tones from light to very dark now grow by 50 to 65 %. The edges of that range of hues are soft, so no line shows.
- The rule stands twice, in `vibranceFragmentShader` and in `vibranceColorfulness` (`src/engine/ops/curveMath.ts`) for the processor. One test draws the same tones with both.
- It hangs on the hidden setting `evenSkin`, which only a Vibrance made now carries.

**What must hold.**
- A Vibrance without the setting gives what it gave before: saved photos, Looks and recordings.
- The rule only ever holds back more than the older one, never less, so the measured limits for a safe Vibrance stay true.

**Left out.** Nothing looks for a face. Brown wood and leather have the hues of skin and are held back in the same way. The app's own Looks keep the older
rule. The measure is on drawn tones, not on photographs of people.
