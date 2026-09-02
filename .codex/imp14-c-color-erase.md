# IMP14 Lane C — Color erase blend mode

READ FIRST: `AGENTS.md`, `GIMP_ALGORITHMS.md` (the blend-mode sections and the composite-space
table around line 325), then `PLAN.md` (IMP14). This lane is fully isolated from A/B/D/E — it
touches only the blend registry and shader.

## Why this lane exists

`GIMP_ALGORITHMS.md`'s composite-space table already lists **Color erase** (`RGB linear` blend
space, `RGB linear` composite space, `CLIP_TO_BACKDROP`) — but the mode is **not implemented**:
`src/engine/blendModes.ts` has 64 registry entries including the structural family (`erase`,
`anti-erase`, `merge`, `split`) and no `color-erase`. It is the last unimplemented row of the
table and the last item of the IMP2/IMP3 vetted blend backlog.

Color erase is GIMP's "remove this colour, keep everything else" mode — the workhorse behind
knocking a flat background out of a scan without a selection. It is genuinely useful, not
completeness theatre.

## Chunk C0 — the math, before any code

The table row exists but **there is no formula section for Color erase** in
`GIMP_ALGORITHMS.md`. Write it first, from GIMP's `gimp_operation_color_erase` /
`gimpoperationcolorerase.c` semantics, in the same style as the neighbouring sections:

- Per channel, find the largest alpha for which the layer colour could have been composited over
  some backdrop colour to produce the base colour; the result is the *unmixed* backdrop with the
  layer colour removed, and the alpha is reduced accordingly.
- Note the degenerate cases explicitly: `layer.a == 0`, base == layer exactly (fully erased),
  and per-channel division-by-near-zero — GIMP clamps; state the clamp you implement.
- State that the op works in **linear RGB** with **non-premultiplied** inputs, matching the table.

A shader written before this section exists is a spec violation — the section is what the shader
is checked against, and the section is what survives the round.

## Chunk C1 — implementation

Follow `docs/agents/gpu-op-recipe.md`'s structure, adapted for a *blend mode* (not an adjustment
op — the wiring differs):

1. `src/engine/blendModes.ts` — a `BLEND_F.COLOR_ERASE` index and one registry entry. Color erase
   is **family-independent** like `erase`/`anti-erase`: it has **no legacy twin**, and the shader
   must intercept it before any blend-space/legacy mixing. Model it on the `erase` entry
   (`blendModes.ts:76` and the comment block above it), not on a normal blend mode.
2. `src/engine/shaders/blend.ts` — the branch implementing the formula from C0.
3. The blend-mode dropdown, `.gimpshop` serialization, and OpenRaster/PSD export mapping all read
   the registry table — they pick the mode up automatically. **Do not hand-add it anywhere.**
   Exception worth checking: interchange formats. There is no Porter-Duff or PSD equivalent for
   color erase, so the existing "exported as Normal" warning path must cover it — verify it does,
   and extend it if not (silently exporting as Normal without the warning is a bug).

## Constraints

- Alpha is non-premultiplied in the layer model; premultiply only inside the math if the formula
  requires it, then un-premultiply (`AGENTS.md`, colour philosophy).
- Opacity, layer masks, and clipping runs scale the effect through the shared `opacity` uniform,
  exactly as `erase` does — confirm this works rather than assuming it.
- GLSL passes `tsc` and `vite build` and fails only at runtime. This lane is **not done** without
  in-browser verification.

> **DEVIATION (implementation, 2026-08-04):** Three premises were falsified before C1. Current
> `main` has 60 registry modes (39 default + 21 legacy), not 64, so this lane updates every current
> count to 61 (40 + 21). The strict `BlendMode` union in `src/model/types.ts` is not derived from the
> registry and must gain `color-erase`; dropdown and serialization/interchange surfaces remain
> registry/fallback-derived and receive no hand-added mapping. Finally, `document.selection` clips
> effect execution, not layer compositing (`Compositor.ts`'s blend opacity folds layer opacity,
> layer mask, and clipping-base alpha only). Browser acceptance therefore converts a live selection
> into the layer mask and verifies selected/masked versus unmasked regions; changing selection
> semantics would be a broader compositor behavior change and would diverge from ordinary editor
> layer-mode behavior. The historical standalone source named by C0 was also refactored in current
> GIMP into `gimp_operation_layer_mode_blend_color_erase` plus subtractive
> `CLIP_TO_BACKDROP`; §1.5.1 cites both generations and implements the current algebra.

## Acceptance

- `npm run typecheck`, `npm run build` clean; full `npx vitest run` green.
- `blendModes.test.ts` extended: registry shape, no legacy twin, and — most valuable — a
  CPU reference implementation of the C0 formula asserted against known input/output triples,
  including every degenerate case the section names.
- **In-browser**: a flat-coloured backdrop with a layer set to Color erase visibly removes that
  colour while leaving other hues intact; test over a *transparent* region and under a selection
  mask, and at partial opacity. Screenshot evidence in the report.
- `GIMP_ALGORITHMS.md` section landed and matching the shader.
- `docs:check` green; `CHANGELOG.md` `[Unreleased]` entry (new blend mode is user-visible).
- Check whether any doc states a blend-mode count (README/index.html social copy carry feature
  counts and `check-docs.ts` asserts some of them) — update every counted place or the docs gate
  goes red.

## Report

The formula section you wrote and its source, the registry/shader diff summary, the interchange
(OpenRaster/PSD) behaviour you verified, and the in-browser evidence including the transparent
and masked cases.
