# DT3 — Design evaluators (measure design, don't perceive it)

Lane spec for `.codex/north-star-designer-team.md`, phase DT-lanes. Branch `dt3-design-evaluators`,
cut from the DT0 foundation tip. Depends on DT0's evaluator port, V2 grammar and reference-facts
port; depends on nothing else. Feeds DT2 (critique input), DT8 (offline rubric) and the Studio
evidence pack once DT1's V2 renderer lands.

## Goal

Make **"measured"** true. Today the Studio's five QA classes are four hard-coded `pass` results and
one 5% inset check (`creativeStudioCanvasArtifactHost.ts:215-225`), and the evidence ladder reports
`executedCaseCount: 0`. DT0 pinned a port and shipped an empty registry. This lane fills the
registry with real, pure, local functions so a candidate can be graded on numbers.

The load-bearing property is the one DT0 wrote down and this lane must not weaken: **findings are
harness-computed and not model-writable**. Nothing here parses provider input, reads the DOM, opens
a socket, touches a document, or calls a compositor. An evaluator sees exactly
`(DesignCandidateSpecV2, DesignRenderSampleV1, BrandKitFactsV1 | null)` and returns
`DesignFindingV1[]`.

## Deliverables

### 1. Colour metric primitives — `evaluators/designColorMetrics.ts`

- WCAG 2.x relative luminance and contrast ratio (`(L1+0.05)/(L2+0.05)`), reusing
  `srgbToLinearChannel` from `src/lib/color.ts` so the sRGB transfer function has one definition.
- **APCA Lc** (0.98G-4g constants), both polarities, black soft-clamp, `loClip` and `deltaYmin`
  gates. New code: nothing in the repo implements APCA.
- Dichromat simulation (protan / deutan / tritan) via the Viénot–Brettel–Mollon linear-RGB
  projection, so `colour-vision` can measure separation loss.
- Hex parsing that **refuses** a malformed value rather than substituting one.
- CIEDE2000 is **not** reimplemented: `deltaE2000Srgb8` / `srgb8ToLab` from
  `src/lib/automation/agent/agentColorDifference.ts` (shipped by the Sighted Agent program) are
  imported.

### 2. Render sampling primitives — `evaluators/designRenderSampling.ts`

- `DesignRenderSampleV1` validation (refuse a byte length that disagrees with `width * height`).
- Permille frame → integer pixel rect against the supplied sample.
- Bounded region extraction with an integer stride (`≤ 65_536` samples per region, matching
  `AGENT_IMAGE_INSPECTION_MAX_SAMPLES`); **point decimation, not box averaging**, because a box
  average would itself destroy the thin strokes `small-size-legibility` exists to detect.
- Otsu (1979) two-cluster split of a region's luminance histogram into `ink` / `ground`, each
  summarized by its mean sRGB colour and pixel count.
- Integer box downsample (4× and 8×) for the legibility ladder.
- Gradient-magnitude edge density and luminance variance for the image-conflict proxy.
- A 100×100 permille coverage grid so overlapping frames are not double-counted as area.

### 3. Pixel evaluators — `evaluators/designPixelEvaluators.ts`

| id | metrics | what it measures |
|---|---|---|
| `contrast` | `wcag-contrast-ratio`, `apca-lightness-contrast`, `min-text-contrast` | per text element, from the **rendered pixels under the frame** — not the declared token |
| `colour-vision` | `colour-vision-delta` | ΔE00 between ink and ground under the worst of three simulated deficiencies |
| `small-size-legibility` | `small-size-stroke-survival` | contrast retained after 4× and 8× box downsampling |
| `image-subject-conflict` | `text-over-subject-area` | text/image frame overlap weighted by a busyness proxy |

### 4. Layout evaluators — `evaluators/designLayoutEvaluators.ts`

| id | metrics | what it measures |
|---|---|---|
| `layout-alignment` | `edge-alignment-clusters`, `unaligned-element-count` | edge/centre clustering per axis |
| `spacing-rhythm` | `gap-variance` | mean absolute deviation of vertical gaps |
| `grid-conformance` | `grid-column-conformance`, `baseline-conformance` | only when `spec.grid` is present |
| `safe-area` | `safe-area-inset` | real per-element inset; replaces the hard-coded 5% check |
| `brand-palette` | `palette-delta-e`, `off-palette-area` | CIEDE2000 to the kit; off-palette canvas area |
| `hierarchy` | `hierarchy-size-ratio`, `reading-order-inversions` | type-size steps and reading order along `rationale.hierarchy` |

### 5. Registry and report surface — `evaluators/designEvaluation.ts`

- `DESIGN_EVALUATORS_V1` — the ten registrations, **moved here from `evaluatorPort.ts`**. The port
  keeps the contract; the implementation module owns the registry. Importing the registry back into
  the port would be a value cycle at module-evaluation time, which is exactly the class of bug that
  produces an `undefined` frozen array in production and a green test suite.
- `evaluateDesignCandidateV1(input)` — validated entry point, canonical ordering.
- `summariseDesignFindingsV1` — counts by severity, plus **`measured` and `silent` as separate
  lists**: "found nothing wrong" and "had nothing to look at" are different facts, and collapsing
  them is how a QA panel ends up showing green ticks for a candidate nobody measured.
- `describeDesignFindingsV1` — the deterministic, unit-carrying text form a DT2 critique round reads
  *before* it is shown the render (north star principle 10).
- `DESIGN_METRIC_CAVEATS_V1` — the method caveat that rides **with the value** into a prompt for the
  four metrics whose number would otherwise be read as stronger evidence than it is (the
  segmentation proxy, the APCA draft, the dichromacy simulation, the downsample ladder). A caveat
  that lives only in a source comment protects the next maintainer and nobody else.

### 7. Golden fixtures — `evaluators/__fixtures__/designEvaluatorFixtures.ts`

`buildDesignSpecV2` runs every fixture through the real V2 parser and throws when it is refused, so
a fixture can never drift into a shape the grammar would reject; `createRenderFixtureV1` paints
through the same permille→pixel mapping the sampler reads back with.

### 6a. Exact pending table — `evaluators/evaluatorPort.ts` (edit)

`DESIGN_EVALUATOR_PENDING_REASONS_V1` narrows from `Record<DesignEvaluatorIdV1, string>` to an exact
record over `DesignPendingEvaluatorIdV1 = 'typography' | 'copy-fit'`, so registering an evaluator
without removing its pending reason fails to compile. A parity test asserts
`registry.pending` equals the table's keys exactly, in both directions.

## Structural rules

- **Every finding is built by `createDesignFindingV1`.** No object literal escapes as a finding, so
  bounds are checked where the number is produced.
- **Integers only, with the unit the port declares.** No float leaks: every emitted value is
  `Math.round`ed into its declared bp / permille / count scale at the point of construction.
- **An evaluator emits a finding only when it actually measured something.** A zero-size region, a
  missing grid, an unresolvable colour source or a single-gap layout produces *no* finding, never a
  `pass` with a zero. A fabricated `pass` is exactly the defect this lane exists to delete.
  The rule cuts the other way too, and that edge is easy to get wrong: type that *completely*
  dissolves at thumbnail size no longer splits into ink and ground, and the first draft of
  `small-size-legibility` treated that as "unmeasurable" and stayed silent — silently exonerating
  the single worst case the evaluator exists to catch. A collapse is a measured **zero**.
- **Refusal, never repair.** A render sample whose byte length disagrees with its dimensions, or a
  brand kit carrying a malformed colour, throws `TypeError`. Nothing is clamped or defaulted.
- **Purity.** No DOM, no network, no compositor, no document, no `Date`, no `Math.random`, no
  mutation of the input (`render.rgba` is read, never written).
- **Every threshold is cited in a comment** at its definition, and a threshold with no external
  standard behind it says so in the words "project convention".

## Thresholds and their sources

| Rule | Value | Source |
|---|---|---|
| Body text contrast | 4.5:1 | WCAG 2.2 SC 1.4.3 (Minimum) |
| Large text contrast | 3:1 | WCAG 2.2 SC 1.4.3; large = ≥24px, or ≥18.66px at weight ≥700 |
| Anything-visible floor | 3:1 | WCAG 2.2 SC 1.4.11 (Non-text Contrast) — below it, even a UI shape fails |
| APCA large / body | Lc 45 / Lc 60 | APCA readability criteria (WCAG 3 draft) — **advisory only**, never a blocker, because the criterion is a draft |
| Brand colour match | ΔE00 ≤ 2 pass, ≤ 5 advisory | ΔE00 ≈ 1 is the just-noticeable difference; ≤ 2 is the accepted brand-reproduction tolerance (ISO 12647 practice) |
| Colour-vision separation | ΔE00 ≥ 10 pass, ≥ 5 advisory | ΔE00 5 is "clearly perceptible"; WCAG 2.2 SC 1.4.1 says never rely on colour alone |
| Hierarchy step | ≥ 1.2× pass, ≥ 1.05× advisory | minor-third modular scale; below ~1.125 reads as the same size (design convention) |
| Alignment tolerance | 40 permille (4 coordinate quanta) | project convention, derived from `DESIGN_LAYOUT_QUANTUM_V2` |
| Safe area | `grid.marginPm`, else 500 permille | the design's own declared margin; 500 is the inherited Studio/print 5% convention, now measured |
| Stroke survival | ≥ 70% pass, ≥ 40% advisory | project convention; no standard exists for thumbnail legibility |

## Non-goals (explicit, with reasons)

- **`typography` and `copy-fit` stay pending.** Both need measured line boxes and an overflow state
  from the DT1 renderer, which is being built in a sibling worktree. Faking them from `maxLines` and
  a character count would reintroduce exactly the hard-coded confidence this lane is deleting. The
  pending reasons are rewritten to name the DT1 record.
- **No segmentation.** `image-subject-conflict` uses a luminance-variance + edge-density proxy and
  says so *in the finding's own documentation*. `src/lib/automation/spatial/localSegmentation.ts` is
  human-review-gated and heavy; pulling it into an evaluator would put a review gate inside a pure
  function and a model into the `design-evaluators` chunk. Follow-up, recorded below.
- **`focal-crop-loss` is not emitted.** Cover-crop loss needs the *source image's* dimensions;
  `DesignImageRefV2` carries a digest, not a size, and `DesignRenderSampleV1` carries the composite.
  It is not computable from this port's inputs. Follow-up, recorded below.
- **`optical-balance-offset` is not emitted.** Declared by DT0, not requested by this lane.
- **No renderer, no compiler, no UI, no council call, no storage.** DT3 adds pure functions and
  their tests; it wires no caller.
- **`qaFor` is not rewired.** The Studio's shipped path compiles a **V1** spec and has no V2 spec to
  hand an evaluator; the render sample exists but the element frames do not. The honest wiring point
  is DT1's V2 render path, which owns that file. See follow-ups.

## Acceptance criteria

1. `createDesignEvaluatorRegistryV1(DESIGN_EVALUATORS_V1).registered` has ten ids; `.pending` is
   exactly `['typography', 'copy-fit']` and equals the keys of the pending-reason table.
2. Golden fixtures with **hand-computed** expected values pass:
   - `#767676` on `#ffffff` reads **454** contrast-ratio-bp (1.05 / (0.181164 + 0.05) = 4.542237)
     and **7157** apca-lc-bp (((1^0.56 − 0.157334^0.57) × 1.14 − 0.027) × 100 = 71.5728);
   - `#ffffff` on `#bbbbbb` reads **192** contrast-ratio-bp and is a blocker (below SC 1.4.11's 3:1);
   - white against a black kit reads **10000** delta-e-bp — CIEDE2000 collapses to ΔL*/S_L = 100/1
     for a neutral pair, the one ΔE00 value that can be verified by hand;
   - a two-element layout half on a 2-column grid reads exactly 5000 bp column conformance;
   - a display step over a body step reads exactly 60000 bp (6.0000×) hierarchy ratio;
   - gaps of 1000 and 2000 permille read exactly 500 permille of gap variance.
3. Refusals assert as hard as successes: a mismatched render sample and a malformed kit colour both
   throw `TypeError`, table-driven.
4. Purity is proved: the same input evaluated twice yields deeply equal findings, and
   `render.rgba` is byte-identical afterwards.
5. Every emitted `observedBp` is a safe integer; a property test over all evaluators asserts it.
6. `npm run typecheck`, `npm run test`, `npm run docs:check`, `npm run build` and
   `npx vite-node scripts/check-bundle-budget.ts` are green. The bundle is unchanged: no application
   module imports these files yet, so nothing new is reachable.

## Recorded follow-ups

- **Segmentation-backed `image-subject-conflict`.** Replace the busyness proxy with
  `localSegmentation.ts` once a lane owns the review gate and the chunk cost. Needs a decision on
  whether an evaluator may be async.
- **`focal-crop-loss`.** Needs source dimensions on the evaluator input — a port change (an
  additional `images: readonly {digest, width, height}[]` field) that DT1 should make when it knows
  what its renderer actually resolves.
- **Per-deficiency colour-vision findings.** `DesignFindingV1` addresses elements, not deficiency
  types, so `colour-vision` reports the worst of three. A per-type breakdown needs a finding-shape
  change and should ride with DT2's critique-rendering work.
- **`inspect_image` design metrics.** `text-metrics` / `contrast-ratio` / `layout-alignment` on
  Agent Run were scoped and **not shipped**: every one of them is per-element and needs a
  `DesignCandidateSpecV2` element frame set, which an Agent Run document does not carry. A lawful
  version needs either DT1's V2 render path or a new text-frame observation channel, and a new
  observation channel is an ADR-shaped authority question, not a lane detail.
- **`qaFor` and the evidence ladder.** Deleting the four hard-coded `pass` results and giving the
  ladder real executed cases becomes a one-line call to `evaluateDesignCandidateV1` the moment DT1's
  V2 renderer produces a `(spec, render)` pair. DT1 owns that file this round.
