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
