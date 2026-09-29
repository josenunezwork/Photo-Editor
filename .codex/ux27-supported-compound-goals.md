# UX27 — Preserve Supported Compound Goals

Date: 2026-09-29
Status: scoped hypothesis; behavioral baseline reproduction pending
Checkout: attached agent-engine-ux; baseline is qualified UX26 commit
`4b6ba1e0643168f80e69bc15853f9beb1a616871`.
Read AGENTS.md, PLAN.md and the UX22 compound-safety record first.

## Evidence

Independent architecture and safety reviews traced this input on UX26:

> Add a brightness contrast adjustment to the whole image with brightness 0.2,
> then add a sharpen adjustment to the whole image with std dev 0.9.

The public matcher gives brightness/contrast two term hits and sharpen one.
The unique top match bypasses synthesis in planLocalTurn. The direct builder
reads only brightness, and the direct journal completion check can finish after
that add_adjustment plus visual evidence. Both clauses independently describe
existing supported edits. Reproduce the missing second step before editing
product code; static analysis is not the final behavioral proof.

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
The ordinary same-intent-only route stays direct, so brightness and contrast
parameters joined by 'and' still form one node. Repeated independent commands
for the same intent remain outside this repair and must be recorded as a limit.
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
- Full pure lifecycle: approval, real baseline evidence, exact brightness 0.2,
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

## Remaining uncertainty

The classifier and grammar reuse above are a suggested design. Implementation
must falsify assumptions against current code, especially segmentation of
parameter conjunctions, courteous fragments, clause caps, inspection row count
and preflight readiness. Record justified deviations here. No behavioral proof
or implementation has been performed while UX26 qualification owns the tree.

Scratch evidence: `/private/tmp/ux27-qualification/`.
