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
