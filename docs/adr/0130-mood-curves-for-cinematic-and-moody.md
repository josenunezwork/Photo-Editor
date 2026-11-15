# 0130 — Tone Curves and Split Toning for Cinematic and Moody

## Status

Accepted 2026-11-15, decided by the planning session under the owner's delegation.
Amends [ADR 0102](0102-on-device-ask-finishing-operations.md) and [ADR 0128](0128-perceptual-clipping-diagnostics-and-mood-rolloff.md).

## Context

[ADR 0128](0128-perceptual-clipping-diagnostics-and-mood-rolloff.md) stopped `Cinematic` and `Moody` from blowing skies and crushing shadows by solving linear `brightness-contrast` and `exposure` inside `PhotoStatistics` highlight and shadow headroom. On high-dynamic-range photographs — sunsets, backlit portraits, and interiors with bright windows — no straight line steeper than identity fits between deep shadows and near-white highlights, so linear contrast collapsed toward zero: `Cinematic`'s median pixel change dropped from 12.4 to 7.1 levels (reading as a faint cool wash) and `Moody` barely darkened scenes that contained both dark corners and bright windows.

## Decision

- Admit whole-photo `curves` (`blackPermille`, `toePermille`, `midPermille`, `shoulderPermille`, `whitePermille` in `[-1000, 1000]`) to person-typed on-device `CreativeAssignmentOperationValueV1`, mapped in `treatmentMapping.ts` to the existing non-destructive `curves` effect (`space: 'perceptual'`, five control points at `x = [0, 0.22, 0.50, 0.78, 1]`). Model-proposed assignments remain bounded by the CP2 six-operation grammar (`MODEL_PARAMS` unchanged), and regional subject/background operation limits (`CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1`) are unchanged.
- Give `Cinematic` and `Moody` their character through curve shape, split toning, selective desaturation, and vignette rather than linear contrast:
  - `Cinematic` combines a perceptual tone curve (gently lifted black point so shadows never hit zero, deepened shadow toe, subtly lowered midtones, and compressed highlight ceiling), cool `temperature`, teal-and-amber `split-tone` (`#208c99` shadows, `#f0a050` highlights), and selective `vibrance` desaturation (`vibrancePermille > 0`, `saturationPermille < 0` so loud colours calm down while subtler skin tones hold). Pulling down the white ceiling before split toning gives bright skies and windows room for warm highlight tinting without clipping; neutral-border studio product shots moderate warm highlight split toning so clean backdrops stay free of colour cast.
  - `Moody` combines a perceptual darkening curve (lifted black point above zero, deepened shadow toe, pulled-down midtones, and compressed highlight shoulder and ceiling) with selective `vibrance` desaturation, a gentle darkening `vignette`, and subtle cooling on non-studio scenes, darkening both flat and high-range photographs visibly without crushing shadow detail.

## Boundaries

No GPU operation, command ID, shortcut, persisted project format, model capability bound, upload path, or spending rule changes. Drafts remain non-destructive adjustment nodes that write no History until **Keep** and undo in one step.
