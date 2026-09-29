# UX31 — Explicit Repeated Effects and Plan Consent

## Read first

Read AGENTS.md, PLAN.md, the UX30 specification, and
docs/agents/spec-authoring.md, automation-contracts.md, moving-files.md,
verify-baseline.md and e2e-discipline.md before the corresponding work.
Integration checkout: `/Users/josenunez/.codex/worktrees/agent-engine-ux/Photo Editor`,
branch `codex/agent-engine-ux`. Primary main starts clean at `519a1b62`.
Publication remains local.

## Evidence and goal

Qualified UX29/30 desktop and phone plan screenshots show the preview-consent
checkbox centered beside the middle of its multi-line explanation. Align it
with the title's first line, preserving the label's full-row target, unchecked
default, copy, focus order and consent semantics. Commit `8dd25192` changes one
layout class and its changelog entry; pinned quick checks pass 394 tests.
Native visual acceptance remains pending.

Source inspection identifies a separate possible false completion:
“Apply an invert filter to the whole image, then apply another invert filter
to the whole image.” Both clauses match adjust-invert, whose builder accepts
the empty parameter set. UX30's numeric guard excludes zero-parameter effects;
the direct shortcut can therefore produce one invert and complete from its
journal entry. Two inversions have a different result from one. This is a
source hypothesis until a decisive runtime reproduction proves it.

First reproduce the planner, policy and real mounted coordinator path using
the exact request, a successful single-invert control, and a semantic
restatement control. Await actual mutation, review and terminal completion;
an unavailable observation or transient requesting state proves neither
safe refusal nor false completion. Preserve diagnostic source and logs under
`/private/tmp/ux31-qualification/baseline/`, then restore temporary probes.
Executor-double evidence is not native GPU evidence.

## Suggested repair, conditional on reproduction

Refuse two explicit imperative clauses for the same zero-parameter effect
before the direct shortcut. Reuse the exact existing hasDirectCommandClause
grammar, moved with its phrasePattern dependency into the already shared,
import-free agentPositiveGoalGrammar leaf. Preserve both bodies exactly and
pin their extraction; execution policy imports them back without behavior
changes. Inventory source readers before moving. Do not import the policy hub
into the lexicon or create a new chunk.

Preserve single invert, a parameterless semantic restatement, UX30's numeric
repeats, parameter continuations, distinct-intent plans, and the downstream
duplicate guard. No new syntax, operation, plan authority, provider behavior,
resource rule, consent, Stop semantics or History/Undo behavior. This repair
must not start executing duplicate effect steps.

Remove only the redundant numeric-registry scan in the command-completeness
helper if its existing all-numeric effect-table invariant supports it. Agent
Run is 641.93/642 kB gzip; measure under Node 24.20.0 and keep every limit.
If the bounded repair does not fit, report that limit and defer it.

## Ownership and acceptance

One writer per checkout, serial handoffs. Root owns spec, index, PLAN, freeze
and local landing. Intake builder owns the completed two-file layout slice.
Verifier owns temporary reproduction probes while assigned the writer lock.
Engine builder owns the conditional grammar/classifier repair, focused
behavioral tests, a bounded existing native browser acceptance extension,
and CHANGELOG. Reviewer independently checks exact grammar preservation and
false-completion prevention. UX reviewer inspects native desktop/phone consent
captures. Verifier owns the frozen gate and normal test artifacts, with no
product edits during qualification.

Run focused checks and verify:quick before each coherent commit, docs:check for
docs, and one measured build/bundle preflight if needed. Freeze the combined
tree, then npm install and one shared npm run gate under Node 24.20.0. Follow
with standalone privacy inspection and local dev HTTP smoke; stop owned
processes. Confirm desktop and phone checkbox alignment, full label activation,
Space interaction and unchanged unchecked default. Preserve all baseline
failures, actual counts, visual limits and bundle evidence. Docs-only closeout
must preserve executable-tree parity before local main fast-forward and main
verify:quick. Keep the continuous-work heartbeat active.
