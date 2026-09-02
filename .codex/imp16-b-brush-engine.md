# IMP16 Lane B — Custom image brush tips

READ FIRST: `AGENTS.md`, then `PLAN.md` (the IMP16 section), then `docs/agents/spec-authoring.md`,
then `.codex/imp16-a-tonal-brushes.md` (Lane A merges before this lane starts — rebase onto
post-A `main`; Lane A added four paint tools and new shader coverage modes you must not regress).

## Why this lane exists

Brush tips are procedural-only: `stampDab` (`src/tools/paint/brush.ts:248-303`) computes an
analytic radial falloff (`brushValue(distance, edge, exponent)`, exponent `0.4/(1-hardness)`).
There is no image-based tip anywhere. The planning round originally scoped "stabilizer + custom
tips" — re-verification found the stabilizer ALREADY SHIPPED (`src/tools/paint/strokeSmoothing.ts`,
`brushSmoothing` option, wired into brush/pencil/eraser/clone/heal), so this lane is custom tips
only. Do not rebuild smoothing.

## Goal

User-importable grayscale brush tips for Brush and Eraser: import a PNG, store it locally, pick it
in Tool Options, stamp it with pressure-scaled size, optional fixed angle and follow-stroke-
direction rotation. Pencil stays hard-round. Or as close as the pipeline honestly allows; report
what shipped.

## Ground truth (verified 2026-08-05)

- The single insertion seam: `stampDab`'s `mask = brushValue(...)` line (`brush.ts:271`).
  Everything downstream (coverage accumulation with monotonic flow ceiling, `selectionValueAt`
  clipping, dirty rects, tile-diff undo, GPU composite) treats coverage as an opaque per-pixel
  float mask and needs NO changes.
- Pressure already scales radius (`options.size * pressure * 0.5`) and flow; interpolated between
  samples in `extendBrushStroke` (`brush.ts:122`).
- `BrushOptions` (`brush.ts`) carries `{size,hardness,opacity,flow,spacing,kind}` — extend it with
  an optional tip payload; keep hardness meaningful only for procedural tips (honest
  `FixedBehaviorPill` when an image tip is active — `toolStatus.ts:861` precedent).
- Custom-preset persistence precedent: `src/state/slices/presetSlices.ts` (named custom looks,
  layer-effect presets, type styles — localStorage-backed, capacity-capped, confirmed deletion
  I50 pattern). Follow the same shape for a tip library.

> **DEVIATION (implementation, 2026-08-05):** `presetSlices.ts` does not itself own localStorage,
> capacity, or confirmation behavior; it delegates persistence to domain helpers and confirmation to
> the calling UI. Lane B therefore follows the actual separation with `lib/brushTipLibrary.ts`, a
> dedicated `brushTipSlice.ts`, and the Tool Options confirmation surface rather than extending the
> unrelated preset slice.
- Tool options are session state; the tip LIBRARY persists, the current selection may be session.

> **DEVIATION (implementation, 2026-08-05):** the suggested single session `activeTipId` cannot
> satisfy the stated requirement that Brush and Eraser select independently because Tool Options is
> one shared object. The implementation adds separate Brush/Eraser tip id, angle, and follow-direction
> fields to `ToolOptionsState`; only the custom library records persist.
- Decoding a PNG to grayscale happens off the paint hot path: decode once at import via an
  offscreen canvas (allowed — the guardrail bans canvas2d COMPOSITING; `src/lib/text.ts:7-41` is
  the precedent), store a `Float32Array` alpha mask + dims, cap tip size (suggest 512×512 max,
  downscale larger imports, reject > 4096 inputs with a friendly error).
- File import UX precedent: hidden file input needing transient user activation (CanvasView hosts
  one for project open — mirror the pattern where you put the tip-import input).

## Suggested design (deviate with justification, recorded as dated DEVIATION blockquotes)

1. **Model**: `BrushTip = { id, name, width, height, mask: Float32Array }` in a new
   `src/tools/paint/brushTip.ts` (pure, tested): `decodeTipFromImageData`, bilinear
   `sampleTip(tip, u, v)`, `rotateUV` helper. `stampDab` branch: when `options.tip` is set,
   `dab = sampleTip(...)` over the pressure-scaled, rotated footprint instead of `brushValue`;
   flow ceiling and selection clip unchanged. Keep the analytic path byte-identical when no tip
   is set (pin with a test).
2. **Rotation**: option `tipAngle` (0-360) + `tipFollowDirection` toggle (angle from the segment
   direction between the previous and current sample; smoothed samples already exist). Rotate the
   sampling UV, not the stored mask.
3. **Store**: `brushTipSlices` (or extend presetSlices) — persisted library (cap ~24 tips, ~each
   ≤512×512; store as PNG data-URL in localStorage, decode lazily once per session), plus
   session-scoped `activeTipId` per tool (brush and eraser select independently; `null` = round).
4. **UI**: Tool Options tip picker for brush/eraser — a compact dropdown/popover with tip
   thumbnails, "Round (default)" first, an Import tip… action (hidden file input), per-tip delete
   with confirmation (I50 pattern), capacity copy (I253 pattern). Angle slider + follow-direction
   toggle visible only when a tip is active. Guide chip text extended (`paintToolGuideText`).
5. **Built-ins**: ship 3-4 procedurally GENERATED starter tips (soft splatter, chalk, rough round)
   built at first use from seeded noise — no binary assets in the repo, no licensing questions.
   Generate deterministically (seeded PRNG) so tests can pin them.
6. **Eraser**: tips apply to the eraser identically (coverage is coverage). Pencil: excluded
   (fixed hard-round chip stays honest).
7. **Docs**: CHANGELOG Added entry; USER_GUIDE brush-tip section.

## Constraints

1. Zero behavior change when no tip is selected — pin the analytic path with a byte-identical
   coverage test.
2. The paint hot path must not allocate per dab (pre-decode masks; reuse buffers).
3. localStorage failures (quota, disabled) must fail soft with a toast, never break painting —
   follow the saved-palette error precedent (`I380` friendly clipboard/storage errors).
4. Tips never enter `.gimpshop` project files, exports, or the automation surface in v1 — they are
   a local painting aid. Say so in USER_GUIDE. (Owner call recorded: project-embedded tips are a
   possible later round.)
5. No new deps; no WASM. Import decode via createImageBitmap/offscreen canvas only.
6. Do not touch PLAN.md; regenerate (never hand-edit) the catalog pin if any MenuBar-visible
   surface changes (none is expected — report if the pin moved and why).
7. Bundle: entry-chunk code — keep `brushTip.ts` lean; report bundle deltas.

## File ownership

Owns: `src/tools/paint/brushTip.ts(+test)`, the `stampDab` tip branch in `brush.ts(+test)`,
tip store slice(+test), ToolOptionsBar tip picker UI, toolStatus guide-chip text, CHANGELOG/
USER_GUIDE sections. Does NOT touch: Lane A's tools' semantics, strokeSmoothing.ts, keymap,
Toolbar ordering, PLAN.md.

## Acceptance

- `npm run typecheck` · `npm run build` · full `npx vitest run` green (report totals).
- `npm run test:e2e` + `npm run test:e2e:agent-run` green at post-A baselines; extend the
  editor canary: real-input import is hard in Playwright — instead cover the picker UI with a
  real click selecting a BUILT-IN tip, stroke, assert pixels changed and Undo restores.
- `npm run automation:check` · `automation:artifacts:check` · `docs:check` green.
- `npx vite-node scripts/check-bundle-budget.ts` green; report deltas.
- Unit tests: decode (grayscale conversion, downscale cap, reject oversize), sampleTip bilinear
  edges, rotation, follow-direction angle math, analytic-path byte-identity pin, monotonic flow
  ceiling with image tips, localStorage round-trip + quota failure soft path, built-in tip
  determinism.

## Report

Totals; bundle deltas; measured per-dab stamp cost with a 512×512 tip vs procedural at brush size
256 (methodology stated); any DEVIATIONs; deliberately-not-done list (project-embedded tips,
pencil exclusion, automation exposure).
