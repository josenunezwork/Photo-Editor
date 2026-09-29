# UX27 — Preserve Supported Compound Goals

Date: 2026-09-29
Status: qualified on frozen 8a59d522; documentation-only local landing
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

`08025ba2` implements that extraction with body-equivalence review, 2,152 quick
tests and documentation checks passing. The targeted same-runtime build and
bundle check pass: entry 214.65, boot 551.50, install-precached 1123.63,
Agent 641.75 and non-Agent 349.74 kB gzip. The grammar source appears only in
the existing agent-run chunk; no optional chunk, root or request was added.
Logs are in `bundle-repair2/`. The shared landing gate still remains pending.

## Mounted acceptance correction (2026-09-29)

> **DEVIATION (acceptance, 2026-09-29):** The first mounted test and screenshot
> checklist assumed that ordinary plan rows display the authored numeric
> arguments. The observed three-row card correctly lists inspection,
> Brightness Contrast and Sharpen but shows no such values. ADR 0013 deliberately
> excludes parameter values from the inert plan grammar; LocalPlanStepSpecV1
> separates that row from the live act builder. Only preset references display
> their closed concrete values. Preserve the failed assumption in
> `acceptance/mounted-first-v1.log`; do not invent a preset or widen the plan
> wire to satisfy it. Initial-card acceptance checks the exact ordered operations,
> target/scope and review allowance. Exact authored parameters must be proven
> in dispatched proposals and native effects under the existing review policy.
> These are separate assertions, not a claim that the plan card displays values.

A richer authored-value summary is outside this repair and remains a possible
presentation follow-up. It would need an explicit display-only data source and
must not imply that the inert plan binds or executes parameter values.

> **DEVIATION (acceptance, 2026-09-29):** A second proposed test selected
> per-step “Review this step exactly” controls. Mounted v2/v3 falsified that
> recommendation: PlanStepBoard and its posture algebra exist, but the live
> AgentRunDecisionRegion does not pass PlanReviewCard's optional edit props.
> Those controls are not a current workspace capability. Acceptance follows
> the actual default milestone path: initial ordered scope/allowance approval,
> exact dispatched arguments and two witnessed/native commits, then the
> existing milestone Keep/Undo review. No claim of pre-edit numeric review or
> reachable per-step controls is made. Preserve both failures separately from
> engine regressions and do not wire new authority UI solely to satisfy them.

The component-only plan editing controls are explicitly documented as shipped
and inert in AX26 pending its separate integration, not a discovered regression
or a current workspace capability. A proposed nested-parameter-summary gap
was withdrawn after reading the complete proposalParameterDeltas helper: it
already flattens scalar children of params for milestone review.

## Focused acceptance and freeze readiness (2026-09-29)

`a54f68b1` commits the mounted and native browser acceptance. All 53 mounted
tests pass; the new case proves no execution or document/History change before
plan approval, exact inspect/add/add dispatch and authored arguments, four
before/after Canvas readings, two passing outcome verdicts, two committed
revisions/History entries and completion without a provider request. Its local
executor remains a checked double; it does not prove native effects or pixels.

The scoped native Chromium case passes. It proves the three ordered rows and
two-edit allowance, no pre-approval mutation, both exact milestone parameter
records, real native effects in order, two History commits, both retains,
completion, no external/provider-responder request, and two native Undos back
to the original effect/History state. Sharpen uses the requested stdDev 0.9
with registry defaults scale 0.6 and threshold 0. This is not the separate
composite preset's scale 0.8. The original incorrect default assertion remains
in `acceptance/browser-first-v1.log` and its saved trace directory.

Final evidence: `acceptance/mounted-full-v4.log` (53 tests),
`acceptance/browser-v5.log` (one native case) and
`acceptance/verify-quick-v2.log` (green). Source review cleared both test diffs
at SHA-256 `cfbea5ac119d5d77e5ebbf624f8fc31d86d0abf315b0041bcb4f6a546601882c`.
Mounted v9-v11 preserve an inadequate three-reading fixture: the fourth
before/after read repeated the sharpen baseline, correctly failing its
prediction. The corrected fixture and explicit two-pass assertions make the
outcome checks meaningful. Other early fixture/locator failures remain saved.

Seven final screenshots in `acceptance/browser-v5-screenshots/` cover desktop
and 390px plan/controls plus desktop milestone, parameter and settled-result
views. Independent visual review is clear. The optional phone milestone resize
attempt hid the review pane; its timeout/trace are preserved separately in
`browser-v3-failure/`. No phone milestone visibility claim is made. Exact native
state and parameter evidence comes from behavioral assertions, not screenshots.

The small visible copy follow-up is humanizing the milestone's `stdDev` label
and generic adjustment heading. It is outside UX27. No new plan editing,
protocol, provider, budget or consent behavior was introduced for acceptance.

## Shared qualification and local closeout (2026-09-29)

Frozen `8a59d522f0771dbf596077a88083f74c1cacc35c` passes the single shared
Node 24.20.0/npm 11.16.0 landing gate in 17m18s. Installation changes no
tracked files. Verification passes in 54s; the complete unit corpus passes
1,550 files / 19,735 tests with 32 existing skips in 3m20s; all 200 editor
browser cases pass in 3m36s; all 272 Agent Run cases pass in 7m45s. The five
viewport census passes in 1m43s. The new native compound case also passes
inside this combined suite, not only its scoped run.

The unchanged bundle limits pass: entry 214.63/340, boot 551.49/700,
install-precached 1123.60/1126, Agent 641.72/642 and non-Agent 349.74/356 kB
gzip. Approved WASM hashes, 18,702.12 kB raw / 5,697.77 kB gzip, and 96
precache URLs pass their boundaries. Standalone privacy inspection passes.
The owned dev smoke returns HTTP 200 / 2,601 bytes on port 5499; the listener
and all owned gate/test/server processes are stopped.

Durable evidence lives in
`.artifacts/test-results/ux27-qualification-8a59d522/` on the primary checkout:
baseline and failed size measurements, fixture diagnostics, final focused
proof, review summary, screenshots, full gate/privacy/dev logs, viewport census
and actual landing refs. The gate log SHA-256 is
`742fa83634fa4af4a13920eeef461db6124a2fa3c1a58ae02cacb5656fa476ae`.

This closeout changes only this specification and PLAN. Local main receives
the qualified executable tree by fast-forward; `landing.txt` records the refs,
clean-state checks, main quick check and executable-tree parity. Nothing is
pushed or deployed. The resumed heartbeat remains active. The bounded next
copy candidate is mapping stdDev to the registry's existing Radius label;
the underlying numeric value and units must remain unchanged.

Scratch evidence: `/private/tmp/ux27-qualification/`.
