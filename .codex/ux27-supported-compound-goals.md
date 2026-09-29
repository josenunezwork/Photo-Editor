# UX27 — Preserve Supported Compound Goals

Date: 2026-09-29
Status: engine implemented and reviewed; mounted/browser acceptance and landing pending
Checkout: attached agent-engine-ux; baseline is qualified UX26 commit
`4b6ba1e0643168f80e69bc15853f9beb1a616871`.
Read AGENTS.md, PLAN.md and the UX22 compound-safety record first.

## Evidence

Independent architecture and safety reviews traced a dominant whole-goal match
on UX26. The corrected, independently buildable reproduction is:

> Add a brightness contrast adjustment to the whole image with brightness 0.2 contrast 0.1,
> then add a sharpen adjustment to the whole image with std dev 0.9.

The public matcher gives brightness/contrast two term hits and sharpen one.
The unique top match bypasses synthesis in planLocalTurn. The direct builder
reads brightness and contrast, and the direct journal completion check finishes
after that add_adjustment plus visual evidence, omitting sharpen. An independent
baseline diagnostic proves both clauses build separately with exact arguments,
then proves the whole goal completes after only the first edit.

> **DEVIATION (implementation, 2026-09-29):** The original example omitted the
> contrast value even though its operation name contained “contrast”. The
> existing buildAdjustment correctly refused that first clause as incomplete;
> the initial red proved only a missing plan offer, not successful completion
> with a lost second edit. The corrected fixture supplies contrast 0.1. No
> proposal builder, argument extraction or execution policy was changed to
> accommodate the original fixture. Both diagnostics remain in the evidence.

## Intended behavior and limits

Keep the public matcher and its single-intent ranking unchanged. Add a small
planner-specific matched-compound classifier shared with goal preflight. A goal
with distinct supported clauses uses the existing reviewed synthesized plan;
substantive unsupported clauses remain visible through existing partitioning,
or the goal refuses if the existing plan grammar cannot express the partition.
Never silently return to the dominant single edit when a substantive clause is
uncovered. Do not invent actions, arguments, operations, inspection evidence or
extra baseline reads to satisfy plan structure.

Preserve fixed composite precedence, negative composite refusals, visibility
alias behavior, clause limits, budgets and all plan admission/cursor/drift gates.
The ordinary same-intent-only route stays direct when there is no unserved text
and either no parameter residue or exactly one supported anchor. A residue is
an entire clause proven to contain only an in-range numeric binding for a
registered parameter. One anchor and its parameter continuations still form
one node. Multiple anchors plus a residue refuse so a later explicit value
cannot disappear. Repeated independent commands for the same intent without a
parameter residue remain outside this repair and retain legacy behavior.
Preserve the raw clause cap before any filtering. A standalone normalized
'please' fragment may be ignored; no broader filler removal is permitted. Delimiter-free competing vocabulary keeps its existing
meaning.

The classifier must distinguish not-compound, a valid synthesis/partition and
a terminal refusal. Recognized compounds with negative/conditional/question/meta
shape or unplannable structure refuse before the direct matched path; they must
not fall through into a dominant single-edit proposal. Preflight consumes the
same result. A promoted compound with a repeated intent ID also refuses unless
an explicit delimiter-preserving coalescing proof exists; this slice defaults
to refusal. That prevents parameter fragments from becoming duplicate nodes in
brightness 0.2 and contrast 0.1, then sharpen.

The new promotion applies only to positive mutation-shaped goals. The execution
policy's independent goal check remains unchanged. Its large module must not
become a runtime dependency of the lexicon/preflight. Follow the existing brief
compiler precedent: mirror only the exact interrogative, meta-instruction and
negative/conditional regex grammar privately, with source pins proving parity.
Reuse the existing normalization; verify that parity rather than assuming it.
The pin and semantic corpus cover normalization, the question-mark veto, both
interrogative patterns, every meta pattern and the negative/conditional pattern.
Do not widen the lexicon's general negation table or change policy dispositions.

Preflight should describe a valid compound using the existing plan-match
presentation, not promise one edit. If the existing plan minimum cannot be met
(e.g. a property-only edit plus unknown remainder), preserve refusal. Actual
plan row count governs admission: one supported measurable edit plus a real
baseline read is already two rows; no new minimum or budget is introduced.

## Ownership

One writer at a time in the attached checkout. Root owns this spec, index, PLAN,
freeze and landing. Engine builder owns agentLocalPlannerLexicon.ts,
agentLocalPlanner.ts, agentGoalPreflight.ts, focused tests and a bounded grammar
pin test. It may add an existing mounted local-planner regression after pure
proof, without Workspace production changes. A serial browser slice uses the
existing local-planner browser harness after source review. Reviewers remain
read-only; verifier owns qualification logs and normal artifacts.

Independent source review concludes that no new authority ADR is needed when
these existing reviewed-plan and terminal-refusal constraints hold.

No provider, policy, protocol, grant, execution, persistence, resource-accounting,
History, dependency or bundle-limit changes. No publication beyond local main.

## Acceptance

- Baseline red for the exact goal: expected both authored edits but only the
  dominant route exists. Preserve fixture errors separately.
- Matcher ranking remains unchanged; first plan contains baseline inspection,
  brightness/contrast, sharpen in order. No execution before approval.
- Full pure lifecycle: approval, baseline evidence, exact brightness 0.2 and contrast 0.1,
  visual proof, exact sharpen stdDev 0.9, visual proof, then completion. A first
  successful add_adjustment alone must not complete the two-edit goal.
- A different-tool compound (brightness then posterize) also retains both edits.
- A mixed compound with repeated intent fragments (brightness 0.2 and contrast
  0.1, then sharpen) refuses before any proposal; never duplicate nodes or
  silently drop a clause.
- Canonical brightness and contrast parameters stay one combined edit;
  delimiter-free phrases and standalone polite suffixes keep their behavior.
- Negation, conditionals, avoid, questions, modal and meta prose gain no promoted
  plan or mutation; a forged mismatched approved step remains refused by policy.
- Positive unknown remainder is retained exactly or causes a clear refusal.
  No property-only fake inspection step; clause/budget caps remain unchanged.
- UX22 visibility aliases and conflicting visibility requests retain behavior.
- Mounted caller offers both plan rows, requires existing approval and two
  witnessed commits before completion; no network/provider requests.
- Browser acceptance: local-only path, exact native effects and History, second
  edit retained, Stop remains available and Undo still reverses the edits.
- Existing grammar pins, policy/preflight/planner suites and verify:quick before
  coherent commits. Source and visual review before the combined frozen gate.
- Pin Node24.20.0/npm11.16.0. One shared npm install + npm run gate, privacy
  inspection and owned dev smoke before local-main integration. Preserve first
  failures and reproduce against baseline before attribution or retries.

## Implementation and evidence (2026-09-29)

Engine commit `2d687d62` adds the closed classifier shared by runtime and
preflight. It routes distinct supported clauses through the existing reviewed
plan and exact partition paths. Terminal refusal precedes direct fallback.
The public matcher, builders, numeric extraction, policy and plan execution
remain unchanged. Grammar pins cover the exact policy normalization and guards;
fullwidth question punctuation is vetoed after normalization.

> **DEVIATION (implementation, 2026-09-29):** An initial broad same-intent
> exception could discard an explicit second value when several anchors also
> contained a parameter continuation. The final exception requires no residue
> or exactly one supported anchor. Parameter residues use existing slider/angle
> definitions and anchored numeric syntax; no span parser, text reconstruction,
> clause coalescing or widened builder was introduced. Residue plus unserved
> text refuses in either order. Zero independently supported anchors refuse.

Baseline evidence at `baseline/` uses clean UX26 `4b6ba1e0` in the separate
agent-intake-clarity checkout. The corrected offer and two lifecycle regressions
fail there (3 failures, 95 unselected); a separate dominant-route diagnostic
passes and proves exact first-edit execution followed by premature completion.
The temporary test overlay was restored byte-for-byte; that checkout is clean.
`engine/baseline-red.log` preserves the original incomplete-fixture diagnostic.

Final focused evidence: four files, 247 tests pass in
`engine/focused-frozen-source.log` and `engine/focused-root-decision.log`.
Pinned Node 24.20.0/npm 11.16.0 `verify:quick` passes 102 files / 1,638 tests in
`engine/verify-quick-green.log`. Earlier fixture, grammar and lint failures remain
separate. Independent source review cleared production/test diff SHA-256
`41aa74961d245cd6e1890a7511262dea7272a869e51fc75977bf94f1a16c0461`.

Mounted and native browser acceptance, bundle measurement, final visual review
and the shared frozen landing gate remain pending. UX26's Agent chunk has only
0.93 kB headroom; no limit increase is authorized. Main remains qualified UX26.

## Bundle repair scope (2026-09-29)

The first targeted production build at `f33d51c6` passed, but the unchanged
bundle check failed at 642.20 kB against the 642.00 kB Agent limit. A clean
UX26 build in the separate checkout measured 641.08 kB and passed under the
same Node 24.20.0/npm 11.16.0 runtime. `9961f7d6` consolidated the new numeric
parameter scanners and classifier bookkeeping with independent equivalence
review, 247 focused tests and 1,637 quick tests passing. Its targeted build
passed but the bundle still failed at 642.19 kB. Logs remain under `bundle/`,
`bundle-baseline/` and `bundle-repair1/`; no failed measurement is qualification.

> **DEVIATION (implementation, 2026-09-29):** Keeping execution policy source
> byte-identical duplicated three exact positive-goal guard functions. The
> next bounded repair may extract those functions, unchanged, to an import-free
> core leaf used by policy and lexicon. Policy normalization, call sites and
> dispositions stay unchanged. Root owns one exact pin into the existing
> agent-run chunk. There is no new chunk or request, no heavy policy import
> into preflight, and no Brief runtime change. Source pins must retain exact
> grammar proof and shared-consumer wiring; the Brief negative-regex pin reads
> the leaf instead. This supersedes only the earlier byte-identical-policy
> constraint, not any behavior or authority constraint. A further same-runtime
> measurement must prove the saving; no budget increase is permitted.

Engine builder owns the import-free leaf, the two consumer imports/deletions
and their grammar tests. Root owns the exact Vite pin, any binding pin fixture,
this specification and PLAN. These edits occur serially. Review the extracted
bodies against `9961f7d6`, including subset guard call sites, before committing.

Scratch evidence: `/private/tmp/ux27-qualification/`.
