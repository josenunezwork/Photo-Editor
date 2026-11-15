# 0125 — On-Device Already-Satisfied Replies, Category Roll-Off and Cast Diagnostics

## Status

Accepted 2026-11-15, decided by the planning session under the owner's delegation.
Amends [ADR 0103](0103-on-device-ask-reads-the-photo.md) and [ADR 0113](0113-local-ask-photo-diagnostics.md).

## Context

`photos:judge` across real product and scene photographs showed three failure modes in on-device Ask drafts:

1. **Sub-pixel drafts (`MAD < 1/255`).** Weak fallback adjustments on already-bright, high-contrast, monochrome or shallow-depth-of-field photographs staged a draft bar over an unchanged-looking photo. Conversely, returning an unserved result from `askOnDeviceGraphV1` without distinguishing `'already-satisfied'` would offer to send a routine tone request to the image engine.
2. **Newly clipped highlights and shadows.** Saturated dark blues clipped under CIE Lab shadow lift, sodium-lit shadows clipped blue under positive vibrance, magenta/green tint shifts pushed near-white backdrops to `255`, and studio plates lacked midtone headroom for contrast.
3. **Neutral-border colour casts.** Independent warmth and tint thresholds in white-balance auto-correction could drop warmth and apply a false green tint alone on off-white studio sweeps, `Matte Fade` tinted clean white product borders yellow-pink, and `photos:judge` counted requested warm/cool looks (`Make it warmer`, `Golden hour`, `Winter`, `Cinematic`) alongside accidental casts.

## Decision

- Single-clause brightness, darkness, contrast, vividness and shallow-depth-of-field background-blur requests that have no safe visible room left return `'already-satisfied'` on the device and answer in one plain sentence (`Already bright enough.`, `Already dark enough.`, `Already high contrast.`, `Already as vivid as this photo allows.`, `The background is already smooth — there is nothing to blur.`), matching balanced auto-correction replies. `askOnDeviceServesV1` keeps these requests on the device so Ask never routes them to the image engine, and starter thumbnails render the unchanged photo rather than hiding the chip.
- Tone and colour planners roll off clipping by operation category (`gamutEdgeShadowFraction` for Lab shadow lift, per-channel highlight and shadow byte bounds for exposure, contrast, temperature, tint and vibrance, combined 2D warmth+tint magnitude for auto white balance, and untinted light neutral borders on `Matte Fade`) rather than dampening midtone edits on flat photographs.
- `photos:judge` accepts `--list <file>` (a list of relative library paths, kept beside the local library and not committed) and `PHOTO_JUDGE_PORT`, and `measureLook` suppresses the `colour-cast` flag only when the request explicitly asks for a warm or cool shift and the measured neutral-border cast vector moves in that requested direction. Unrequested or wrong-direction casts remain flagged.

## Boundaries

No operation kind, command ID, persisted format, network permission or spending rule changes. Preview drafts remain non-destructive and write no History until **Keep**.
