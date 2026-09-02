# North star: the Designer Team (DT0–DT8) — DRAFT for owner review, 2026-08-17

Status: **🔵 executed in two waves — DT0–DT5 landed 2026-08-18, then DT2/DT6a/DT6b/DT7/DT8; see
PLAN.md § Designer Team entries, which also carry the open adversarial-pass defects.** The draft
framing below is preserved as authored. Companion to `.codex/north-star-agent-perception.md`
(the Sighted Agent, shipped) and `.codex/north-star-creative-studio.md` (built work) +
`.codex/creative-studio-finish-plan.md` (CS0–CS7). This file supersedes CS3–CS6 of the finishing
plan where they overlap: those items are re-cut here as parallel lanes with a shared foundation
phase, the way IMP43–47 was run. Every lane still gets its own `.codex/<id>-<slug>.md` spec before
implementation.

## Thesis

Today the harness is a **superb pair of hands and a fixed-skeleton poster generator**. It cannot
be anyone's graphic designer because five walls stand between it and design work:

1. **It may not author design.** Agent Run's invariant — *a value the operator never typed can
   never execute* — is enforced literally by regex goal-proving
   (`agentExecutionPolicy.ts:742-758`), so coordinates, type sizes, colours and layout are
   structurally un-authorable. `add_text_layer` takes no x/y (`agentToolSurface.ts:123`), fonts are
   a 4-item enum, colours a 9-name map. The one lawful escape is ADR 0035's *zero-authority
   candidate specification* — and that grammar is five frames, one rectangle, one image, and text
   whose content and typography are derived, not designed (`studio/contracts.ts:49-166`,
   `prepareCandidate.ts:217-241`).
2. **No model is ever consulted about design.** The Creative Studio "council" is three frozen
   presets with template-literal rationales and byte-identity verification
   (`creativeCouncil.ts:80-146`); the critique port has no implementation; reference images are
   reduced to `{digest, filename}` and never seen by anything (`CreativeStudioRoot.tsx:245,457`).
   Brand policy is `null` from the UI (`:240-242`).
3. **It cannot measure design.** Perception is photo-centric (12 `inspect_image` metrics, all
   tonal). Zero typography, alignment, contrast, brand-conformance or hierarchy measurement exists
   anywhere; four of the five Studio "evaluators" are hard-coded `pass`
   (`creativeStudioCanvasArtifactHost.ts:215-225`); the evidence ladder always executes 0 cases.
4. **The substrate is a photo editor's.** No artboards, no layout/baseline grid, no distribute,
   solid-only vector fills, centre-aligned solid strokes, no gradients on shapes, one font stack in
   Studio, no web/embedded fonts, no SVG export, RGB-only PDF, no CMYK.
5. **It remembers nothing.** No brand kit, no reference board, no taste model, no per-project design
   system persists or reaches a model. Providers are Gemini + OpenAI (Agent Run: Gemini only);
   Anthropic is absent (`grep -ri anthropic src/` → 0).

The product on the other side of those walls is a **Designer Team**: a brief goes in; several
genuinely independent, model-authored directions come out; each is measured (not eyeballed) by
local evaluators; a critique round argues over the numbers; the person picks and refines in words;
the pick lands as editable artboards, a production package, and a re-usable brand memory that makes
the next brief better. Agent Run stays the protected transaction kernel underneath; nothing here
widens its authority.

## Capability ladder (what "several levels" means)

| Level | Name | Observable behaviour | Lanes |
|---|---|---|---|
| L0 (today) | Skeleton generator | 3 fixed layouts, derived type, no brand, no measurement, one size | — |
| L1 | Authored directions | Real model council authors exact specs in a rich grammar; distinctness proven | DT1, DT2 |
| L2 | Measured critique | Every candidate scored by local evaluators; critique rounds reconcile numbers with pixels | DT3 |
| L3 | Personal designer | Brand kit + references + taste memory shape every direction; revise-in-words loop | DT4, DT5 |
| L4 | Production studio | Artboards, delivery matrix, print/handoff package, fonts that travel with the file | DT6, DT7 |
| L5 | Team with a track record | Blinded professional review, offline rubric evals, quality regression gates | DT8 |

## Invariants that MUST survive (verbatim, all lanes)

- **"A value the operator never typed can never execute" in Agent Run.** Not weakened. Design
  values are authored ONLY inside zero-authority candidate specifications (ADR 0035), compiled and
  rendered locally into disposable artifacts, and reach a document only through the existing
  one-use activation → checked executor → **new** document (ADR 0037). The Studio proposes; only
  the person selects; only the checked executor mutates.
- **Pixels leaving the browser need consent, itemised** (ADR 0023 pattern): reference images,
  previews and crops sent to any provider are named in the consent copy per generation or per plan
  grant. Local-only paths (evaluators, palette extraction, segmentation) never need it.
- **Provider output that fails the grammar is refused, not repaired.** No free-text value channel.
  Judging happens on channels the model cannot write to.
- Tighten-only policy (ADR 0014); cost/authority split (ADR 0025); exact-shape readers — every new
  optional field admitted in EVERY reader with a parity test; vendored hosted core regenerated,
  never hand-edited; ADR-first for any authority change.
- **Bundle policy** (`scripts/check-bundle-budget.ts:70-105`): every heavy addition is a new
  on-demand segment with its own justified fence; no hand-tuned greens; WASM path+hash allowlist.
  The non-Agent on-demand class has ~19 kB headroom shared with six other features — DT0 opens the
  segments the lanes need *before* the lanes start.
- No backend beyond the existing hosted proxy (ADR 0029). No canvas2d compositing. Non-destructive.
- One worktree per lane; never `git add -A`; exhaustive `Record` completions belong to the union
  change.

## Phase DT0 — foundation (one agent, branch `dt0-foundation`, blocks all lanes)

Small, fast, and pins every shared surface so the eight lanes cannot collide.

- **ADR 0040 — Design Spec Grammar v2** (`DesignCandidateSpecV2`): the pinned wire contract every
  lane codes against (shape below). Types + parsers + exhaustive-refusal tests only; compiler and
  renderer stay v1 until DT1 lands. `V1` remains parseable for cassettes.
- **ADR 0041 — Council provider authority (propose-only)**: providers may author `V2` specs and
  critiques; may never execute, publish, or transfer; consent copy names every part that rides.
- **ADR 0042 — Brand Kit and Reference Board as first-class local assets** (persisted, integrity-
  tagged, editor-visible, closed grammar; wires the three inert storage/intake modules).
- **Chunk policy**: open segments `design-grammar` (grammar+compiler+render v2), `design-council`
  (provider council), `design-evaluators`, `design-substrate-typography`, `design-delivery`; each
  with a fence and written rationale; forbid all from precache/boot. `creative-studio-lazy` keeps
  the workspace shell only.
- **Evaluator port**: `DesignEvaluatorV1 = (rendered: EvidenceRender, spec: V2, kit: BrandKit|null)
  → DesignFinding[]` (closed metric ids, bp ints, per-element handles) — the contract DT3 fills and
  DT2/DT8 consume. Empty registry ships in DT0.
- **Reference-analysis port**: `ReferenceFactsV1` (local, no pixels: dominant palette ≤8 with
  coverage bp, luminance key, contrast class, warm/cool bp, aspect, saliency-bbox) — DT4 fills it,
  DT2 sends it as text (principle: measure, don't perceive).
- PLAN.md entry "Designer Team 🔵" with lane table; `docs:check` tokens.

Exit: tsc, Vitest, docs:check, chunk policy green; zero behaviour change.

### Pinned grammar shape (V2, all lanes code against this)

```
DesignCandidateSpecV2 {
  canvas: { width, height, artboards?: [{ id, name, width, height, role: 'primary'|'adaptation' }] },
  grid?:  { columns 1..12, gutterPm, marginPm, baselinePx? },          // first-class layout facts
  palette: { tokens: [{ id, hex }] ≤ 8 },  // MUST be a subset of brand kit ∪ reference facts ∪ system neutrals
  typeScale: { steps: [{ id, px, lineHeight, tracking, weight, family }] ≤ 6 },   // family ∈ kit ∪ catalog
  elements: [ ≤ 32, z-ordered
    | { kind:'image', ref: <reference digest | source>, frame, fit:'cover'|'contain', focalPm?, maskShape? }
    | { kind:'shape', geometry: rect|ellipse|line|polygon(3..12) , radiusPm?, fill: solid|linearGradient|radialGradient(tokens), stroke?, opacityBp?, blend? }
    | { kind:'text', role:'headline'|'sub'|'body'|'caption'|'cta', runs:[{ text, step, token, weight?, italic? }] ≤ 8,
        frame, align, valign, wrap:'box'|'autofit'|'clip', maxLines? , textSource:'brief-required-copy-N'|'authored' }
    | { kind:'treatment', look: <shipped look id>, opacityBp? }
  ],
  rationale: { direction: string ≤ 240, hierarchy: [elementId…], risks: [closed ids] }
}
```

`textSource:'authored'` copy is *proposal-only*: rendered with an "authored copy" badge, never
promoted without the person accepting it in the Refine stage. All numbers permille/bp ints,
containment enforced, no clamping repair (V1 rules carry over).

## Phase DT-lanes — eight parallel agents from DT0's tip

### DT1 `dt1-design-grammar` — Grammar v2 compiler + renderer (the ceiling remover)

- Compiler v2: V2 → real editor layers using what already exists — rich text runs (ADR 0039,
  `Layer.ts:14-38`), vector sidecar (`VectorContent.ts`), layer styles (`Layer.ts:342`), layout
  frames as grid facts (`LayoutFrame.ts`), z-order, per-element opacity/blend.
- Renderer: same WebGL compositor path as V1 (`creativeStudioCanvasArtifactHost.ts:59,299-306`),
  plus a **background layer** (V1 has none, forcing full-bleed images), plus focal-point cover crop
  (`coverCrop.ts` gains focal), plus multiple images.
- Type is designed, not derived: `typeScale` steps drive size/leading/tracking; `wrap:'box'` uses
  the real wrapper; overflow becomes a measurable state, not silent auto-fit.
- Distinctness v2: adds type-scale distance, palette distance, element-count distance to the A1–A3
  geometry checks (`distinctness.ts:294-315`), still all-pairs clique, still refuses collapse.
- Gradient/stroke elements render through DT6's substrate when it lands; until then the compiler
  emits solid fallbacks and marks the finding `substrate-pending` (never silently drops).
- Cassette + golden-render tests per element kind; V1 fixtures still compile.

Exit: a V2 spec with 12+ elements, two images, a gradient shape and rich-text headline renders in
the Studio, publishes as a new document, and every element round-trips into editable layers.

### DT2 `dt2-real-council` — model-authored directions + critique rounds

- N (default 3, ≤5) **independent** provider calls, one role each from the existing five
  (`creativeCouncil.ts:22`), each returning one direction + one V2 spec. Inputs are text-first:
  brief, brand kit, `ReferenceFactsV1`, evaluator legend; reference *pixels* ride only after
  itemised consent (ADR 0023 copy names each image by role).
- Critique rounds: implement `CreativeCouncilReadOnlyCritiquePortV1` (`creativeCouncil.ts:49,231-274`)
  as read-only provider turns whose input is **DT3's findings first, then the render** ("reconcile
  numbers with pixels" — principle 10). Output is a closed-vocabulary revision request against the
  V2 grammar; the author role revises; ≤2 rounds; ledger preserved with ties/dissent as designed.
- Local preset council becomes the offline / refusal / keyless fallback tier, not dead code.
- Reuses Agent Run's consent, budget, receipt and cassette machinery; new `design-council` chunk;
  provider abstraction gains a **council transport** for Gemini + OpenAI + (from DT5) Anthropic.
- Refusal, not repair: grammar-invalid output → refused with the closed policy code; the person
  sees "2 of 3 directions valid" honestly.

Exit: three genuinely different directions authored by a model for a real brief, provably distinct,
critiqued once on measured findings, in ≤ 6 provider calls, with a receipt.

### DT3 `dt3-design-evaluators` — measure design, don't perceive it

Pure local functions filling DT0's evaluator port; all outputs bp ints with legends; feed the
evidence pack, the Refine stage UI, the critique round, and `inspect_image`.

- **Contrast/legibility**: WCAG 2.x ratio + APCA Lc per text element against its *actual* rendered
  background sample; small-size legibility by re-rendering at 25 % / 12.5 % and measuring stroke
  survival.
- **Typography**: measured line count, overflow, widows/orphans, rag depth, hierarchy ladder (size
  ratios vs `typeScale`), minimum body size for the deliverable class.
- **Layout**: edge-alignment clusters, spacing rhythm (gap variance), grid conformance to `grid`,
  safe-area (real, not the 5 % inset only), optical balance (visual-weight centroid), reading order
  vs declared hierarchy.
- **Colour/brand**: palette conformance (ΔE2000 of every used colour to the kit; CIEDE2000 already
  ships), colour-blind simulation deltas, dominant-palette harmony class.
- **Image/text conflict**: text-over-subject overlap using the shipped segmentation model
  (`localSegmentation.ts`) and text-over-face/high-frequency regions; focal cut-off on cover crop.
- Evidence ladder gains real executed cases (today `executedCaseCount: 0`); the four hard-coded
  `pass` results in `qaFor` are deleted, not kept as defaults.
- Agent Run: `inspect_image` gains `text-metrics`, `contrast-ratio`, `layout-alignment` (closed
  additions, same bp discipline), so a designer-style Agent Run goal can be *verified*.

Exit: every evaluator has golden-fixture tests; a candidate's evidence pack shows ≥ 10 measured
findings; the ladder reports executed cases > 0.

### DT4 `dt4-brand-memory` — brand kit, reference board, taste (the "personal" in personal designer)

- **Brand Kit** (ADR 0042): colours (named tokens), fonts (families + embedded files, see DT7),
  logo assets, type scale, spacing scale, voice rules, do/don't list. Editor panel + Studio "Brand"
  stage; persisted in the inert `creativeStudioDatabase.ts` with `studioStorageIntegrity.ts`
  (finally tested and wired) — the brief's `brandPolicy` stops being `null`.
- **Reference Board**: persisted, role-tagged (`mood|composition|typography|palette|treatment|
  avoid`), locally analysed into `ReferenceFactsV1` (palette via the shipped `extract-palette`
  path, luminance/contrast/warmth stats, saliency bbox via segmentation) — references influence
  output *without* pixels leaving the browser; sending pixels is a separate consent.
- **Taste memory** (closed, local): pairwise selections and Refine-stage rejections logged as
  `{briefDigest, chosenSpecDigest, rejectedSpecDigest, findingsSnapshot}`; a local ranking prior
  (extends `project/memory/ranking.ts`) re-orders directions and biases the council prompt with
  closed preference facts ("prefers high-contrast type; rejects centred layouts 4/5"). Never a
  value channel; never sent as free text.
- Per-project **design system** file inside `.gimpshop`/project storage so a brand travels with the
  work.

Exit: a saved brand kit changes all three directions measurably (DT3 palette conformance = pass);
the second brief in a session ranks by the first's choices; a project reopened later still knows
its brand.

### DT5 `dt5-providers-and-anthropic` — model layer that a design team needs

- Anthropic Messages support in the provider layer (translation from the Responses-shaped wire in
  `responsesProtocol.ts`, as Gemini is today); model routing per role (fast for production role,
  reasoning for art-director/critique); vendored hosted core regenerated; hosted proxy gains the
  provider (ADR 0029 amendment); cassette recorder covers all three.
- Council-shaped calls: parallel dispatch with per-call budgets, partial-success handling, cost
  telemetry per direction (turn/observation budgets already exist; add token/latency receipts, still
  not "authority").
- Structured-output enforcement of the V2 grammar per provider (JSON schema mode where available;
  refusal path when not).

Exit: DT2 runs on any of the three providers with the same cassette suite; a hosted keyless user gets
the same council through the proxy.

### DT6 `dt6-designer-substrate` — the editor primitives designers assume (four sub-lanes, own worktrees)

- **DT6a Typography**: paragraph model (justify, paragraph spacing, indents), baseline shift,
  small-caps/all-caps/underline, OpenType feature flags, named character/paragraph styles as
  reusable objects, real box wrapping + honest overflow state (CS3a/b), text-on-path deferred.
- **DT6b Vector**: gradient (linear/radial) and pattern fills, stroke caps/joins/dash/alignment,
  corner radius, star/arc, boolean ops (unite/subtract/intersect/exclude) via a lazy path-ops
  segment, SVG import of simple shapes/logos.
- **DT6c Layout**: document layout grid + baseline grid + snap, distribute/spacing tools, and
  **artboards** — model decision spec'd honestly (artboards vs multi-document); if XL, ship the
  grid/distribute and let DT7 fall back to per-size re-render.
- **DT6d Fonts & assets**: web-font loading (user-uploaded files embedded and subsetted into
  `.gimpshop`; optional fetch of user-named hosted families with consent), font pairing catalogue as
  data, named palette/swatch libraries, layer-style presets that reference brand tokens.
- All non-destructive; layer styles gain radial/angle gradient overlay while there.

Exit per sub-lane: model + renderer + PropertiesPanel + project round-trip + migration + tests;
Studio compiler (DT1) consumes each as it lands via the `substrate-pending` finding flipping to
`rendered`.

### DT7 `dt7-delivery-matrix` — from a pick to a client package

- Delivery matrix: one selected direction → poster + N named sizes (social/story/banner/print),
  via artboards (DT6c) or per-size re-render through the V2 compiler with reflow rules
  (`grid`-relative frames make reflow lawful); each is an editable document, not a flattened copy.
- Production manifest: every deliverable with digest, size, format, colour profile, brand-kit
  digest, evidence-pack digest; batch export reuses `planProjectExport` and the export queue.
- Print: PDF gains bleed/trim/media boxes and crop marks (still RGB, honestly labelled); SVG export
  of vector+text documents; handoff package (CSS/HTML tokens already exist per layer → whole
  document + brand tokens JSON).
- Deliver stage becomes a real stage: matrix preview, export choices, package download — through
  the existing publication path only.

Exit: brief in → three directions → one refined → poster + two adaptations + manifest, all editable
(the finishing plan's original acceptance, now reachable).

### DT8 `dt8-quality-lab` — the team's track record

- Offline design-eval corpus: 30+ briefs × kits × references, cassette-recorded council outputs,
  scored by DT3 evaluators + adherence-capped rubrics; a `design:eval` script with a regression
  gate (quality metrics may not drop between commits without a written reason).
- Blinded professional review protocol: de-identified candidate sheets export, scoring form,
  storage of results as taste-memory-compatible logs; the program **keeps refusing to claim
  designer quality until this has run with outside professionals** — DT8 makes it runnable.
- Reviewer accept/reject logs from real Studio sessions feed the eval set (opt-in, local export).
- Extends the existing agent evals (`scripts/agent-run-gemini-eval.ts`) with designer-style Agent
  Run goals verified through DT3's new `inspect_image` metrics.

Exit: `npm run design:eval` prints a scorecard; a first blinded review has a protocol, an export,
and a results schema, even if the humans come later.

## Phase DTZ — orchestrator merge train

DT0 → DT1 → DT3 → DT5 → DT2 → DT4 → DT6a/b/c/d → DT7 → DT8. Full gates on the merged tree
(tsc, Vitest, docs:check, ui:contract:check, automation:artifacts:check, agent:parity:check,
hosted:check, privacy-dist, bundle gate, both Chromium suites + Agent Run e2e); PLAN.md/CHANGELOG
closeout; push to main. Fleet rules as IMP43–47: one worktree per lane, no stash, restructure-vs-
edit merge rule, never trust a flake claim without baseline repro.

## Dependency map

| Lane | Needs | Feeds |
|---|---|---|
| DT0 | — | all |
| DT1 grammar | DT0 | DT2, DT3 (renders), DT7 |
| DT2 council | DT0 (types), DT5 (transport), DT3 (findings, soft) | DT4, DT8 |
| DT3 evaluators | DT0 port; V1 renders suffice to start | DT2, DT8, Agent Run |
| DT4 memory | DT0 ADR 0042 | DT2 (prompt facts), DT8 |
| DT5 providers | DT0 | DT2 |
| DT6a–d substrate | DT0 chunks | DT1 (element kinds), DT7 |
| DT7 delivery | DT1; DT6c optional | DT8 |
| DT8 lab | DT3, DT2 cassettes | program claim of quality |

Everything except DT2's transport dependence on DT5 and DT7's on DT1 can start the moment DT0 lands;
DT2 begins against cassettes and swaps in live transports when DT5 merges.

## Rough weight

| Lane | Weight |
|---|---|
| DT0 | S–M |
| DT1 | L |
| DT2 | L |
| DT3 | M–L |
| DT4 | M |
| DT5 | M |
| DT6a / 6b / 6c / 6d | L / M / XL(or M w/o artboards) / M |
| DT7 | M–L |
| DT8 | M |

## What this program deliberately does not claim or do

No image generation, no cloud collaboration, no CMYK/prepress conversion (labelled RGB only), no
automatic winner selection (the person always picks), no widening of Agent Run's authority, no
free-text value channel from any provider, no claim of senior-designer quality before DT8's blinded
review has actually run.

## Grammar gaps found by authoring real briefs (2026-08-18, after DT0)

`designSpecV2.expressiveness.test.ts` hand-authors a gig poster, a three-artboard social ad set and
a two-column editorial spread in the V2 grammar. All three parse — the grammar said everything those
briefs needed except four things, recorded here rather than patched mid-flight while lanes build:

1. **No linked/threaded text frames.** The editorial spread's two columns are two elements pulling
   two copy slots, not one story flowing across frames. Real editorial needs the flow. → DT6a.
2. **No per-element rotation.** A tilted badge, sticker or angled kicker is inexpressible. → a small
   additive `rotationDeg` on elements, best folded into DT1's first grammar amendment.
3. **No shape-masked image** — only a corner radius. Circular crops and silhouette masks are common
   and currently impossible. → DT1 or DT6b.
4. **`line` is a thin rectangle** rather than two points plus a width, so a diagonal rule needs
   rotation (see 2). → same amendment.

None of these blocks DT1–DT8; all four are additive optional fields or substrate work.

## Recorded follow-ups (not this program)

Text-on-path; components/constraints; SoM-marked previews for the council; per-op self-knowledge
notes; segmentation-backed saliency for reference facts and for the text-over-subject evaluator; the
hosted proxy gaining the Anthropic provider (ADR 0029 amendment); a "designer Agent Run" profile
that lets an approved plan carry V2 elements as ADR 0034-style preset steps (needs its own ADR after
DT1/DT3 prove the grammar and metrics).
