# ADR 0043: The Delivery Matrix, Declared Reflow, and the Production Manifest

## Status

Accepted for the Designer Team program (DT7). Implemented by
`src/lib/automation/studio/delivery/**` plus `src/lib/export/pdfProduction.ts`.
Authority is unchanged; see "What this does NOT change" below.

## Context

The Creative Studio publishes exactly one document per session. `publicationKind`
is the closed literal `'new-unsaved-editable-tab'`, the canvas is sized to the
source and clamped to 2048 px by `STUDIO_PREPARATION_LIMITS_V1`, and no export
format is reachable from the Deliver stage. The Designer Team program's own
stated acceptance — "a poster and two social adaptations" — was therefore
unreachable by construction, not by omission: there was no way to name a second
size, and nothing that could turn a chosen direction into one.

Design Spec V2 (ADR 0040) makes the missing step possible. Its geometry is
permille of the canvas, its type is sized off the canvas min edge, and its `grid`
carries relative structure, so re-rendering a selected direction at another
aspect through DT1's compiler is lawful and produces a real, editable document
rather than a resampled picture.

## Decision

### 1. A closed catalogue of deliverable classes

Thirteen named classes with real physical dimensions, a stated density, a bleed,
per-edge safe areas and a minimum body type size. Every pixel quantity is
DERIVED: a print class states micrometres and a density, a screen class states
pixels and the density its exports are stamped with, and `mediaWidthPx` is always
`trimWidthPx + 2 * bleedPx` rather than a second, independently rounded number.

**Producibility is measured, not asserted.** An A2 poster at 300 dpi is
5031 x 7086 px and this build genuinely cannot prepare it. Those classes stay in
the catalogue and are reported as over the limit with the exact overage; the
proof classes beside them (A2 at 85 dpi, A3 at 120 dpi, US Tabloid at 118 dpi,
A5 at 200 dpi) state the density that does fit. Quietly downscaling a class and
still calling it "A2 300 dpi" in a manifest would be a lie.

### 2. Reflow is DECLARED, never inferred

A `DesignReflowSpecV2` sidecar states, per element, which edge it holds
(`anchor`), how it grows (`proportional` / `fill-width` / `fill-height` /
`fill`), and the aspect thresholds at which it should be omitted rather than
crushed (`dropBelowAspectBp` / `dropAboveAspectBp`). An element with no rule
reflows on the least opinionated default — centred and proportional — and the
deliverable is FLAGGED `undeclared-reflow`. An inferred reflow is a silent design
decision taken on the person's behalf, which this program refuses to make.

The sidecar is a separate record pinned to one specification by digest, rather
than a field on `DesignCandidateSpecV2`, because the program's exact-shape rule
requires every new optional field to be admitted in every reader with a parity
test, and V2 has five readers owned by other lanes. Folding reflow into the
grammar is the stated deferred alternative.

**Frames scale by the contain ratio `min(Wt/Ws, Ht/Hs)`.** That is the unique
scale at which the whole source page still fits the target, so `proportional`
never needs a clamp at any anchor. Type does not scale by that ratio — V2 pins
`sizePm` to the canvas min edge and the type scale is carried over untouched — so
on an aspect change the two diverge. That divergence is real, it is a consequence
of a grammar this lane may not change, and it is REPORTED as the
`type-scale-divergence` class check rather than hidden by rescaling a type scale
nobody authored.

Rounding is applied to the two EDGES of a frame and the extent taken as their
difference. Rounding an offset and an extent independently can add a quantum to
`x + width` and push a legal frame outside the canvas.

### 3. Every deliverable is an editable document

Each adaptation is a full `DesignCandidateSpecV2`, re-parsed before it is
returned, compiled by DT1's compiler unchanged. There is no "adaptation mode"
downstream. A `DeliveryPublicationRequestV1` is an inert list of the deliverables
a person may publish; publishing three is three separate human selections through
three separate one-use activations, each producing its own new document. There is
no batch publish, because one gesture authorising three mutations is exactly the
authority shape ADR 0037 refuses.

### 4. The manifest is a record, not a certificate

Per deliverable: name, size, DPI, format, colour claim, spec digest, resolution
digest, brand-kit digest, evidence digest, DT3's findings AT THAT SIZE, and DT7's
own class checks. Three shapes keep it honest:

- `DeliveryEvaluationV1` is a discriminated union; "not measured" is a variant
  with a reason, never an empty findings array.
- A render sample whose dimensions do not match the deliverable is REFUSED
  (`render-size-mismatch`), not measured. Findings against the wrong rectangle
  are numbers about a different picture.
- `status` orders failing over unmeasured over passing, so `passing` is
  unreachable without a measurement and unreachable with a failing check.

The class checks (`body-type-size`, `safe-area`, `media-fit`,
`type-scale-divergence`) are DT7's own and labelled as such. They need the
physical density and the class's declared minimums, which a design evaluator does
not have; attributing them to DT3's registry would misreport where they came from.

### 5. Export and handoff

The shipped export queue is reused: `planUniqueExportNames` was extracted from
`planProjectExport` so the delivery queue and the project batch share one
collision rule. `encodePdf` gains an optional production geometry that writes
`/BleedBox`, `/TrimBox` and `/ArtBox` beside `/MediaBox` and draws crop marks in a
grown page margin; without it the writer is byte-identical to before.

**The crop-mark margin is measured from the bleed edge, not the trim edge.** A
mark is collinear with a trim edge — that is what makes it a cut line — but its
drawn extent starts outside the BLEED. The two coincide only at zero bleed, which
is the one thing a print deliverable never is: every print class here carries a
3 mm bleed, which is 8.5 pt, so marks measured outward from the trim would lie
2.5 pt inside the artwork. The resulting page still opens and still looks
plausible, which is exactly why it is pinned by a test that sweeps every print
class in the catalogue and asserts no mark segment intersects the bleed box.

SVG export writes a whole vector+text document from the compiled plan, reusing
the shipped `designShapeVectorContentV2` geometry so it cannot disagree with the
raster. It writes ONE unwrapped, top-anchored line per text element, because
wrapping it correctly would mean a second line breaker whose failure mode is an
SVG that silently disagrees with the PNG beside it. The four resulting
differences — no wrap, top anchor, no `maxLines` clip, no auto-fit shrink — are
reported per element as divergences rather than approximated. A tokens package
writes JSON and CSS custom properties from the plan's resolved literals.

## What this does NOT change

Publication remains human selection → one-use activation → checked executor →
**new** document. Nothing in `delivery/**` opens a document, holds a capability,
writes storage, calls a provider or touches the network, and a publication request
is plain data asserted to carry no function, promise or handle.

## Non-goals, stated so nobody infers them

No CMYK conversion, no ICC device link, no spot colours, no PDF/X conformance
claim. The pipeline is linear-sRGB working / sRGB display and DT7 does not change
it. `DELIVERY_COLOR_PROFILE_CLAIM_V1` is the one sentence a manifest may say about
colour, and it says exactly this. A print shop needs a real prepress step; saying
otherwise in a manifest would be a lie in the one artifact whose entire job is to
be true.

## Deferred

- **Artboards (DT6c).** One document with several boards would replace per-size
  re-render. Until then the deliverable set is the board set and each adaptation
  declares no artboards.
- **Reflow in the V2 grammar** rather than a digest-pinned sidecar.
- **Print-production densities.** 300 dpi classes need a tiled or streamed
  preparer to clear `STUDIO_PREPARATION_LIMITS_V1`; widening that limit is a
  safety decision, not a refactor.
- **Embedded fonts in SVG and PDF.** Families are named, not embedded, so a
  recipient without the family substitutes. The tokens package ships the type
  scale beside it for that reason.
- **Text layout in the SVG handoff.** Wrapping, vertical alignment, `maxLines`
  clipping and auto-fit shrink are reported as divergences, not performed.
- **Step weights in the tokens package.** The compiler stores
  `step.weight + run.weightDelta` and keeps no base weight on the plan, so an
  exported `--type-*-weight` is the first contributing run's RESOLVED weight.
  Where that run carries a delta the token differs from the authored type scale.
  Recovering it means threading the specification in beside the plan, which would
  put two sources of one fact in a single writer; the value is pinned by a test
  against the fixture's declared step weights so it cannot move silently.
