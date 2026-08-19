# IMP48 — Blend If

**Status:** ✅ shipped 2026-08-19 — see `PLAN.md` § IMP48 for the four traps recon caught
**Answers:** Photoshop-parity review, weakness #3 — *"No Channels panel, no Smart Objects, no Blend If.
For a compositing retoucher, those three absences are the ones you'd feel on day one."*
**Effort:** M · **Sequencing:** first of the Photoshop-parity program (IMP48 Blend If → IMP49 PSD
layer-effects import → IMP50 PSD layer-effects export → IMP51 channels view/paint → IMP52 Smart Objects).
**Baseline:** `2856c55`, `npm run typecheck` green.

---

## The complaint, exactly

Photoshop's **Layer Style ▸ Blending Options ▸ Blend If** is how a compositing retoucher drops a sky
into a shot without masking it: two four-stop ranges — *This Layer* and *Underlying Layer* — that
attenuate a layer per-pixel by tone, with Alt-draggable split stops that feather the cut instead of
aliasing it. It is one of the two or three controls a retoucher reaches for in the first ten minutes.

This app has none of it. `grep -rin "blend.if" src docs` returns nothing.

## What ships

A per-layer `blendIf` property that attenuates the layer's contribution during compositing, is
editable from a **Blend If** disclosure in the Properties inspector, survives save/load and undo,
forces isolation where it must, and round-trips through PSD in both directions.

---

## Ground truth (verified against the tree at `2856c55`)

**This is smaller than it looks, because the composite shader already has the exact seam it needs.**

| Fact | Where | Why it matters |
| --- | --- | --- |
| The composite fragment shader samples `uBase` and `uLayer` **in the same fragment** | `src/engine/Compositor.ts:160` | Both operands of Blend If are already in scope. No extra pass, no extra texture |
| Every blend path funnels through one term: `clamp(uOpacity * mask * clipBase, 0.0, 1.0)` | `Compositor.ts:236` | **The insertion point.** One more factor in that product |
| `blend_rgba`'s `opacity` argument is documented four times as *"already folds layer opacity \* mask \* clip base"*, including on the early-returning structural modes (erase `fIndex 32`, merge `35`, color-erase `38`) | `src/engine/shaders/blend.ts:400,418,448,456` | Folding Blend If into that same term means **all 61 blend modes honor it for free**, including the ones that return before the ordinary blend path |
| `colorManagementGLSL` — providing `linear_to_srgb(vec3)` — is already injected into the composite shader | `src/engine/shaders/common.ts:15`, injected at `Compositor.ts:190` | The sRGB-encoded comparison space Photoshop uses is one call away. No new helper |
| The doc already names the distinction: **LUMA** = Rec.709 weights on *sRGB-encoded* input; **LUMINANCE** = same weights on *linear* input | `GIMP_ALGORITHMS.md:661` | Blend If Gray is LUMA, and the house doc already has the vocabulary |
| Rec.709 `0.2126/0.7152/0.0722` is used consistently (blend, histogram, desaturate) | `blend.ts:140`, `histogram.ts:30` | Use the same weights; do not introduce 0.299/0.587/0.114 |
| Layer RGB is **straight, not premultiplied** (*"RGB stays straight and unclamped"*) | `blend.ts:419` | Test `layer.rgb` and `base.rgb` directly; no un-premultiply |
| `Program.setUniform` accepts `number`, tuples of 2–4, `Float32Array` (9/16 → matrix), `{kind:'int'\|'sampler2D'}`, and `{kind:'floatArray'}` | `src/engine/gl/program.ts:1,58` | A 4-stop range fits a `vec4` tuple exactly. No new uniform machinery |
| `drawTextureLayer` is the **single** place composite uniforms are set, and it serves ordinary layers, `layerIsDocument` group/clip-run draws, and adjustment layers alike | `Compositor.ts:2567–2606` | One place to set the new uniforms |
| `drawClippingRun` builds `isolatedBase` by stripping `blendMode:'normal'`, `clipToBelow:false`, `opacity:1`, because *"the base blend mode/opacity are applied once when the completed run meets the real backdrop"* | `Compositor.ts:2251` | **Trap.** `blendIf` must join that strip list, or it applies against the empty run buffer and again at the end |
| `runLayer` spreads `...baseLayer` and re-applies at the real backdrop | `Compositor.ts:2275` | `blendIf` carries through here correctly with no change — that is the "applied once" site |
| `passThroughGroupIsolationReasons` isolates a pass-through group for opacity, mask, effects, styles, or transform | `src/engine/groupCompositing.ts:14` | **Trap.** Needs a `has-blend-if` reason. A pass-through group cannot honor Blend If without isolating |
| `setLayerOpacity` uses `runDocumentCommand` + `operationLayerIdsForRequestedLayer(..., 'property')`, and has a **three-phase drag draft**: `beginLayerOpacityChange` / `previewLayerOpacity` / commit | `src/state/editorStore.ts:4922,4936,4959` | The precedent to copy exactly. Multi-select comes free; the draft is what keeps a slider drag at **one** history entry |
| Project manifest version is a **"highest honest claim"**: `PROJECT_VERSION=2`, `RICH_TEXT=3`, `PARAGRAPH_TEXT=4`, chosen by inspecting what the document actually carries | `src/lib/project/gimpshop.ts:41,64,83,357` | Add `BLEND_IF_PROJECT_VERSION = 5`, claimed only when a layer carries non-default Blend If |
| `INSPECTOR_DISCLOSURE_IDS` is a `as const` tuple; prefs are rebuilt by reducing over it | `src/lib/panelDock.ts:41,54,233` | Adding `'blend-if'` needs no storage migration — the reduce backfills |
| `LayerStylesSection({ layer })` reads store actions via `useEditorStore((s) => s.x)` inside an `InspectorDisclosure` | `src/ui/panels/PropertiesPanel.tsx:3459,1296` | The section shape to copy |
| ag-psd v31 **reads and writes** `layer.blendingRanges` | `node_modules/ag-psd/dist/psd.d.ts:1476`, `psdReader.js:439`, `psdWriter.js:425` | PSD round-trip in both directions is available |

### ag-psd's shape (note the upstream typo — use it verbatim)

```ts
blendingRanges?: {
  compositeGrayBlendSource: number[];          // This Layer, 4 stops
  compositeGraphBlendDestinationRange: number[];  // [sic] Underlying Layer, 4 stops
  ranges: { sourceRange: number[]; destRange: number[] }[];  // per channel
};
```

---

## The algorithm

To be added to `GIMP_ALGORITHMS.md` as a new section, matching the LUMA/LUMINANCE vocabulary at :661.

### Model

```ts
/** Four ascending stops in 0..255, sRGB-encoded display space. a<=b<=c<=d. */
export interface BlendIfRange {
  blackFull: number;  // a — fully transparent at and below
  blackFade: number;  // b — fully opaque at and above; a===b is a hard cut
  whiteFade: number;  // c — fully opaque at and below
  whiteFull: number;  // d — fully transparent at and above; c===d is a hard cut
}

export type BlendIfChannel = 'gray' | 'red' | 'green' | 'blue';

export interface BlendIf {
  channel: BlendIfChannel;
  thisLayer: BlendIfRange;   // tests the layer's own pixel
  underlying: BlendIfRange;  // tests the accumulated backdrop
}
```

Default (fully open, no effect): `{ channel: 'gray', thisLayer: OPEN, underlying: OPEN }` where
`OPEN = { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 }`.

`blendIf` is **optional** on `Layer`. Absent === default === no cost. A layer only carries the
property once it is non-default.

### Per-range factor

Given a tested value `v` in 0..255 and stops `a ≤ b ≤ c ≤ d`:

```
        ⎧ 0                     v < a
        ⎪ (v − a) / (b − a)     a ≤ v < b       (only when b > a)
f(v) =  ⎨ 1                     b ≤ v ≤ c
        ⎪ (d − v) / (d − c)     c < v ≤ d       (only when d > c)
        ⎩ 0                     v > d
```

Degenerate cases, all of which must be exercised by tests:
- `a === b` — hard cut at the black end (Photoshop's un-split black stop).
- `c === d` — hard cut at the white end.
- `a = b = 0, c = d = 255` — the open default; `f ≡ 1`, and the whole feature is a no-op.
- Stops arriving out of order from a hostile archive or a malformed PSD are **sorted ascending on
  normalization**, never trusted raw. A zero-width ramp must never divide by zero.

### The tested value

The comparison happens in **sRGB-encoded 0..1**, because Photoshop's sliders are 0..255 in a
gamma-encoded space and this app composites in linear light. The shader converts, it does not
compare linear values against gamma stops:

```glsl
vec3 s = linear_to_srgb(clamp(rgb, 0.0, 1.0));
float v = (channel == 0) ? dot(s, vec3(0.2126, 0.7152, 0.0722))   // LUMA, not LUMINANCE
        : (channel == 1) ? s.r
        : (channel == 2) ? s.g
        :                  s.b;
```

Stops are passed to the shader pre-divided by 255 so the shader compares in 0..1.

### Composition

```
blendIfFactor = f_thisLayer(value(layer.rgb)) * f_underlying(value(base.rgb))
outColor = blend_rgba(base, layer, clamp(uOpacity * mask * clipBase * blendIfFactor, 0.0, 1.0), …)
```

Ordering is deliberate: Blend If multiplies into the **same** coverage term as opacity, mask, and
clip-base, so it composes with all of them identically for every blend mode and every structural
mode. It is **not** applied to `layer.rgb` — Blend If changes coverage, never color.

When `base.a === 0` the backdrop color is undefined and reads as 0 (black). With the open default
this is inert; document it rather than special-casing it, matching Photoshop's observed behavior.

---

## Wiring spots

1. **Model** — `src/model/Layer.ts`: `BlendIfRange`, `BlendIfChannel`, `BlendIf`, `blendIf?: BlendIf`
   on `Layer`; `OPEN_BLEND_IF_RANGE`, `DEFAULT_BLEND_IF`, `isDefaultBlendIf()`,
   `normalizeBlendIf()` (clamp 0..255, integer, sort ascending).
2. **Shader** — `Compositor.ts:160`: uniforms `uBlendIfChannel` (int), `uBlendIfThis` (vec4),
   `uBlendIfUnder` (vec4), `uHasBlendIf` (int); a `blend_if_factor()` GLSL helper; one added factor
   in the `clamp(...)` at :236.
3. **Uniform plumbing** — `Compositor.ts:2567` `drawTextureLayer`: set the four uniforms, defaulting
   to `uHasBlendIf = 0` when absent.
4. **Clipping-run strip** — `Compositor.ts:2251`: add `blendIf: undefined` to `isolatedBase`.
5. **Group isolation** — `groupCompositing.ts:14`: add `'has-blend-if'` to
   `PassThroughGroupIsolationReason` and its check; widen `PassThroughGroupCandidate`.
6. **Dirty region** — `src/engine/compositeDirtyRegion.ts`: a Blend If change invalidates exactly
   what an opacity change does; confirm no revision/cache key needs the property.
7. **CPU reference + parity test** — `src/engine/blendReference.ts` gains the same factor so
   `src/engine/shaders/blend.parity.test.ts` can prove GPU/CPU agreement.
8. **Store** — `editorStore.ts`: `setLayerBlendIf`, plus the three-phase drag draft mirroring
   `beginLayerOpacityChange` / `previewLayerOpacity` / commit so a slider drag is one history entry.
9. **Project IO** — `gimpshop.ts`: `BLEND_IF_PROJECT_VERSION = 5`, written only when some layer is
   non-default; read with `normalizeBlendIf` and a default fallback.
10. **PSD IO** — `photoshop.ts`: import from and export to `layer.blendingRanges`; update the
    capability entry.
11. **UI** — `panelDock.ts` gains `'blend-if'`; `PropertiesPanel.tsx` gains `BlendIfSection` in an
    `InspectorDisclosure`; a split-stop dual-range control.
12. **Docs** — `GIMP_ALGORITHMS.md` section, `docs/USER_GUIDE.md`, `docs/CAPABILITY_MATRIX.md`,
    `PLAN.md` entry.

## Non-goals

- Per-channel *ranges* beyond the single-channel selector. Photoshop stores four independent channel
  ranges in `blendingRanges.ranges`; this ships the composite-gray-or-one-channel control that the
  UI exposes. Preserve the rest on import for round-trip fidelity where cheap, but do not render it.
- "Blend Interior Effects as Group" / "Blend Clipped Layers as Group" checkboxes.
- Knockout.

## Acceptance criteria

- `npm run build`, `npm run typecheck` zero errors; `npm run test` green.
- A parity test proves the GPU factor matches the CPU reference across all five branches of `f(v)`
  and every degenerate case.
- A layer with `thisLayer = {a:0,b:0,c:128,d:255}` visibly drops its highlights, with a smooth ramp
  between 128 and 255 rather than a hard edge.
- Dragging a stop produces exactly **one** history entry.
- Save → reload → the property survives byte-identically; a pre-IMP48 archive still opens.
- A PSD authored in Photoshop with Blend If imports with matching stops; export re-opens in
  Photoshop with the same sliders.
- A pass-through group carrying Blend If isolates.
- Bundle gate stays green.
