# ADR 2143 — Ask Corrects a Named Color Cast in Full

## Status

Accepted 2026-12-26 by the lane that measured how well the app mends color and light, under the owner's standing word that
product decisions are delegated. It **amends [0099](0099-on-device-ask-uses-native-ranges.md)**, decision 1, for one field.

## Context

ADR 0099 gave Ask on the device the native slider range for six fields and left tint at ±250 ‰. On good photos damaged by
arithmetic (a yellow lamp, blue shade, green tubes), "it looks yellow", "it looks blue" and "it looks green" mended none of 28.
Two causes: the step was capped at 180 ‰ of warmth and 140 ‰ of tint, and it was measured from near-gray pixels, of which a
strong cast leaves none. The light of green tubes needs 500 to 900 ‰ of tint.

## Decision

1. On the device, tint takes the native range, −1000…1000 ‰. What a model may propose is unchanged (±250 ‰).
2. When the person names a cast of the whole photo, Ask measures the color of the light from the strongest edges and the brightest
   things that are not clipped, and corrects all of it. The other axis is corrected too, never by more than the named one.
3. For a selected area nothing changes: a small area says little about the light, so the moderate step stays.

## Consequences

The draft is still only a preview until Keep. A photo whose own color is the point (a coral backdrop, a candle) can lose some of
it when the person calls it yellow; they see that before keeping it, and "less" takes it back.
`scripts/score/light.ts` measures the result.
