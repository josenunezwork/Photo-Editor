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

## Reproduction and implementation

At `6be61d61`, the pinned Node 24 mounted diagnostic confirms the explicit
repeated-invert request makes exactly one manage_effect call with
invert-perceptual and empty params, advances revision and History by one, then
reaches local-agent-completed / finished. Single invert and semantic restatement
controls complete the same one-edit path. All make zero provider requests.
The pure planner and policy checks confirm a direct proposal and allowed_effect.
Six diagnostic tests pass; temporary probes are restored byte-for-byte.

The first diagnostic run expected the wrong policy code. Its failure is a probe
error, not evidence of product refusal. The corrected source, logs and summary
remain under baseline/. This is mounted coordinator evidence with a checked
executor double; no native pixel result is claimed.

Commit `d0ee3211` extends the existing command-completeness helper and repeated
pair guard. Zero-parameter effects require the shared direct imperative matcher
on each normalized clause; two explicit commands refuse before the legacy
direct shortcut. Single invert, semantic restatement, numeric continuations and
different-intent plans retain their routes. Numeric effects compare bindings
against the total registry parameter count, so a future nonnumeric field fails
closed. The two shared helper bodies are unchanged; new source hashes and import
assertions preserve their grammar and the existing three guard hashes.

Four new behavioral checks fail against original production. Candidate focused
checks pass 310 tests; quick checks pass 114 files / 1,989 tests; docs checks
pass. A preliminary source-pin assertion looked inside the classifier instead
of its helper; the corrected assertion retains the normalized call and import
proof. Independent source review is clear, binary patch SHA-256
`dc4768cba989b42e1b754d7d12077bcd278c4749e2910fafc00ce2caba88768d`.

Correct standalone preflight passes on Node 24.20.0: entry 214.65, boot 551.50,
install 1123.62, Agent Run 641.94/642, other on-demand 349.73 kB gzip. Shape,
WASM and 96-URL precache checks pass with unchanged limits. An initial preflight
used optional agentic mode and returned 676.12/668 kB; it is preserved separately
and requires same-mode baseline attribution, not a standalone regression claim.
No size refactor or limit change follows from that mode error.

The layout builder's first quick command completed 394 tests but its shell
wrapper then assigned zsh's reserved status variable. The successful repeated
wrapper is the recorded command exit; both logs remain in layout/.

## Remaining investigation

Source inspection suggests a separate Plan-pace case in one unsegmented clause:
“Add an exposure adjustment to the whole image with exposure 0.2 followed by
another exposure adjustment to the whole image with exposure 0.5.” The closed
segmenter does not split followed by; the builder takes the first value.
Ordinary policy rejects conflicting bindings, while approved-plan proof may
bypass that check and permit one-edit completion. This is source evidence only,
awaiting a decisive mounted reproduction with valid luminance observations.
It is outside UX31. A future repair must preserve the closed grammar and avoid
silently inventing a second executable step.

The combined tree is ready to freeze for the shared gate, native refusal and
consent interaction checks, desktop/phone visual review, privacy and dev smoke.
