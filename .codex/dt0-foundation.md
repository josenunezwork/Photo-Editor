# DT0 — Designer Team foundation

Spec for the foundation phase of `.codex/north-star-designer-team.md`. Blocks DT1–DT8.
Branch: `main` (direct; it is additive and inert). Serial, one milestone.

## Goal

Pin every shared surface the eight lanes code against, add **zero** behaviour: no new authority, no
new provider call, no compiler/renderer change, no UI change. Everything DT0 ships is data grammar,
ports, ADRs, bundle segments and documentation.

## Deliverables

### 1. ADR 0040 — Design Spec Grammar v2

`DesignCandidateSpecV2`: a second zero-authority grammar beside V1 (V1 stays parseable; cassettes
and the shipped Studio path are untouched). Decision content:

- Same discipline as V1: exact own-key records, dense bounded arrays, closed enumerations, permille
  integers quantized to 10, bp integers, lowercase sha-256 digests, canonical domain-separated
  digest, **refusal instead of repair**.
- **Values are referenced, never invented.** This is the design-side analogue of Agent Run's
  "a value the operator never typed can never execute". A spec cannot contain a raw hex colour or a
  raw font name. Colours resolve through `DesignColorSourceV2` — a brand-kit slot, a rank in a
  reference image's locally extracted palette, or a shipped system colour id. Fonts resolve through
  `DesignFontRefV2` — a brand-kit slot or one of the 15 shipped `fontCatalog` ids. A model may
  choose *which* source, never *what value*.
- Element identity: every element carries a stable `id` (closed charset, unique). Evaluator findings
  and critique requests address elements by id (Set-of-Marks principle), never by prose or index.
- Copy is sourced from the brief by default (`brief-objective`, `brief-required-copy-N`,
  `brief-hierarchy-N`). `authored` copy is admitted but flagged `authored: true` so the UI can badge
  it as a proposal — it is not a value channel into a document, because publication still runs
  through the human selection + one-use activation path.

### 2. ADR 0041 — Council provider authority (propose-only)

Providers may author V2 specs and critiques and may do nothing else: no execution, no publication,
no storage write, no capability, no transfer of anything but text/metrics and (with itemised
consent) images the person supplied. Grammar-invalid provider output is **refused**, never repaired.
Judging channels (evaluators) are harness-computed and not model-writable.

### 3. ADR 0042 — Brand Kit and Reference Board as first-class local assets

Persisted, integrity-tagged, editor-visible local assets with a closed grammar; the authority
argument for wiring the three currently inert modules (`storage/creativeStudioDatabase.ts`,
`storage/studioStorageIntegrity.ts`, `intake/localIntake.ts`). DT4 implements; DT0 only decides.

### 4. Grammar module

`src/lib/automation/studio/grammar/designSpecV2.ts` — types + parsers + canonical digest.

```
DesignCandidateSpecV2 {
  version: 'creative-studio-v2', kind: 'design-candidate-spec-v2',
  briefDigest, brandKitDigest | null, referenceBoardDigest,
  source: { sourceDigest, sourceRevision }, directionDigest,
  canvas:   { width, height, artboards: [{ id, role: 'primary'|'adaptation', width, height }] ≤4 },
  grid:     { columns 1..12, gutterPm, marginPm, baselinePm | null } | null,
  palette:  { tokens: [{ id: <8 closed ids>, from: DesignColorSourceV2, alphaBp }] ≤8 },
  typeScale:{ steps: [{ id: <6 closed ids>, sizePm, lineHeightBp, trackingBp, weight, font }] ≤6 },
  background: { kind: 'color', token } | { kind: 'none' },
  elements: [ ≤32, array order IS z-order bottom→top
    image     { id, kind, ref, frame, fit, focalPm|null, radiusPm, opacityBp, blend }
    shape     { id, kind, geometry, sides|null, frame, radiusPm, fill, stroke|null, opacityBp, blend }
    text      { id, kind, role, frame, align, valign, wrap, maxLines|null, runs ≤8, opacityBp }
    treatment { id, kind, look, opacityBp }      // at most one, must be last
  ],
  rationale: { direction ≤240, hierarchy: [elementId…] ≤8, risks: [closed ids] ≤6 }
}
```

Units, all integers: geometry permille of canvas (0…10000, quantum 10); `sizePm` permille of the
**canvas min edge** (constant `DESIGN_TYPE_SIZE_REFERENCE_V2 = 'canvas-min-edge'` states it rather
than implying it); `lineHeightBp` bp of font size; `trackingBp` signed bp of em; `opacityBp`/
`alphaBp` bp; `weight` 100…900 step 100; angles integer degrees 0…359.

Structural rules the parser enforces (refuse, never repair): unique element ids; frame containment;
at most one treatment and it is last; text elements have ≥1 run; polygon requires `sides` 3…12 and
every other geometry requires `sides: null`; artboard ids unique with exactly one `primary`; palette
token ids unique; type-step ids unique; every `token`/`step`/`font` reference resolves inside the
same spec; `rationale.hierarchy` names existing text element ids.

### 5. Evaluator port

`src/lib/automation/studio/evaluators/evaluatorPort.ts`:

```
DesignFindingV1 { evaluator, metric, elementId|null, severity, observedBp, targetLoBp|null,
                  targetHiBp|null, unit }
DesignEvaluatorV1 = (input: DesignEvaluatorInputV1) => readonly DesignFindingV1[]
DesignEvaluatorInputV1 { spec, render: DesignRenderSampleV1, kit: BrandKitFactsV1|null }
```

Closed evaluator ids and metric ids, both exhaustively typed; a registry with fail-closed
registration (duplicate id refuses), deterministic ordering, and a parity test that every declared
evaluator id has a registered implementation *or* is listed in a `PENDING` set with a reason. DT0
ships the port, the closed ids, the registry, and an empty implementation set.

### 6. Reference facts port

`src/lib/automation/studio/references/referenceFacts.ts`: `ReferenceFactsV1` — the closed, textual,
locally computed description of a reference image (palette ranks with coverage, luminance
percentiles, contrast class, warmth, saturation, saliency box, aspect). This is what DT2 sends to a
provider *instead of* pixels, and what `DesignColorSourceV2.source === 'reference'` indexes into.

### 7. Bundle segments

`scripts/chunk-policy.ts` gains five named on-demand classes with predicate helpers, `vite.config.ts`
routes them, `scripts/check-bundle-budget.ts` counts them in the non-Agent on-demand aggregate and
forbids them from precache/boot:

`design-grammar`, `design-council`, `design-evaluators`, `design-substrate`, `design-delivery`.

No fence number changes in DT0 (nothing is emitted into these chunks yet); the classes exist so the
lanes cannot accidentally land in `assets/`.

### 8. PLAN.md

"Designer Team (DT0–DT8)" program entry, 🔵, with the lane table and DT0 ✅ on completion.

## Non-goals (explicit)

No compiler, no renderer, no council call, no UI, no storage wiring, no evaluator implementations,
no Agent Run change. DT0 must be a no-op at runtime.

## Verification

`npm run typecheck`, `npm run test` (new parser/port suites), `npm run docs:check`,
`npm run build`, bundle gate unchanged (byte-for-byte: nothing new is reachable).

## Acceptance

- V2 parser refuses every mutation of a valid fixture that breaks a structural rule (table-driven).
- V1 fixtures still parse and digest identically (no regression in `contracts.ts`).
- Evaluator registry refuses duplicates and reports pending ids.
- `git grep` shows no production importer of the V2 grammar yet — it is inert by design.
