# IMP49 — PSD layer-effects import

**Status:** ✅ shipped 2026-08-19 — see `PLAN.md` § IMP49
**Answers:** Photoshop-parity review, weakness #2 — *"layer effects import as nothing (reported, not
approximated)"*.
**Effort:** M · **Sequencing:** second of the Photoshop-parity program, after IMP48 Blend If.
**Baseline:** `38f5fb4`, everything green.

---

## The complaint, exactly

[`photoshop.ts:143`](src/lib/project/photoshop.ts:143) declares layer effects `import: 'none'`, and
[`photoshop.ts:1105`](src/lib/project/photoshop.ts:1105) already *detects* `source.effects` — it just
emits a `layer-effects-not-imported` warning instead of reconstructing anything. Open a PSD with a
drop shadow and the shadow is gone, with a note saying so.

## Why this is a mapping, not a feature

**The renderer already has all eight styles.** `LayerStyleRenderer` ships drop-shadow, inner-shadow,
outer-glow, inner-glow, bevel-emboss, stroke, color-overlay, and gradient-overlay, and
[`render()`](src/engine/LayerStyleRenderer.ts:496) iterates **every** enabled style — splitting them
into a `below` pass (drop-shadow, outer-glow) and an `above` pass (the rest). ag-psd already parses
`layer.effects`. Nothing new has to be drawn; the parameters have to be translated correctly.

---

## Ground truth (verified against the tree at `38f5fb4`)

### The app's eight styles, with their real defaults

Pinned literally by [`Layer.test.ts:328`](src/model/Layer.test.ts:328), so these are contract, not
convention. Colours are **hex strings**; opacity is **0..1**; sizes and distances are **pixels**.

| Style | Params |
| --- | --- |
| `drop-shadow` | `color` `opacity:0.55` `distance:8` `angle:135` `size:8` |
| `inner-shadow` | `color` `opacity:0.5` `distance:8` `angle:135` `size:6` |
| `outer-glow` | `color` `opacity:0.6` `size:16` — **no angle**, correctly |
| `inner-glow` | `color` `opacity:0.6` `size:14` |
| `bevel-emboss` | `highlightColor` `shadowColor` `angle:135` `size:8` `depth:1` `opacity:0.75` |
| `stroke` | `color` `opacity:1` `width:3` `placement:'outside'` |
| `color-overlay` | `color` `opacity:0.5` |
| `gradient-overlay` | `color1` `color2` `angle:90` `opacity:0.85` |

`size` is a blur radius that the renderer converts to sigma as `size * 0.5`
([`LayerStyleRenderer.ts:309`](src/engine/LayerStyleRenderer.ts:309)). `placement` is
`'inside' | 'center' | 'outside'`, mapped to a shader int at
[`:327`](src/engine/LayerStyleRenderer.ts:327) — the same three values Photoshop offers.

### The angle trap — two different conversions, both verified

This is the one that would ship silently. **Derived from the shader and then confirmed on screen.**

The shadow offset is `uOffset = (cos θ·d/w, −sin θ·d/h)` and the shader samples `vUv − uOffset`
([`:306`](src/engine/LayerStyleRenderer.ts:306), [`:12`](src/engine/LayerStyleRenderer.ts:12)). UV
y is **up** (the compositor maps `docPx.y = (1 − vUv.y)·H`), so the shadow's screen offset is
`(cos θ·d, +sin θ·d)` with y **down**:

> **This app's shadow angle is the direction the shadow FALLS, clockwise from east.**
> **Photoshop's is the direction the light COMES FROM, counter-clockwise from east.**

Shadow falls opposite the light, so `cos θ_app = −cos θ_ps` and `sin θ_app = sin θ_ps`:

```
angle_app = 180 − angle_psd          # drop-shadow, inner-shadow
```

*Verified:* the app's own default 135° renders a shadow to the lower-**left**; Photoshop's 135°
puts it lower-**right**. Photoshop's default 120° maps to 60°, which lands lower-right. ✅

Bevel is **not** the same rule, because `uLight` is a light direction rather than an offset
([`:354`](src/engine/LayerStyleRenderer.ts:354)). The shader highlights where
`−dot(n_inward, uLight) > 0` ([`:166`](src/engine/LayerStyleRenderer.ts:166)), which puts the
highlight on edges whose **outward** normal is `(cos θ_app, sin θ_app)` in screen coords, y down —
i.e. the app's bevel angle is the light-from direction measured **clockwise** from east. Photoshop's
is the same quantity measured counter-clockwise:

```
angle_app = (360 − angle_psd) mod 360    # bevel-emboss
```

*Verified:* at 135° the app highlights **left + bottom**; Photoshop at 135° highlights **top + left**.
135 → 225 puts the highlight top-left. ✅

> The app is internally inconsistent by 180° between its own shadow and bevel conventions. That is a
> pre-existing quirk and **not in scope to change** — altering it would silently move every existing
> document's shadows. The importer absorbs the difference instead.

### ag-psd's shape

```ts
interface LayerEffectsInfo {
  disabled?: boolean;
  scale?: number;
  dropShadow?: LayerEffectShadow[];        // ARRAY — Photoshop allows several
  innerShadow?: LayerEffectShadow[];       // ARRAY
  outerGlow?: LayerEffectsOuterGlow;       // single
  innerGlow?: LayerEffectInnerGlow;        // single
  bevel?: LayerEffectBevel;                // single
  solidFill?: LayerEffectSolidFill[];      // ARRAY → color-overlay
  satin?: LayerEffectSatin;                // NO COUNTERPART
  stroke?: LayerEffectStroke[];            // ARRAY
  gradientOverlay?: LayerEffectGradientOverlay[]; // ARRAY
  patternOverlay?: LayerEffectPatternOverlay;     // NO COUNTERPART
}
```

Because `layer.styles` is itself an array the renderer iterates in order, **Photoshop's arrays map
1:1** — three drop shadows become three `drop-shadow` entries. No collapsing, no "first one wins".

Two traps in the payload types:

- **`size` / `distance` / `choke` are `UnitsValue`, not numbers**: `{ units: Units; value: number }`
  where `Units` is `'Pixels' | 'Points' | 'Picas' | 'Millimeters' | 'Centimeters' | 'Inches' |
  'None' | 'Density'`. Reading `.value` blindly treats 0.5 **inches** as 0.5 **pixels**. Convert
  through the document DPI, and warn rather than guess on `'None'` / `'Density'`.
- **`color` is `Color = RGBA | RGB | FRGB | HSB | CMYK | LAB | Grayscale`**, not RGB. `FRGB` is
  0..1 floats where `RGB` is 0..255; `Grayscale` is `{ k }`. A naive `.r/.g/.b` read produces black
  for half the variants.

Also: `enabled` and `present` are separate flags, `effects.disabled` disables the whole set, and
`effects.scale` scales every measurement.

### What the renderer structurally cannot express

Each of these must be **reported**, not approximated:

| Photoshop | Why it cannot land |
| --- | --- |
| Per-effect blend mode | Styles composite Normal/src-over only. PS defaults shadows to Multiply, glows to Screen |
| `contour` on every effect | No contour input anywhere |
| `spread` / `choke` | The blur has radius only |
| `noise`, `jitter`, `range` | Not modelled |
| Bevel `style`, `technique`, `direction`, `soften`, `altitude`, gloss contour | Only angle/size/depth |
| Stroke `fillType: 'gradient' \| 'pattern'` | Stroke is a flat colour |
| Gradient `type` (radial/angle/reflected/diamond), `scale`, `reverse`, `dither`, multi-stop | Two colours and an angle |
| `satin`, `patternOverlay` | No counterpart at all |
| `useGlobalLight` | No document-level global light |
| `layerConceals` / knockout | Not modelled |

---

## The mapping

| PSD | App style | Conversion |
| --- | --- | --- |
| `dropShadow[i]` | `drop-shadow` | `angle: 180 − a`, `distance: px(distance)`, `size: px(size)`, `color: hex(color)`, `opacity` |
| `innerShadow[i]` | `inner-shadow` | same |
| `outerGlow` | `outer-glow` | `size: px(size)`, colour, opacity |
| `innerGlow` | `inner-glow` | same |
| `bevel` | `bevel-emboss` | `angle: (360 − a) mod 360`, `size: px(size)`, `depth: strength/100`, `highlightColor`, `shadowColor`, `opacity: highlightOpacity` |
| `solidFill[i]` | `color-overlay` | colour, opacity |
| `stroke[i]` | `stroke` | `width: px(size)`, `placement: position`, colour, opacity; non-colour `fillType` → warn |
| `gradientOverlay[i]` | `gradient-overlay` | `color1`/`color2` = first/last `colorStops`, `angle`, `opacity`; >2 stops or non-linear `type` → warn |
| `satin`, `patternOverlay` | — | warn only |

`px(v)` resolves a `UnitsValue` against the document DPI and multiplies by `effects.scale`.

## Wiring spots

1. `src/lib/project/photoshop.ts` — `importLayerEffects(source, document, warnings, layer)`, plus
   colour and `UnitsValue` helpers; call it from both the raster and group import paths; delete the
   blanket `layer-effects-not-imported` warning in favour of precise per-feature codes.
2. `src/model/Layer.ts` — `RasterLayerOptions` / `GroupLayerOptions` gain `styles?: LayerStyle[]`
   **if** the factories do not already accept them (IMP48 added `blendIf` the same way; confirm).
3. `PHOTOSHOP_CAPABILITY_ENTRIES` — 'Layer effects' `import` goes `'none'` → `'partial'` with the
   boundary spelled out, worded like IMP48's 'Blend If' entry.
4. Tests — `src/lib/project/layerEffects.roundTrip.test.ts`, shaped like
   `blendIf.roundTrip.test.ts`; plus a pure unit test for the two angle conversions and the
   `UnitsValue` / `Color` normalizers.
5. Docs — `docs/USER_GUIDE.md`, `docs/CAPABILITY_MATRIX.md`, `PLAN.md`.

## Non-goals

- **Export** (`export: 'none'` stays). That is IMP50 — shipped 2026-08-19, see `PLAN.md` § IMP50.
- Approximating any row of the "cannot express" table.
- Changing the app's own angle conventions.

## Acceptance criteria

- `typecheck` / `build` / `test` / `docs:check` green; bundle gate green (**3.96 kB boot headroom** —
  this milestone is import-path code in `photoshop.ts`, which is a lazy chunk, so it should not touch
  boot; verify).
- A PSD authored with a drop shadow at Photoshop's default 120° renders its shadow **lower-right**,
  matching Photoshop, and a bevel at 135° highlights **top-left**.
- Multiple drop shadows on one PSD layer import as multiple style entries.
- A `UnitsValue` in inches converts through DPI; `'None'`/`'Density'` warns instead of guessing.
- Every `Color` variant produces a sane hex; none silently becomes black.
- Every unsupported feature in the table produces its own warning code, and `fidelity` is `lossy`.
