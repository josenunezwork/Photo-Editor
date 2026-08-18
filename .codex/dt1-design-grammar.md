# DT1 — Design Spec Grammar v2 compiler and renderer

Lane spec for `.codex/north-star-designer-team.md` DT1. Branch `dt1-design-grammar`, cut from
DT0's tip. This is the lane that removes the visible quality ceiling: DT0 pinned a grammar that can
*say* palette, type scale, z-order, gradients, strokes, multiple images, rich text, a background and
a grid; nothing can yet *build* any of it. DT1 builds it.

## Goal

Take a `DesignCandidateSpecV2` and a resolution context and produce real editor `Layer[]` in the
authored z-order, with a measured render summary per text element. V1 keeps its compiler, its
renderer, its cassettes and its digests untouched — V2 is a parallel path, not a migration.

## Deliverables

### 1. Resolution (`grammar/designResolutionV2.ts`)

`DesignResolutionContextV2 = { kit: BrandKitFactsV1 | null, referenceFacts: ReadonlyMap<digest,
ReferenceFactsV1>, referencePixels: ReadonlyMap<digest, StudioRgba8PixelsV1> }`, plus:

- `resolveDesignColorV2(source, context) -> '#rrggbb' | null`
- `resolveDesignFontV2(ref, context) -> CSS font stack | null`
- `resolveDesignCopyV2(run, brief) -> string | null`

A colour or font that cannot be resolved **refuses the compile**. It never falls back to a default.
That is the entire point of ADR 0040: a specification authored against one brand kit must not
silently render against another, and a spec that has escaped its context must not be able to
reconstruct brand values. Copy is resolved the same way — a spec naming
`brief-required-copy-5` against a brief with two copy slots is refused, not padded.

Catalog fonts resolve through the shipped `FALLBACK_FONT_CATALOG`, by id, with a parity test that
all fifteen `DESIGN_FONT_CATALOG_IDS_V2` resolve. One table, no private copy that can drift.

### 2. Compiler (`candidates/v2/compilerV2.ts`)

`compileDesignCandidateV2({ spec, brief, context })` → a `DesignMaterializationPlanV2`: every
permille frame mapped to pixels through one shared mapping, every colour and font resolved to a
value, every run's copy resolved, the RGBA byte budget checked exactly as V1's compiler checks it
(`STUDIO_PREPARATION_LIMITS_V1`), and **anything the preparer cannot build refused up front** with a
closed code and the offending element id. Refusal codes are closed and each names one cause; a
refusal that cannot say which element it is about is not admitted.

### 3. Preparer (`candidates/v2/prepareV2.ts`)

`prepareDesignCandidateV2(plan, …)` → real `Layer[]` in z-order:

- **a background layer** — V1 has none, which is why every V1 preset needs a full-bleed image;
- **image elements** — cover/contain with a focal point honoured by the crop, keeping the bilinear
  linear/sRGB sampling of `coverCrop.ts`, plus rounded-corner alpha masking;
- **shape elements** — rect/ellipse/line/polygon, corner radius, solid and linear/radial gradient
  fills, strokes with align and dash, rasterized through the shipped `renderVectorToPixels`;
- **text elements** — real `TextContent` with per-run styling (ADR 0039 runs), size from the type
  scale step (`sizePm` is permille of the canvas MIN EDGE), line height / tracking / weight from the
  step, align, valign, wrap box vs autofit vs clip, `maxLines`;
- **treatment** — the shipped look through `frozenStudioLookV1`, as a document-wide adjustment layer;
- **grid** — materialized as a real `LayoutFrame` (columns / gutter / margins), which is guide
  metadata and paints nothing.

It returns a `DesignTextRenderV2` record per text element (line count, rendered line count, measured
box, overflow in px, effective font size after auto-fit, valign offset). DT3's typography and
copy-fit evaluators are blocked on exactly this, so returning it is part of the deliverable, and it
is a typed record rather than prose.

### 4. Distinctness v2 (`candidates/v2/distinctnessV2.ts`)

The V1 A1–A3 geometry axes generalized from "one rect per role" to "the union of the rects of a
kind", plus type-scale distance, palette distance and element-count distance. All-pairs clique,
maximum mutually-distinct subset, refuse-on-collapse with a stated reason — all kept.

### 5. Substrate honesty

Anything the shipped substrate cannot yet express is recorded in the plan as a
`substrate-pending` note with a closed gap id, a closed fallback id and the element id, and is
rendered with an honest fallback. Nothing is silently dropped.

## Structural rules

1. **Refusal, never repair.** Nothing in this lane clamps, defaults, substitutes or truncates. Every
   refusal is whole-spec, carries a closed code, and carries the element id it is about.
2. **Values are referenced, never invented** (ADR 0040). The compiler is the enforcement point: a
   colour, a font or a line of copy that does not resolve against *this* context refuses.
3. **No new authority.** The plan is data; the preparer returns layers and pixels. Nothing here
   opens a document, publishes, mutates storage, calls a provider, or touches the network. Binding a
   V2 plan to the one-use activation capability is a DT-wiring follow-up, deliberately not here.
4. **One mapping.** Permille → pixels happens in exactly one function, with a parity test against
   V1's `mapStudioFrameToPixelsV1` so the two can never drift apart silently.
5. **V1 is untouched.** No V1 module is edited. V1 thresholds are *imported* by distinctness v2
   rather than copied, so "do not weaken V1's thresholds" is structural rather than reviewed.
6. **Exhaustive `Record`s** for every union crossing (blend mode, text source, substrate gap), so a
   later union change is a compile error rather than a silent hole.
7. Every new optional field on a parsed record is admitted in every reader with a parity test.

## Units and reference points (stated, never implied)

- Frames: permille of the canvas, quantum 10 — DT0's `DESIGN_LAYOUT_UNITS_V2`.
- `sizePm`: permille of the canvas **min edge** — DT0's `DESIGN_TYPE_SIZE_REFERENCE_V2`.
- `radiusPm`: permille of **half the frame's short edge**, so 10000 is the largest geometrically
  expressible corner (a stadium or a circle) and no clamp is ever needed. Stated as
  `DESIGN_CORNER_RADIUS_REFERENCE_V2`.
- `focalPm`: the point of interest as permille of **both** the source image and the destination
  frame; the fit aligns the two. This is CSS `object-position` semantics, it degenerates to V1's
  centre crop at (5000, 5000), and it is the one formula that serves cover and contain alike.
- `widthPm` on a stroke: permille of the canvas min edge, so a stroke keeps its weight when a
  direction is re-rendered at another size.

## Decisions worth recording

- **Treatment is a document-wide adjustment layer**, not V1's image-layer effect chain. DT0's
  grammar says a treatment appears at most once and must be last in an explicit z-order; applying it
  to the image layers only would contradict the rule the grammar itself enforces.
- **Wrap modes are three genuinely different substrate states**: `box` is a wrap box that clips
  (`overflow: 'clip'`), `autofit` shrinks deterministically (`overflow: 'auto-fit'`), `clip` is
  point text that does not reflow (`overflow: 'visible'`, no box). Overflow is therefore a
  *measured* state in the render summary rather than a silent auto-fit.
- **`maxLines` requires a wrap box.** The substrate expresses "at most N lines" as a box exactly N
  lines tall; point text has no box to shorten, so `wrap: 'clip'` with a non-null `maxLines` is
  refused rather than ignored.
- **Palette token alpha reaches text as an eight-digit hex.** `TextContent.color` is an unconstrained
  colour string and both the canvas rasterizer and the project reader accept `#rrggbbaa`, so a token
  declared at 60 % alpha paints at 60 % instead of losing its alpha at the type layer.
- **Distinctness gate is V1's, unchanged.** A1 (shape placement), A2 (image framing) and A3 (type
  zoning) confer distinctness at V1's exact thresholds, 2 of 3. Type-scale, palette and
  element-count distances are computed, thresholded and reported, and are **structurally
  non-conferring** — for exactly the reason V1 excludes its own A4/A5: palette and type scale are the
  two dials that fake variety, and element count without a geometry change is decoration on one
  composition rather than a second direction. The gate is therefore provably no weaker than V1's,
  which is what "do not weaken V1's thresholds" has to mean.

## Non-goals

- No UI. Nothing in `src/ui/**` imports any of this; the lane is **inert on arrival**.
- No provider call, no council, no evaluator implementation, no storage, no publication.
- No substrate change: gradients, stroke alignment, dashes, per-run line height, artboards and the
  baseline grid stay `substrate-pending` until DT6 lands. DT1 renders honest fallbacks and says so.
- No V1 behaviour change of any kind.

## Bundle

No Vite chunk pin is needed while these modules have no importer — Rollup emits nothing for an
unreachable graph, so the `design-grammar` segment DT0 reserved stays empty and the fences do not
move. **Wiring the V2 compiler to the Studio is what first fills `design-grammar-lazy/`, and the
lane that does the wiring owns the fence conversation.** Recorded here as a DT-wiring follow-up so
it is not discovered later.

## Verification

`npm run typecheck`, `npm run test`, `npm run docs:check`, `npm run build`,
`npx vite-node scripts/check-bundle-budget.ts` — all green, with the bundle report byte-identical to
DT0's because nothing new is reachable.

## Acceptance

- A golden fixture spec covering **every** element kind — background, two images (document + local
  reference, cover + contain, focal), four shapes (rect with radius, ellipse with a linear gradient
  and a stroke, dashed line, polygon with a radial gradient), three text elements (mixed-run
  headline, wrapped body, clipped caption), a treatment, a grid and a full eight-token palette and
  six-step type scale — compiles and prepares into layers in the authored z-order.
- Each element kind compiles and prepares in isolation.
- An unresolvable colour, font or line of copy refuses the compile, with the element id.
- A byte-budget overflow refuses the compile.
- Focal crop math: `cover` with a centred focal is **byte-identical** to `coverCropStudioRgba8V1`;
  an off-centre focal moves the window in the stated direction; `contain` letterboxes.
- Distinctness v2 accepts a genuinely different set and refuses three variants of one idea, with the
  maximum mutually-distinct subset carried on the refusal.
- V1 fixtures still compile through the V1 path unchanged.
