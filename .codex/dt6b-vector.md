# DT6b — Vector substrate (branch `dt6b-vector`)

Lane of the Designer Team program (`.codex/north-star-designer-team.md`, phase DT6). Wave one
(DT0–DT5) is on `main`; this lane widens the **vector sidecar** so a designer can draw what DT1's
compiler already wants to say.

## Why

`VectorFill` is a solid `#rrggbb` plus an alpha. `VectorStroke` is centre-aligned, solid, one
width, round caps and joins, no dashes. `shapePathFromRect` has square corners. That is not a
drawing substrate, and DT1 already says so out loud: `compilerV2.ts` emits
`substrate-pending` findings with the closed gaps `gradient-fill`, `stroke-align` and
`stroke-dash`, each with a stated fallback (`solid-gradient-mean`, `centre-aligned-stroke`,
`solid-stroke`). This lane makes those three real, plus corner radius, in the shipped sidecar —
so a Studio-authored shape and a hand-drawn shape are the same object.

`src/lib/automation/**` is off limits to this lane, so the `substrate-pending` findings stay as
they are: flipping them to `rendered` belongs to whoever next edits DT1. What this lane owes is
a substrate that can express them.

## What ships

### 1. Gradient fills, interpolated in linear light

New model types in `src/model/VectorContent.ts`:

```ts
type VectorGradientStop = { offset: number; color: string; alpha: number };
type VectorGradient =
  | { kind: 'linear';  angleDeg: number; stops: VectorGradientStop[] }
  | { kind: 'radial';  centerX: number; centerY: number; radiusScale: number; stops: VectorGradientStop[] };
```

`VectorFill` gains **optional** `gradient?: VectorGradient` (the `quad` / `vector` additive
precedent — no version bump, absent means exactly today's behaviour). When present and the fill
is enabled, the gradient paints; `color` stays as the **declared solid fallback**, used on the
DOM-less path and if the platform refuses to build a gradient. `fill.alpha` remains the fill's
overall opacity and multiplies every stop's own alpha.

Geometry is resolved against the shape's **flattened bounding box**, so a gradient survives
moving, scaling and re-authoring the path:

- linear: `angleDeg` measured clockwise in screen space (y down), `0°` = left→right. The gradient
  axis is the bbox diameter along that direction, centred on the bbox centre, so `t = 0` and `t = 1`
  land on the box's extreme *extent* along that direction — the furthest the box reaches, projected
  onto the axis. **Not** its corners, except on a square: a 40×20 box at 45° puts the endpoints at
  (35, 25) and (5, −5), which are not corners. An earlier draft of this file said "corners" and was
  wrong about every non-square box; the geometry it describes was correct throughout.
- radial: centre at `(centerX, centerY)` in 0..1 of the bbox; radius =
  `radiusScale × max(bboxW, bboxH) / 2`, so `radiusScale = 1` on a square touches the edges and
  `√2` reaches the corners.

**Linear light is the load-bearing part.** `AGENTS.md` and `colorProfile.ts` make linear-sRGB the
working space, and `LayerStyleRenderer`'s gradient overlay already mixes there. canvas2d's
`CanvasGradient` interpolates in *premultiplied sRGB*, which is the classic muddy-midpoint result.
So the ramp is **sampled here**, in linear light, and handed to canvas as a dense stop list:

`sampleVectorGradientRamp(gradient, samples)` (pure, exported from `src/lib/vector.ts`) walks
`samples + 1` uniform offsets, finds the bracketing authored stops, mixes their **linear** channels
(and alpha, which is not gamma-encoded) and converts back to sRGB bytes.

`VECTOR_GRADIENT_RAMP_SAMPLES = 256` is not a taste number. Between two adjacent emitted stops
canvas still lerps in sRGB, so a residual survives: the chord error of `linear_to_srgb` over one
interval, plus the 8-bit quantization of the emitted stops. That error is worst next to black,
where the transfer curve is steepest. Measured across black→white, the largest error **anywhere on
the ramp** is 4.8 of 255 at N = 64 (plainly visible banding), 1.7 at N = 128, and 0.49 at N = 256 —
256 is the first power of two that lands below a single 8-bit level. The suite measures the shipped
ramp against those three figures, so the constant is a checked bound rather than a stated one.

Falsifiable check, not a tautology: the midpoint of `#000000 → #ffffff` must be **188**
(`linear_to_srgb(0.5) = 0.7354`), not 128. A test that only asserted "the function returns what the
function computes" would pass under an sRGB mix; this one fails.

**What those pixel values are asserted against, stated plainly.** Not a real rasteriser. The node
suite has no canvas, so the emitted ramp is sampled through a hand-written model of what canvas does
between stops (`GradientStub.colorAt` in `vector.test.ts`), and the assertions compare against that.
The model is faithful and the test is load-bearing — reverting the linear conversion makes it fail
on the exact sRGB row the comment predicts — but "asserted against a modelled canvas" is the honest
description, and "pixel-asserted" would overstate it. A real-rasteriser check belongs in a browser
canary.

### 2. Stroke properties

`VectorStroke` gains five **optional** fields, every default chosen so an archive written before
this lane renders byte-identically:

| field | values | default | today |
|---|---|---|---|
| `align` | `center` \| `inside` \| `outside` | `center` | centre |
| `cap` | `butt` \| `round` \| `square` | `round` | round |
| `join` | `miter` \| `round` \| `bevel` | `round` | round |
| `miterLimit` | ≥ 1 | 10 | canvas default |
| `dash` | `{ pattern: number[]; offset: number }` | absent | solid |

`dash.pattern` is 1..16 entries of absolute source-space px, each finite and ≥ 0 with at least one
> 0 (an all-zero pattern paints nothing and is refused, not "helpfully" ignored). `dash.offset` is
absolute px and may be negative.

**Alignment changes geometry and is done exactly, not approximated.** An inside-aligned stroke of
width *w* is, by definition, the set of points within *w* of the boundary that lie inside the
shape — which is exactly `centre-stroke(2w) ∩ interior`. So:

- `inside`: `ctx.clip(path, 'nonzero')`, then stroke at `2w`. Exact.
- `outside`: `centre-stroke(2w) − interior`. Canvas clipping only intersects, and the *nonzero*
  complement is not expressible as a single even-odd clip (a nonzero-solid donut's complement is
  not `rect XOR path`), so the double-width stroke is rasterized into a scratch canvas, the
  interior is removed with `destination-out`, and the result is drawn in. Exact for any subpath
  arrangement. This is masking inside one layer's own rasterization, in the same canvas2d
  escape hatch `renderTextToPixels` and `renderVectorToPixels` already are — no layer compositing
  moves off WebGL2.

**The one caveat, stated rather than glossed.** The mask edge coincides exactly with one edge
of the stroke — the outer edge for `inside`, the inner edge for `outside` — because both *are*
the path. Canvas antialiases the clip and the `destination-out` fill as well as the stroke, so
along that single edge the partial pixels carry the product of two antialiased coverages
instead of one and read slightly lighter than a true offset outline. Fully covered and fully
uncovered pixels are unaffected: the stroke's **position and weight are exact**, only the
softness of that one edge is not. Doing better means offsetting the path, which needs curve
offsetting with cusp and self-intersection handling — the same machinery the boolean ops below
need, and not shipped here.

**Alignment needs an interior to be aligned against.** A path that encloses no area — a line, an
open pen path, a closed degenerate segment — has no inside, and the double-width trick would paint
either nothing (`inside`) or a stroke of the wrong weight (`outside`). So the renderer *measures*:
`pathEnclosesArea(path)` flattens the path and sums the shoelace area of its **closed** subpaths;
below `1e-6` px² the stroke renders centred. This is a measurement, not a guess — a rectangle
scores its area, a two-anchor closed segment scores zero, and the two take different branches.

Stroke paint stays solid: DT1's `DesignStrokeV2` carries a single `token`, and a gradient stroke
would need the whole alignment mask again for no caller. Recorded as not shipped, below.

### 3. Corner radius on rectangles, and the star primitive

`shapePathFromRect(kind, rect, sides?, options?)` gains a fourth **optional** argument
`{ cornerRadius?: number; innerRatio?: number }`. All three existing call sites are positional up
to `sides` and are untouched.

- `cornerRadius` applies to `rect` only, in source-space px, clamped to `min(w, h) / 2` — the same
  clamp `shapeGeometryV2.roundedRectPath` already ships, kept identical so a Studio rounded rect
  and a hand-drawn one agree. Non-finite or ≤ 0 gives a square-cornered rect.
- New `VectorShapeKind` member **`star`**: `sides` is the point count (3..12, the polygon clamp),
  `innerRatio` the inner radius as a fraction of the outer (0 < r ≤ 1, default
  `VECTOR_STAR_DEFAULT_INNER_RATIO = 0.5`), 2n alternating vertices, vertex 0 at the top like
  `polygon`.

Adding a `VectorShapeKind` member is deliberately the change that proves the exhaustive-`Record`
guards work: `SHAPE_KIND_STATUS_LABELS` in `toolStatus.ts` is a `Record<ShapeKind, string>` and
fails `tsc` until star is named.

Tool-side: `ToolOptionsState` gains `shapeCornerRadius` (0..500 px, rect only) and the shape-kind
toggle gains Star; `shapeSides` is reused as the star's point count.

**Arc is not shipped** — see below.

### 4. Boolean path operations — NOT shipped

Deliberate. Unite/subtract/intersect/exclude on bezier paths needs curve-curve intersection,
splitting, winding classification and reassembly; a partial one is worse than none (the lane brief
says so), and everything above is a substrate the rest of the program is blocked on today.
Recorded here and in the lane report rather than half-done.

## Readers admitting the new fields (parity)

Every optional field is admitted in **every** reader, each with a parity test:

| reader | file | obligation |
|---|---|---|
| parse | `model/VectorContent.ts` `validateVectorContent` | admits, refuses malformed whole |
| clone | `model/VectorContent.ts` `cloneVectorContent` | deep-copies stops and dash pattern |
| project load | `lib/project/gimpshop.ts` `parseLayerManifest` | already routes through `validateVectorContent` |
| render | `lib/vector.ts` `renderVectorToPixels` | paints them |
| path edit | `lib/vectorPathEdit.ts` | rebuilds only `path`, so style survives |
| panel | `ui/panels/PropertiesPanel.tsx` | edits align/cap/join/dash and the gradient's two ends |

The round-trip test writes a shape carrying every new field, serializes, re-parses, and asserts
deep equality — the parity test is "nothing was dropped", not "the parser returns what it returns".

## Refusal, never repair

Refused (whole content dropped): a gradient with fewer than 2 or more than 16 stops; a stop offset
outside 0..1 or out of order (equal offsets are legal — that is how a hard stop is drawn); a
malformed stop colour; a non-finite angle/centre/radius; `radiusScale ≤ 0`; an unknown
`kind`/`align`/`cap`/`join`; `miterLimit < 1`; a dash pattern that is empty, over 16 entries,
negative, non-finite, or all zero.

Canonicalized (a bijection on the rendered result, not a repair, and documented at the parser):
`angleDeg` reduced modulo 360; stop/fill alpha clamped to 0..1 (the shipped `parseFill`
precedent). Stop **offsets** are refused rather than clamped, because a clamped offset silently
relocates a stop and reorders the ramp.

## Bundle

Nothing here is optional-surface: gradients, stroke properties and corner radius are the Shape and
Pen tools' own behaviour, reached from the eager editor path, so none of it belongs in the
`design-substrate` on-demand root. Boolean ops would have been that root's tenant and are not
shipped. No fence is touched.

Measured against a build of this branch's base commit: entry 292.98 → **293.24 kB** gzip
(+0.26), boot 508.19 → **510.58 kB** (+2.39). Budgets 340 / 520, so 9.42 kB of boot headroom
remains — thin, but inherited from wave one rather than spent here.

## Gates

`npm run typecheck` · `npm run test` · `npm run docs:check` · `npm run build` ·
`npx vite-node scripts/check-bundle-budget.ts`.

## Gate results

`typecheck` clean · `test` 10053 passed / 3 skipped across 783 files (base 9959/3, so +94 tests)
· `docs:check` passed · `build` clean · bundle budget green.

## Deviations recorded during implementation

- Gradient **strokes** are not shipped (fills only). DT1's grammar has no stroke gradient.
- Multi-stop gradients are model- and renderer-complete (2..16 stops); the Properties panel edits
  the **first and last** stop plus kind and angle. Authoring a third stop is a model/automation
  capability this lane does not give the panel.
- Arc primitive not shipped: an open elliptical arc needs start/sweep tool options and a preview
  affordance that the drag-rect Shape tool has no room for; star covers the "one more primitive"
  ask with no new tool state beyond the existing `shapeSides`.
- Inside/outside stroke alignment is exact in position and weight but antialiases one edge
  twice; see the caveat under §2. Offsetting the path is the fix and is deferred with the
  boolean ops that need the same machinery.
- Radial gradient `centerX`/`centerY`/`radiusScale` are model- and renderer-complete but not
  exposed in the Properties panel, which seeds a centred, edge-touching radial. Authoring an
  off-centre radial is a model/automation capability, not a panel one, in this lane.
- `src/lib/automation/**` was off limits, so DT1's three `substrate-pending` findings
  (`gradient-fill`, `stroke-align`, `stroke-dash`) still report as pending. The substrate can
  now express all three; flipping the findings to `rendered` belongs to whoever next edits DT1.
