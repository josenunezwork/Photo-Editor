# ADR 2042 — Draft ADR: a batch run draws the adjustment the editor showed

Date: 2026-12-22

Status: Draft

Decided by: lane mb-op-parity, on the orchestrator's brief.

## Context

The editor draws adjustments with shaders. Recorded automations, project methods and Ask drafts draw 24 of them on the
CPU with separate code, and that code had drifted. On three real 1000 px photos ten operations differed at ordinary
settings, by up to 58 levels of 255: vignette, color-fill, hue-saturation, shadows-highlights, split-toning,
color-balance, photo-filter, levels, curves and exposure. Threshold and posterize also differed, as did blur, sharpen
and clarity on cut-outs. Three settings were ignored: Shadows-Highlights radius, Hue-Saturation overlap and Vignette
roundness.

## Decision

- The editor is right: it is what the person saw. The CPU kernels now follow the shader source, including its order of
  steps, its blur width, its handling of transparency, and mixing by opacity before clipping instead of after.
- The parity cases (`adjustmentParity.testFixture.ts`) set every parameter of the 24 operations on small synthetic
  images. The editor's own `OpExecutor` draws them in a browser, and that output is stored as numbers. The unit test
  compares the CPU with the recording. A browser test, run by hand after a shader change, compares the recording with
  the shaders and can record it again.
- No setting is ignored. Those three settings are drawn. A curve or levels step that edits transparency is refused, and
  so are Ask's subject-safe fill and blur, which need a layer mask that a batch run does not have.

## Consequences

- A recorded automation or project method that uses these operations now gives the picture the editor showed, so its
  output differs from what it gave before. Neither is tied to the saved-Look identity, so nobody is asked to approve it
  again: the next run draws the new pixels. A photo already checked but not yet exported is drawn again at export and
  compared, so where its pixels moved it is not exported until it is run again.
- The saved-Look identity moves, so each saved Look asks once to be tried on samples. Looks carry no adjustment step
  except exposure. There the change is rounding, and highlights that no longer clip before a soft mask is mixed in.
- Every parity case is within 1 level, except two sharpens whose blur is wider than the photo (2). So is every
  operation at ordinary settings on six real photos of 1 to 2.7 MP.
- Above 250 million kernel reads (an ordinary Clarity from about 1.9 MP), the editor's own full-size result blurs on
  a pyramid. The CPU now runs the same pyramid, pass for pass. An exact blur left default Clarity up to 6 levels off
  on photos of 2 MP, and strong Clarity up to 10 levels off over a third of a 12 MP photo.
- Contrast at its maximum drew a negative in the editor, because 32-bit floats step over the pole of the tangent. The
  shader is fixed, so a saved document with Contrast exactly 1 now opens as the CPU always drew it.
- The recording was made on an Apple GPU. Others round half floats differently, so dark sharpened pixels may differ
  more there.
- No operation takes more than 1.25 times its old time on 12 MP. Wide blurs and Clarity take less than two thirds.
- **Still different: several adjustments in a row.** The editor keeps values above white and below black between steps;
  the CPU rounds to 8 bits after each one. Exposure followed by a step that darkens (Vignette, a negative Exposure,
  Shadows-Highlights) therefore loses highlights the editor keeps: up to 67 levels on a white backdrop. This is as it
  was before this change and needs its own.
- 38 operations are still refused.
- This replaces the last two points of `draft-mb-op-refuse.md`.
