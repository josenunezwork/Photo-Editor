# ADR 0040: Design Spec Grammar v2

## Status

Accepted for the Designer Team program (DT0). V1 (ADR 0035) is unchanged and remains
the grammar the shipped Creative Studio path uses.

## Context

The V1 candidate grammar can express five frames, one axis-aligned rectangle, one
cover-cropped image, and two text frames whose copy is chosen from three brief slots and
whose size is derived as a fraction of the frame height. It has no palette, no type
scale, no z-order, no grid, no background, no gradient, no stroke, no second image, and
no way to say what a candidate is trying to do. That ceiling is why the Studio produces
three skeletons rather than three designs.

Raising the ceiling is not the hard part. The hard part is raising it without opening a
value channel. Agent Run's invariant — *a value the operator never typed can never
execute* — is enforced by proving every numeric parameter against the operator's own goal
text. A design grammar cannot work that way: a designer's whole job is choosing values.

## Decision

`src/lib/automation/studio/grammar/designSpecV2.ts` owns `DesignCandidateSpecV2`, a
second zero-authority grammar beside V1, carrying the same discipline (exact own-key
records, bounded dense arrays, closed enumerations, integers with stated units, canonical
domain-separated digest, refusal instead of repair) and one new rule:

**Values are referenced, never invented.**

A specification cannot contain a raw hex colour or a raw font name. Colour resolves
through `DesignColorSourceV2`, which is exactly three arms:

- `{ source: 'brand', index }` — a slot in the operator's own brand kit;
- `{ source: 'reference', digest, rank }` — a rank in the locally extracted palette of an
  image the operator supplied;
- `{ source: 'system', id }` — one of twelve system-shipped colours frozen in
  `DESIGN_SYSTEM_COLORS_V2`.

Font resolves through `DesignFontRefV2`: a brand-kit slot, or one of the fifteen shipped
`src/lib/fontCatalog.ts` fallback ids. A model chooses *which source*; it can never choose
*what value*. This is the ADR 0034 "shipped preset values" channel generalised from
adjustment parameters to design tokens, and it is enforced by the type system and the
parser rather than by a downstream check that a later caller could forget.

Geometry, type size, ratios and angles remain model-authored, because they are
composition rather than value: permille of the canvas (quantum 10), permille of the
canvas min edge for type size (stated by `DESIGN_TYPE_SIZE_REFERENCE_V2`, not implied),
bp for ratios, whole degrees for angles. All are bounded and refused rather than clamped.

Every element carries a stable `id` from a closed charset. Findings (ADR 0040's companion
evaluator port) and critique requests address elements by id, never by prose or array
index — grounding by stable mark rather than by description.

Copy defaults to brief slots (`brief-objective`, `brief-required-copy-N`,
`brief-hierarchy-N`). `authored` copy is admitted, but the parser binds it to an explicit
`authoredText` field in both directions, so a specification cannot carry model-written
copy without declaring that it did. The UI badges it; publication still runs through
human selection and the existing one-use activation, so this is a proposal channel and
not a mutation channel.

Structural coherence is enforced whole-spec: unique element ids, frame containment, at
most one treatment and it must be last (it is document-wide), polygons and only polygons
carry `sides`, exactly one primary artboard when artboards are declared, and every
palette-token and type-step reference resolves inside the same specification. A spec can
therefore never depend on ambient state.

## Consequences

V2 is inert on arrival: DT0 adds the grammar, its parser, and its tests, and no
production module imports it. DT1 writes the compiler and renderer against it, DT2 has
providers author it, DT3 measures what it renders to, DT7 uses its artboards.

Because colour and font are references rather than literals, a specification is not
renderable without its brand kit and reference facts. That is deliberate: it means a spec
leaked out of context cannot reconstruct brand values, and a spec authored against one
kit cannot silently render against another.

The twelve system colours are a shipped, reviewed value table. Adding to it is a product
decision with the same standing as adding a look preset, not a config edit.

V1 keeps its parsers, digests and cassettes untouched, so the shipped Studio path and its
evidence chain are unaffected by anything in this ADR.
