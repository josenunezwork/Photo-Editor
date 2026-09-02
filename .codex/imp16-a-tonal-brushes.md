# IMP16 Lane A — Tonal & effect brushes: Dodge/Burn, Sponge, Blur/Sharpen, Smudge

READ FIRST: `AGENTS.md`, then `PLAN.md` (the IMP16 section), then `docs/agents/spec-authoring.md`,
then `docs/agents/e2e-discipline.md` (§3 blind-spot catalog — these are canvas tools).
Serial handoff: this lane runs alone in the main checkout. Lane B (brush tips) starts only after
this lane is verified and merged — do not touch Lane B scope (image-based stamp tips).

## Why this lane exists

The paint tool set (`src/model/EditorValueTypes.ts:8-26`) has brush/pencil/eraser/bucket/gradient/
clone/heal/liquify but none of the classic tonal-retouch family. The paint-coverage shader supports
only 3 paint blend modes (normal/multiply/screen, `src/engine/Compositor.ts:348-385` `uBlendMode`);
Dodge/Burn/Sponge need a per-pixel tonal transform of the destination, and Blur/Sharpen/Smudge need
neighborhood reads — neither is expressible with the current shader or reachable from any tool.

## Goal

Four new paint ToolIds — `dodgeBurn`, `sponge`, `blurSharpen`, `smudge` — with GIMP-faithful math,
full tool wiring, unit tests, and a real-input editor canary. Or as close as the pipeline honestly
allows; report exactly what shipped and what didn't.

## Ground truth (verified 2026-08-05 — trust but re-verify, record DEVIATIONs)

- Stroke pipeline: `beginPaint`/`continuePaint`/`finishPaint` in
  `src/ui/canvas/hooks/useCanvasInteraction.ts:903-1185`; dab engine `src/tools/paint/brush.ts`
  (`stampDab` :248-303 — pressure scales radius and flow; coverage is a per-stroke Float32Array).
- The brush path restores the dirty region from the stroke-start backup and recomposites the full
  accumulated coverage every move (`applyStrokeCoverage`, restoreForFallback) — this IS GIMP's
  replace-canvas semantics: effect computed from original pixels at accumulated coverage, repeated
  passes within one stroke do not compound. Dodge/Burn/Sponge must ride this path.
- Undo: brush path gets 256px tile-diff undo (`finishPaint` :1103-1164,
  `captureDrawableTiles`/`restoreDrawableTilesChecked`, `pruneIdenticalRawTextureTilePairs`);
  clone/heal path always retains two full-resolution copies (`finishClone` :1351-1417).
- Clone/heal CPU model: read pixels once per gesture (`readLayerPixelsSrgb` — always 8-bit sRGB
  even for RGBA16F documents, `CompositorReadback.ts:12`), restore from backup + recompute the full
  output per move, push via `applyImage`. Right model for Blur/Sharpen; WRONG for Smudge (order-
  dependent; needs a persistent evolving buffer, never restore mid-stroke — see design).
- Stroke smoothing already exists (`src/tools/paint/strokeSmoothing.ts`, `brushSmoothing` option) —
  wire the new tools through it exactly like clone/heal are.
- Symmetry (`mirrorSourceSamples`) applies to brush/pencil/eraser only; clone/heal excluded.
  Precedent decision: the new four are excluded too (record if you deviate).
- New-ToolId wiring has compile-guarded, test-guarded, and SILENT spots. The silent ones (no gate
  will catch you): `Toolbar.tsx` `toolOrder`/`essentialsToolIds`/`moreToolIds` (:72-115),
  `toolForKey()` in `src/lib/keymap.ts:878-893` (the real keydown dispatch), `toolHints.ts` sets,
  `toolStatus.ts` `PAINT_TOOLS`/labels/guide text, `brushCursor.ts:5` `BRUSH_CURSOR_TOOLS`,
  `ToolOptionsBar.tsx` conditionals (:114-116, 421-556), `useCanvasInteraction.ts` pointer dispatch
  (:2300-2492, 2628-2641, 2849-2884) and `cursorClass` (:3121-3137). Test-guarded: `keymap.test.ts`
  `TOOL_IDS` array (:25-44), shortcut-uniqueness, shortcut-reference rows (`KEYBOARD_SHORTCUT_
  SECTIONS` "Tools" section) and the hard-coded `countShortcutRows` = 18 (:277). Compile-guarded:
  `toolIcons`, both `TOOL_LABELS` records (keymap.ts:145 AND statusBar.ts:28), `ToolOptionsState`
  defaults in `workspaceSlice.ts:96` AND the dead duplicate in `editorStore.ts:463` (both typed
  non-partial — fill both).
- Command palette Tools group auto-derives from `TOOL_LABELS` (`MenuBar.tsx:2983-2993`) — zero
  palette wiring. New tools do NOT touch `commandManifest.ts`. The MenuBar catalog pin will drift
  when Tools entries appear; regenerate with
  `UPDATE_EDITOR_COMMAND_PIN=1 npx vitest run src/ui/layout/MenuBar.commandCatalogPin.test.tsx` —
  never hand-edit `editorCommandCatalogPin.ts`.

> **DEVIATION (implementation, 2026-08-05):** The pinned regeneration command was correct, but the
> updater in `MenuBar.commandCatalogPin.test.tsx:221` searched for an LF-only marker. The tracked pin
> uses CRLF on this Windows checkout, so `indexOf()` returned `-1` and the updater corrupted the
> module before its in-process stale import reported the expected 394→390 mismatch. The invalid
> generated output was discarded, the updater now finds the array marker independently of line
> endings and fails closed when absent, and the pin was regenerated through the same mandated test.

## Formulas (land in GIMP_ALGORITHMS.md FIRST, as new §6.x subsections, before implementing)

Pinned from GIMP master source 2026-08-05 (gimp-gegl-loops.cc `gimp_gegl_dodgeburn`,
app/paint/gimpsmudge.c, app/paint/gimpconvolve.c). Reproduce these in the doc with source
citations, working-domain notes, and degenerate cases; implement to match exactly.

**Dodge/Burn** — non-linear (R'G'B') values in [0,1], alpha untouched, burn = dodge with negated
exposure, output clamped [0,1]. exposure ∈ [-1,1] from a -100..100 UI slider / 100.
- Highlights: `factor = 1 + exposure*0.333333; v' = v*factor`
- Midtones: `factor = exposure < 0 ? 1 - exposure*0.333333 : 1/(1+exposure); v' = pow(v, factor)`
  (odd_powf: sign-preserving pow — plain pow suffices for clamped [0,1] inputs; say so in the doc)
- Shadows (exposure ≥ 0): `factor = 0.333333*exposure; v' = factor + v - factor*v`
- Shadows (exposure < 0): `factor = -0.333333*exposure; v' = v < factor ? 0 : (v-factor)/(1-factor)`

**Sponge** (GIMPshop-defined; GIMP has no sponge tool — document it as our extension built on
GIMP's HSL primitives, matching the hue-saturation op's saturation math in this repo):
per pixel via HSL: saturate `S' = clamp01(S * (1 + 0.333333*rate))`;
desaturate `S' = S * (1 - 0.333333*rate)`; H, L, alpha unchanged. rate ∈ [0,1].

**Blur/Sharpen (Convolve)** — 3×3 matrix, corners/edges 1.0, center:
`percent = min(rate/100, 1)`;
blur: `center = 64 + percent*(0.25 - 64)`; sharpen: `center = -512 + percent*(-64 - -512)`;
normalize by the sum of all 9 entries. Apply within the brush footprint, effect blended by
accumulated coverage from the ORIGINAL stroke-start pixels (replace-canvas semantics, like
dodge/burn). Clamp-sample at layer edges. Alpha: convolve RGB only; leave alpha unchanged
(GIMP convolves premultiplied — if you match that instead, record the choice in the doc).

**Smudge** — per dab, iterative (the one compounding tool):
`Accum = rate*Accum + (1-rate)*I` (I = current canvas pixels under the dab; Accum initialized from
the canvas under the first dab), then write `Paint = Accum` through the dab's coverage mask.
v1 has no flow-to-brush-color mixing (GIMP's `flow` term = 0) and no no-erasing option — say so.

## Suggested design (deviate with justification, recorded here as dated DEVIATION blockquotes)

1. **Dodge/Burn + Sponge = new GPU coverage modes.** Extend `paintCoverageFragmentShader` with new
   `uMode` branches (mode ids after the existing paint/erase/mask branches) + uniforms
   (`uExposure`, `uTransferRange` 0/1/2, `uSpongeMode`, `uSpongeRate`). At apply time dst is the
   restored backup content, so `out.rgb = mix(dst.rgb, f(dst.rgb), coverage)` gives exact GIMP
   semantics, stays in the document's native precision, and inherits the cheap tile-diff undo path
   unchanged. Plumb mode/uniforms through `applyCoverage`/`applyCoverageRegion` →
   `Compositor.applyCoverageToDrawable`/`applyCoverageRegionToDrawable` and the
   `LayerResourceBridge` seam (`editorStore.ts:201`, wired in `CanvasView.tsx:2192-2238`).
   Note: this shader math is invisible to tsc — in-browser verification is mandatory.
2. **Blur/Sharpen = clone/heal CPU architecture.** New `src/tools/paint/convolve.ts` (pure,
   tested): given the stroke coverage, dirty rect, and the pristine snapshot, produce the output
   RGBA buffer (3×3 convolve of RGB from the snapshot, blended by coverage). Session shape modeled
   on `CloneSession`; restore-from-backup + recompute per move like `continueClone` (:1328).
3. **Smudge = new session model.** New `src/tools/paint/smudge.ts` (pure, tested): maintains the
   Accum buffer and applies dab-by-dab; the session keeps the evolving output and NEVER restores
   from backup mid-stroke. Only newly-stamped dabs are processed per move (track a dab cursor).
   Undo: full backup/final pair like clone (accept the cost; note it in the report).
4. **Tool options** (`ToolOptionsState` + defaults ×2 + `ToolOptionsBar` sections + guide chips in
   `toolStatus.ts` + slider metadata): dodgeBurn {mode dodge/burn, range shadows/midtones/
   highlights (default midtones), exposure 50}; sponge {mode saturate/desaturate, rate 50};
   blurSharpen {mode blur/sharpen, rate 50}; smudge {rate 50}. All four reuse size/hardness/
   opacity/flow/spacing/smoothing sliders where meaningful (smudge: hide opacity/flow if unused —
   prefer honest `FixedBehaviorPill` chips over dead sliders, precedent `toolStatus.ts:861`).
5. **Shortcuts**: suggest `O` (dodgeBurn), `Shift+O` (sponge), `Shift+U` (blurSharpen), `U`
   (smudge) — verify uniqueness against `TOOL_SHORTCUTS` and the keymap tests; pick free chords if
   taken. Add real `toolForKey()` branches + shortcut-reference rows + bump `countShortcutRows`.
6. **Fix the pre-existing dead shortcuts while you're in that switch**: `toolForKey()` has no
   branches for Clone `S`, Heal `J`, Liquify `Shift+L` though `TOOL_SHORTCUTS` declares and the
   Help dialog documents them (`keymap.ts:878-893` vs `:90-109`). Add the branches (S/J only when
   no Cmd/Ctrl — the command branch already owns Cmd+S/Cmd+J; `l` must check shift BEFORE the
   lasso return), extend the keymap test's real-dispatch spot-checks to cover all 22 tools, and
   add the missing Heal row to `docs/USER_GUIDE.md` shortcuts.
7. **Icons/order**: lucide icons; Pro `toolOrder` after heal; Essentials `moreToolIds`.
8. **Canvas**: brush cursor ring (add to `BRUSH_CURSOR_TOOLS`), crosshair cursorClass, pointer
   dispatch branches. Smudge gets no clone-style source HUD in v1.
9. **Docs**: CHANGELOG `[Unreleased]` Added entry; USER_GUIDE tool section + shortcuts; update the
   stale generic tool checklist in `docs/ARCHITECTURE.md:908-914` to mention the silent wiring
   spots this lane exercised.

## Constraints

1. GIMP_ALGORITHMS.md sections land FIRST (one commit or clearly-first in the lane commit).
2. Formula fidelity is exact — no invented simplifications; every constant above appears in code.
3. Non-compounding within a stroke for dodgeBurn/sponge/blurSharpen; compounding per dab for
   smudge only. Write unit tests that pin both behaviors.
4. Selection clipping must keep working (coverage already multiplies `selectionValueAt` — don't
   bypass it in the CPU tools).
5. 8-bit sRGB is the accepted working space for the CPU tools (clone/heal precedent); the GPU
   modes work in the document's native precision. State both in the algorithm doc.
6. No new deps. No WASM. Pure-TS typed-array hot paths.
7. Do not touch `PLAN.md` (orchestrator owns it). Do not hand-edit generated files (pin, docs/
   generated, automation-agent-kit) — regenerate.
8. Locked/invalid paint targets: reuse the existing paint-target validity guards (the same ones
   brush uses) — new tools must refuse exactly where brush refuses.
9. Bundle: this code is entry-chunk (CanvasView graph) — keep the pure modules lean; run the
   bundle gate and report the delta.

## File ownership

Owns: `src/tools/paint/{convolve,smudge}.ts(+tests)`, new shader branches in `Compositor.ts`,
`useCanvasInteraction.ts` new tool branches, `interactionTypes.ts` new session types,
`EditorValueTypes.ts`/`workspaceSlice.ts`/`editorStore.ts` option fields, `Toolbar.tsx`,
`ToolOptionsBar.tsx`, `keymap.ts(+test)`, `toolHints.ts`, `toolStatus.ts`, `statusBar.ts`,
`brushCursor.ts`, `GIMP_ALGORITHMS.md` (new subsections), USER_GUIDE/CHANGELOG/ARCHITECTURE
sections named above, regenerated pin. Does NOT touch: `commandManifest.ts`, `src/tools/paint/
brush.ts`'s stamp math (Lane B owns the tip seam — extending uniforms/plumbing around it is fine),
PLAN.md.

## Acceptance

- `npm run typecheck` · `npm run build` · full `npx vitest run` green (report the new totals).
- `npm run test:e2e` (baseline 91) and `npm run test:e2e:agent-run` (baseline 69) green, plus a
  new real-input canary in `tests/e2e/editor-canary.spec.ts` (filename rides the existing
  testMatch): select each new tool by real keyboard shortcut, real pointer-drag a stroke, assert
  pixels changed via `canvasArtifact`'s stable-frame capture, and assert one Undo restores.
- `npm run automation:check` · `npm run automation:artifacts:check` · `npm run docs:check` green;
  catalog pin regenerated (expect +4 `tool:*`-adjacent rows via TOOL_LABELS derivation — report
  the exact pin count delta).
- `npx vite-node scripts/check-bundle-budget.ts` green; report entry/total deltas.
- Unit tests: per-formula vectors for every dodge/burn branch (both exposure signs × 3 ranges),
  sponge both modes, convolve blur+sharpen matrix + normalization, smudge accumulation sequence,
  non-compounding pins, selection-clip pin.
- In-browser manual verification of the GPU modes at extreme params on the layered sample
  (transparent layer + under a selection), per `docs/agents/gpu-op-recipe.md` discipline.

## Report

New test totals; pin count delta; bundle deltas; measured worst-case full-stroke recompute for
blurSharpen and smudge at 4000×3000 (report methodology); the dead-shortcut fix confirmed by an
extended keymap test; any DEVIATION blockquotes added to this file; anything deliberately not done.
