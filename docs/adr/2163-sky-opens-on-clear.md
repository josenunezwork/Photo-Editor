# ADR 2163 — Sky opens on Clear

Decided 2026-12-28 by the builder of this change, and kept by the session that joined it, under the owner's delegation
for the fifth interface round.

## Decision

**Filter ▸ Light ▸ Sky…** opens on Clear instead of Evening (`FIRST_SKY_MOOD` in
[skyMood.ts](../../src/lib/sky/skyMood.ts)). Strength and the light on the land start where they did.

Most people open Sky for a gray sky in a daytime photo. Evening turned that photo pink and orange before they had chosen
anything; Clear gives it the blue it lacks.

## What stays

- A Sky group that was kept before opens with the mood it was kept with. An older group that was renamed, and so no longer
  says its mood, is still read as Evening (`LEGACY_SKY_MOOD`).
- Opening Sky only shows a preview. Nothing is written until the person keeps it, and one Undo takes it off.
- Nothing leaves the device.
