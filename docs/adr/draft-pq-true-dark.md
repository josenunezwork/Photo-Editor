# ADR draft — Drift correction stops at the darkest tone the surround shows

- Status: accepted
- Date: 2026-12-24
- Area: general image worker, paid carrier composition

## Context

A generated reply often comes back slightly off in exposure or white balance. The drift correction fits a gain and an
offset per channel on a ring around the edit, where nothing should have changed, and removes them under the edit. When
the ring is one plain tone, or a soft gradient, it says nothing about tones far from its own, but the fit was applied to
them anyway. A black object added on white was lifted by 17 to 27 levels of 255; on a soft gradient it was crushed.

## Decision

- The rule applies only when the request's kind says it paints new content: `add-integrate` or `outpaint-frame`. Removals,
  repairs, lighting and requests without a kind keep the full fit, so the ADR 0228 removal guard judges what it always did.
- A ring is plain when its local means span fewer than 48 encoded levels (1st to 99th percentile) in all three channels.
- On a plain ring the fitted correction is used down to the darkest reply tone the ring showed. Below that it shrinks in
  proportion to the tone, so it is nothing at black. The two parts meet, so there is no step.
- The bounded offset used on uniform rings (skip code 6) follows the same rule, from the ring's 10th percentile.
- Tones at or above the ring's darkest are corrected as before. Rings that are not plain are corrected as before.
- Skip codes, limits and reported measurements still come from the full fit and do not change.

## Consequences

- Black, navy and red objects added on white, and black on a soft gradient, land within one level of the colour asked for.
- A ring that itself holds a dark product is not plain, and keeps the full fit, because it does show how dark tones moved.
- The rule assumes drift acts like exposure: proportional, with black staying black. If a reply lifts its blacks by a true
  offset, a plain ring cannot show it, and the object keeps the reply's own tone.
- Ask's planner cannot set a kind yet, so its free-form additions keep the old correction until it can. Placed graphics,
  which are sent as `add-integrate`, get the new one now.
- White objects on a plain dark surface are unchanged, including their existing blue error. Extending the rule upwards
  would need evidence of how replies drift on dark surfaces.
