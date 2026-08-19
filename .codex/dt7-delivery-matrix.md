# DT7 — Delivery matrix: from a pick to a client package

Branch `dt7-delivery-matrix`. Depends on DT1 (V2 compiler/renderer); uses DT6c artboards if they
land, and falls back to per-size re-render if they do not. Authority unchanged: publication remains
human selection → one-use activation → checked executor → **new** document (ADR 0037).

## The problem

The Studio's `publicationKind` is the closed literal `'new-unsaved-editable-tab'`. One canvas per
session, sized to the source and clamped to 2048, never to a named deliverable size. Zero export
formats are reachable from the Deliver stage. So the program's own stated acceptance — "a poster and
two social adaptations" — is currently unreachable by construction, and a person who picks a
direction gets exactly one document at one size.

## What DT7 builds

### 1. Named deliverable sizes

A closed, shipped catalogue of deliverable classes with real dimensions and safe areas: poster
(A2/A3/US Tabloid), social square/story/landscape, web banner set, print flyer. Each entry states
its pixel size at a stated DPI, its safe-area inset, and its minimum body type size — the last one
matters because DT3's `body-size-on-min-edge` evaluator needs a target per class, and "12pt" means
nothing without knowing the physical size.

### 2. Reflow, not rescale

A poster squashed into a story frame is not an adaptation. The V2 spec is canvas-independent
(permille geometry, type sized off the canvas min edge), and `grid` gives relative structure, so
re-rendering a selected direction at a new aspect is lawful. Reflow rules, in order:

1. Artboards (DT6c) when available — each artboard is a real board with its own frames.
2. Otherwise per-size re-render through the V2 compiler with **declared** reflow behaviour per
   element: `anchor` (which grid edge it holds), `growth` (fixed / proportional / fill), and
   `dropAt` (an aspect threshold below which the element is omitted rather than crushed).

Reflow behaviour is authored in the spec, not inferred at render time — an inferred reflow is a
silent design decision, which is exactly what this program refuses to make on the person's behalf.
Elements without declared behaviour reflow proportionally and the deliverable is **flagged**, not
silently shipped.

### 3. Every deliverable is an editable document

No flattened copies. Each size publishes through the existing checked path into its own new
unsaved editable tab, or into one document with multiple artboards if DT6c shipped. The person can
open any adaptation and keep working — which is the whole difference between a design tool and a
poster generator.

### 4. Production manifest

One record per deliverable: name, size, DPI, format, colour profile, spec digest, brand-kit digest,
evidence-pack digest, and the DT3 findings summary at that size. A deliverable that fails an
evaluator at its own size (body type too small on the banner, contrast lost after the crop) is
listed as failing — the manifest is a truthful record, not a certificate.

### 5. Export and handoff

- Reuse the shipped export queue and `planProjectExport`; formats already reachable are PNG / JPEG /
  WebP / AVIF / TIFF / BMP / PDF.
- **PDF gains bleed, trim and media boxes plus crop marks**, still `/DeviceRGB` and labelled RGB —
  no CMYK claim (see non-goals).
- **SVG export** of a vector+text document (the shipped per-layer CSS/HTML/SVG handoff generalises
  to a whole document).
- Handoff package: brand tokens as JSON, type scale as CSS custom properties, per-element geometry —
  the artifact a developer is actually given.

## Non-goals, stated so nobody infers them

No CMYK conversion, no ICC device-link, no spot colours, no PDF/X conformance claim. The colour
pipeline is linear-sRGB working / sRGB display and DT7 does not change it; a print shop needs a
real prepress step and saying otherwise would be a lie told in a manifest. Recorded as deferred.

## Tests

Reflow determinism (same spec + same size → identical output); each declared reflow behaviour;
`dropAt` omitting rather than crushing; manifest digests binding the exact spec and evidence;
PDF box geometry at a known bleed; SVG round-trip of text and vector; refusal when a deliverable
size exceeds the byte budget. e2e: pick a direction, produce poster + two adaptations, confirm three
editable tabs and one manifest, source document untouched.

## Acceptance

The program's original vertical slice, finally reachable: brief in → three distinct directions →
one refined → delivered as a poster plus two social adaptations, all editable documents, with a
manifest that reports each one's measured findings honestly.

---

## Implementation record (2026-08-18)

Shipped as `src/lib/automation/studio/delivery/**` plus `src/lib/export/pdfProduction.ts` and an
additive `production` option on `encodePdf`. ADR 0043 records the decisions. Where the plan above
had to be sharpened, it is written down here rather than left as a difference nobody stated.

### The 2048 px ceiling is real, and is reported rather than hidden

`STUDIO_PREPARATION_LIMITS_V1` caps a prepared canvas at 2048 px per edge and 4.19 Mpx. An A2
poster at 300 dpi is 5031 × 7086 px, so **no print-production density is producible in this
build**. Rather than quietly downscaling and still calling it "A2 300 dpi" in a manifest, the
catalogue carries both: the production classes, reported as over the limit with the exact overage,
and proof classes at the density that does fit (A2 at 85 dpi, A3 at 120, US Tabloid at 118, A5 at
200). Widening the limit is a safety decision and is recorded as deferred.

### Reflow is a digest-pinned sidecar, not a grammar field

The spec says reflow behaviour is "authored in the spec". It is authored in `DesignReflowSpecV2`,
a separate record pinned to one specification by digest, because adding an optional field to
`DesignCandidateSpecV2` obliges every reader to admit it with a parity test and five of those
readers belong to other lanes. Folding it into V2 is the stated deferred alternative.

### Frames scale by the contain ratio; the type divergence is measured

The first implementation scaled frames by the canvas **min-edge** ratio, on the reasoning that
type is sized off the min edge so boxes and copy should move together. Its own tests refused it:
a portrait poster taken to a landscape canvas pushed every full-bleed element off the page, so
"proportional" was a refusal in the common case. Frames now scale by the **contain ratio**
`min(Wt/Ws, Ht/Hs)`, which is the unique scale at which the whole source page still fits, so no
anchor ever needs a clamp.

Type still scales by the min-edge ratio, because V2 pins `sizePm` there and rescaling the type
scale would be inventing one. The two therefore diverge on an aspect change — 800×1000 → 1920×1080
scales boxes by 1.08 and type by 1.35. That is a real consequence of a grammar this lane may not
change, and the response is the `type-scale-divergence` class check, which is 10000 when it has not
happened and 12500 in that example.

### Class checks are DT7's, and are labelled as DT7's

DT3's `typography`/`copy-fit` evaluators are still pending, and a lane that may not edit
`evaluators/**` cannot fill them. The manifest therefore carries two lists: DT3's findings, measured
at the deliverable's own size, and DT7's four class checks (`body-type-size`, `safe-area`,
`media-fit`, `type-scale-divergence`), which need the physical density and the class's declared
minimums that a design evaluator does not have. `deliverableBodySizeTargetPermilleV1` is exported so
DT3's body-size evaluator can consume the same target when it lands.

### Not built

No UI. The delivery matrix is reachable from code and tests; nothing in the Studio workspace calls
it yet, and the `design-delivery` chunk root is wired in `vite.config.ts` so the day a surface
imports it the bytes land in the reserved root instead of `assets/`.

### Adversarial pass (post-implementation)

An adversarial review of the lane found five confirmed defects and eight lesser
ones; all are fixed. The two that mattered were both the shape this program keeps
finding — a number or a state reporting success about something visibly broken.

1. **Crop marks were drawn on printed artwork for 8 of 8 print classes.** The
   mark margin was a fixed 18 pt and the marks were measured outward from the
   TRIM box, so any bleed over 6 pt put them inside the bleed. Every print class
   carries a 3 mm bleed (8.5 pt), so all eight marks intruded on all eight
   classes — while the file's own docblock said they never do. The margin now
   clears the bleed and the extent is measured from the bleed edge. The old test
   asserted the marks were outside the *trim*, which the construction guaranteed;
   it now samples all eight segments against the bleed box, at a real 3 mm bleed,
   across every print class in the catalogue.
2. **The SVG handoff reported success while dropping four text behaviours.** It
   writes one unwrapped, top-anchored line; the raster wraps, applies `valign`,
   clips at `maxLines` and may shrink an auto-fit box. None of it was reported.
   Four divergence ids now are, and the docblock claiming the compiler had
   already resolved vertical alignment (it has not) is corrected.
3. `summariseDeliveryExportV1` decided success from an empty failure list, so
   `{total: 3, succeeded: 0, failed: []}` announced "Exported all 3 deliverables."
4. The tokens package exported the first run's RESOLVED weight while its comment
   promised the step's own weight; the plan does not carry the base weight, so
   the comment is corrected and the value pinned rather than silently wrong.
5. `pdf.ts` wrote the artwork offset with a bare `toString`, bypassing the
   writer's four-decimal / no-exponent rule.

The lesser findings were all unpinned constants — mutation testing showed the
suite stayed green with the screen classes' minimum body sizes replaced by a
constant, every SVG element moved to the origin on a transparent ground, the
`aspect-changed` computation deleted, and the title word-boundary rule removed.
Each now has a test that fails on that substitution.
