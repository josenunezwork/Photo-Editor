# Draft ADR: a run refuses an effect it cannot draw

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
- Nothing stored is rewritten. An automation saved earlier is refused the next time it is used.

## Consequences

- Some saved automations that appeared to work now stop. Their output never had the effect.
- Not changed: ten of the 24 CPU operations give different pixels from the editor at ordinary settings: levels (master
  and channel together), curves, exposure with a black level, hue-saturation, shadows-highlights, color-balance,
  photo-filter, color-fill, split-toning and vignette. They need their own change, judged on real photos.
