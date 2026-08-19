# DT8 — The quality lab: earning the right to claim designer quality

Branch `dt8-quality-lab`. Depends on DT3 (evaluators) and DT2 (council cassettes).

## Why this lane exists

The Creative Studio north star ends with an honest sentence that must stay true until it is earned:

> It does not claim senior-designer quality. The evidence ladder proves contracts, bounds, and
> refusals; it cannot prove taste, brand fidelity, or client readiness.

DT3 makes quality *measurable*. DT8 makes it *tracked* — and builds the one thing that could ever
retire that sentence, which is not another metric but a blinded review by people who do this for a
living. DT8's job is to make that review runnable, not to declare its result.

## What DT8 builds

### 1. An offline design-eval corpus

30+ cases, each a `{ brief, brand kit, reference facts, expected-difficulty }` tuple spanning the
deliverable classes and the awkward cases on purpose: very long copy, a one-colour brand, a
reference set that contradicts itself, a brief with no image, a brief whose required copy cannot fit.
Council responses are **cassette-recorded**, so the corpus runs offline and deterministically.

### 2. A scorecard and a regression gate

`npm run design:eval` runs the corpus, renders each candidate through the DT1 compiler, scores it
with the DT3 evaluators, and prints a scorecard: per-evaluator pass rates, distinctness rates,
refusal rates, and the count of candidates that failed their own deliverable class.

The gate: **quality metrics may not drop between commits without a written reason** in the run's
recorded justification, exactly as the bundle budget works. A lane that makes candidates prettier
but drops contrast conformance from 94% to 70% should fail, and today nothing would notice.

Adherence must be capped, not maximised. A candidate that satisfies every metric by rendering black
text on white with nothing else is not good design; the scorecard reports adherence **and**
distinctness, and a run where distinctness collapses is a failed run even at 100% adherence. This is
the reward-hacking direction the metrics themselves cannot see.

### 3. Blinded professional review — the protocol and the export

- A de-identified candidate-sheet export: rendered candidates with no brand marks, no provenance, no
  indication of which came from a model and which from the preset fallback, in a randomised order.
- A scoring form with the dimensions professionals actually use — concept, hierarchy, typography,
  colour, craft, brief fit — on a stated scale with anchors.
- A results schema that is taste-memory compatible, so review outcomes can feed DT4's ranking the
  same way a person's own selections do.
- Documented protocol: number of reviewers, independence, how ties are handled, and how a result is
  reported. **DT8 ships the apparatus. The program keeps refusing to claim designer quality until
  the review has actually run with outside professionals, and the PLAN entry must keep saying so.**

### 4. Real-session logs feed the corpus

Reviewer accept/reject events from actual Studio sessions become corpus cases, opt-in and locally
exported. This is the loop that makes the eval set track the work rather than drift from it.

### 5. Designer-goal Agent Run evals

Extend `scripts/agent-run-gemini-eval.ts` with designer-shaped goals verified through DT3's new
`inspect_image` metrics, so the Agent Run side gets the same treatment as the Studio side.

## Rules

Deterministic: no `Math.random` without a seed, no wall-clock in a scored path, no network. Cassettes
are the only provider surface. The gate compares against a committed baseline file; updating the
baseline requires the written reason in the same commit.

## Non-goals

Automatic winner selection. Training or fine-tuning anything. Publishing scores as a marketing
claim. Treating the evaluator suite as a proxy for taste — the scorecard's own header must say what
it can and cannot prove.

## Acceptance

`npm run design:eval` prints a scorecard and exits non-zero on an unexplained regression; a blinded
review has a protocol, a de-identified export, and a results schema, even if the humans come later.

---

## Implementation record (DT8 build, 2026-08-18)

Written before the code, per the CLAUDE.md plan-first agreement. Everything below is a decision the
build is bound by; where a decision weakens a claim, the weakening is stated rather than hidden.

### The blocking problem: DT1 cannot render offline

`prepareDesignCandidateV2` reaches `renderTextToPixels` (needs `document.createElement('canvas')`)
and `renderVectorToPixels` (returns an all-zero buffer with no DOM — silently). DT3's evaluators
need a `DesignRenderSampleV1`, i.e. real composited pixels. So an offline corpus cannot use DT1's
preparer, and a lab that pretended otherwise would be scoring a black rectangle.

**Decision.** The lab drives DT1's *compiler* — `compileDesignCandidateV2`, which is pure and is
where every colour, font, size, frame and refusal actually lives — and rasterizes the resulting
`DesignMaterializationPlanV2` with its own deterministic software rasterizer, `labRaster.ts`.

Consequences, stated plainly because they bound every number the scorecard prints:

- **Refusals are DT1's, not the lab's.** Every compile refusal in the scorecard came out of the
  shipped compiler. The lab's own render refusals are counted separately and never merged.
- **Wrapping, line counting, auto-fit and the `maxLines` clamp are the shipped wrapper's.**
  `resolveTextEditingLayout` takes an injected `measureText`, so the lab supplies a deterministic
  advance model (`labTextMetrics.ts`) and the real wrapper does the layout. Only glyph *advances* are
  modelled.
- **Glyph shapes are a coverage model, not outlines.** Ink is painted as per-character stems over the
  x-height band at a weight-derived stem ratio. Contrast is therefore measured between real
  composited ink and real composited ground, at modelled glyph coverage.
- **The treatment layer is not rasterized.** A document-wide adjustment needs the GPU op graph. The
  lab counts every candidate carrying one and prints that count beside the contrast numbers, so a
  reader can see how many results a treatment could move.
- **Paper is opaque white.** A `background: {kind:'none'}` spec has no ground; the sample must be an
  opaque composite. `LAB_PAPER_COLOR_V1` is the stated lab convention, not a value any spec authored.

### The anti-fiction guards

The wave-one adversarial pass found three "numbers that reported success about something visibly
broken". Each guard below exists so a *broken lab* fails loudly instead of scoring:

1. **Text that paints no ink is a refusal, not a pass.** If a text element's line boxes produce zero
   ink pixels, the render refuses with `text-ink-not-painted`. Without this, a broken glyph painter
   would leave Otsu splitting two shades of a gradient and reporting a contrast ratio for text that
   is not there.
2. **`measured` and `silent` are never collapsed.** A per-evaluator pass rate is computed over the
   candidates that evaluator actually measured, and the silent count is printed next to it. "Ten
   evaluators, all green" over a corpus nobody measured is the failure mode.
3. **Adherence is capped, not maximised.** A degenerate-candidate detector counts candidates that are
   structurally empty — no image, at most one non-text element, one effective hue, no gradient, no
   stroke. A run fails when distinctness collapses or the degenerate share rises, *regardless of
   adherence*.
4. **The baseline is bound to the corpus.** The baseline records a corpus digest; a corpus that
   changed makes the comparison invalid and the gate says so instead of comparing anyway. Deleting
   the awkward cases must not read as an improvement.
5. **`--update` cannot quietly re-baseline a drop.** Recording a regressed metric requires an
   `acceptedRegressions` entry naming the metric, its exact new value, and a written reason, in the
   same file and therefore the same commit.

### What ships and what does not

Shipped: the corpus, `npm run design:eval`, the scorecard, the regression gate, the reward-hacking
cap, the blinded-review apparatus (de-identified export, anchored form, taste-compatible results
schema, written protocol), and the DT2 cassette seam.

**Not shipped, and why:** spec item 5 (designer-goal Agent Run evals in
`scripts/agent-run-gemini-eval.ts`) is outside the build list this lane was given and touches a live
provider script; spec item 4 (real Studio sessions feeding the corpus) needs a UI opt-in surface and
`src/ui/**` is off limits to this lane — the results schema is taste-memory compatible so the loop
can be closed later without changing the lab.

**Still refused:** the program does not claim designer quality. DT8 ships the apparatus for the
blinded review; no review has run.
