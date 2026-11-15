# 0126 — Perceptual Clipping Diagnostics and Mood Tonal Roll-Off

## Status

Accepted 2026-11-15, decided by the planning session under the owner's delegation.
Amends [ADR 0103](0103-on-device-ask-reads-the-photo.md), [ADR 0113](0113-local-ask-photo-diagnostics.md) and [ADR 0125](0125-on-device-already-satisfied-and-cast-diagnostics.md).

## Context

Even after ADR 0125 rolled off clipping on routine tone and colour requests, `photos:judge` flagged roughly 18–19% of on-device Ask drafts for `clipping` across a 60-photograph diagnostic set, for two distinct reasons:

1. **False positives in `measureLook`.** Counting any channel starting in `1..254` that reaches `0` or `255` flagged three patterns nobody would call damaged: near-rail boundary pixels (`1..7` or `247..254`, such as specular highlight rims, dark noise floors and monochrome film-grain speckles) nudged by a few bytes; single-channel sRGB gamut saturation on vivid lit surfaces (for example warm-lit snow or saturated cloth hitting `0` in an opposing channel while luminance stays midtone); and requests that explicitly ask for stark tonal extremes (`Noir`, `high contrast`, `Low key`, `Make it darker`, `Night look`, `High key`).
2. **Real highlight blowouts and shadow crushes in `Cinematic` and `Moody` (plus severe face/scene loss in `Noir` on already-extreme photographs).** ADR 0125 left fixed `+150` contrast and `-250` mEV exposure unguarded on `Cinematic` and `Moody`. On sunlit portraits, golden-hour skies and studio paper backdrops, `Cinematic` and `Moody` bleached skies, foreheads and drop-shadow gradients to flat white (`[246..255, 255, 255]`); on dim interiors, food plates and candlelit scenes, both crushed 15–55% of midtone shadow detail into solid black.

## Decision

- `measureLook` in `scripts/photoJudge/metrics.ts` counts `newlyClippedFraction` only on unrequested tonal blowout or crush: channels starting inside `8..246` that reach `0` or `255`, excluding single-channel chromatic gamut edges where output luminance remains inside `18..238`, and excluding clipping directions explicitly requested by the prompt (`expectedClippingDirection`: `'both'` for `Noir` / `high contrast`, `'low'` for `Low key` / `Night` / `darker`, `'high'` for `High key` / `overexpose`). Routine requests (`Make it brighter`, `too dark`, `More contrast`, `Cinematic`, `Moody`) remain unexcused in both directions.
- `Cinematic` and `Moody` in `intentCompiler.ts` adapt to `PhotoStatistics` while keeping every recipe operation slot present so draft replies keep naming the requested feel:
  - `Cinematic` caps cooling gain against highlight headroom and solves safe midtone contrast inside the post-cooling ceiling, preserving bright skies, sunlit skin, studio paper gradients and deep interior shadows while keeping its cool desaturated filmic grade.
  - `Moody` caps negative linear exposure against shadow headroom, solves safe contrast on the post-exposure range, and uses proportional sRGB brightness darkening when deep shadows limit linear EV so bright skies darken into a brooding key without crushing shadow detail to zero.
  - `Noir` moderates extreme shadow crush on already very dark low-key scenes and pre-pulls bright highlights on high-key sunlit scenes so faces and white garments keep silver-halide separation.
- `photos:judge` waits for Ask starter-tile placeholders before clicking a starter, falls back to composer submission when ADR 0121 omits an unchanged starter tile, and reuses browser worker contexts across clean `draft -> Discard` cycles while still asserting unchanged document and History stamps after every step.

## Boundaries

No operation kind, command ID, persisted format, network permission or spending rule changes. Preview drafts remain non-destructive and write no History until **Keep**.
