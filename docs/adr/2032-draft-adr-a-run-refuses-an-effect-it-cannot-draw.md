# ADR 2032 — Draft ADR: a run refuses an effect it cannot draw

Date: 2026-12-22

Status: Draft

Decided by: lane mb-op-refuse, on the orchestrator's brief.

## Context

The editor draws all 62 operations on the GPU. Ask drafts, recorded automations and project methods draw on the CPU,
which has 24 of them. For the other 38 the CPU code returned the photo unchanged. A recorded exposure followed by a
tritone was released for 4 of 4 real photos, byte-identical to the exposure alone. In a project, a photo with only a
glow was shown as ready with no change.

## Decision

- `cpuAdjustmentOps.ts` says for every operation whether the CPU path draws it. A new operation does not typecheck until
  someone decides, and the pixel kernels throw instead of passing pixels through.
- The recorded-automation compiler holds a step the CPU path cannot draw. That one place turns Save off and names the
  step, refuses the automation in Run Automation and `automation:run`, and holds the photo in Try on and in a run.
- A project method already saved with such a step holds every photo as "This edit can't run on this device".
- A Curves or Levels step that edits transparency is refused too: the CPU kernels write colour only.
- Black & White was marked drawable, yet project methods, `automation:run` and catalogue role programs deliberately left
  the photo unchanged for it (Try on drew it). They now draw it with the same kernel.
- Nothing stored is rewritten. An automation saved earlier is refused the next time it is used.

## Consequences

- Some saved automations that appeared to work now stop. Their output never had the effect.
- A project method approved earlier with a Black & White step beside another edit now draws it, so its output differs from
  the approved sample. Rows already checked with it are not exported until they are checked again.
- Not changed: three settings the editor reads are ignored on the CPU: Shadows-Highlights radius, Hue-Saturation overlap
  and Vignette roundness. The rest of the step is drawn.
- Not changed: ten of the 24 CPU operations give different pixels from the editor at ordinary settings: levels (master
  and channel together), curves, exposure with a black level, hue-saturation, shadows-highlights, color-balance,
  photo-filter, color-fill, split-toning and vignette. They need their own change, judged on real photos.
