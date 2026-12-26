# ADR 2129 — With transparent pixels locked, every painting tool changes colors only

Status: proposed, 26 December 2026, decided by the lane that built it, on the order that no painting tool may refuse a
layer whose transparent pixels are locked.

The brush and Clone already painted inside a locked layer. Gradient, Healing, Blur, Sharpen, Smudge and Liquify refused
it, because they write whole pixels.

- **One rule.** `paintWithinTransparencyLock` in `src/state/transparencyLock.ts` wraps every way a tool writes to a layer
  and tells the graphics card to keep alpha. A tool written later gets the lock by writing through the same functions.
- **On the card.** Each pixel keeps its alpha to the bit. A tool's color goes over the pixel's own by the tool's strength
  alone (`paintedInsideGLSL`), so a half-clear edge gets no dark or light rim. A clear pixel stays whole. Liquify and Smudge
  count what they bring only as far as it covers the pixel, so nothing creeps in from the empty surroundings.
- **Without the lock** each program takes its old way. The new rule is a branch of its own, because the brush's words, put
  in front of the old formula, changed the last bit of some unlocked pixels.
- **What is not held.** A mask. A layer that has become text, a shape or a Smart Object: it keeps the mark, and its new
  contents bring their own outline. A filter over the whole layer, as before.
- **What still refuses.** The History Brush on a layer that had nothing at that step, since it could only clear. It says so
  and offers Unlock.

At the end of a stroke the card tells whether a locked layer changed at all. Reading it back tile by tile took over
200 ms on a small cut-out in a 24-megapixel photo; now letting go of a gradient takes as long as without the lock.
