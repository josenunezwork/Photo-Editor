# UX148 — Explicit Correction Rebind

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
cp1-ask-experience.md and ux133-ask-refusal-events.md.
Date: 2026-10-01. Baseline: clean dde73bba in agent-engine-ux; owned products
match discovery baseline 9a490651. Primary main b2ddd3c1 stays unchanged.
Owner says “also dont test until end”.

## Evidence and goal

AskExperience:187 retains the exact context captured when words begin. Settled
draft at assignmentCoordinator:698 changes branch/decision while source digest
stays. Digest-only eligibility:20 forwards old context, correctly refused by
assignmentLifecycle's five-field equality and Coordinator:927. Later typing
retains it again. UX133 explicitly leaves this callback/context issue unchanged.
UX discovery, architecture, adversarial and product designs are GO for exact
submit eligibility plus explicit local recovery preserving unsent words.

## Ownership and suggested design

One isolated writer owns creative/partner/AskExperience.tsx, askCopy.ts and its
existing AskExperience.test.tsx reader. Use assignmentInputContextsMatchV1 for
eligibility, explicitly preserving null/null and initial unbound host admission.
Runtime disabled availability reason outranks new stale-word reason; preserve
source/unavailable/uncertain priority and the one-copy/status/describedby scheme.
Never relax runtime guards or silently attach old words to new context.

Offer copy-owned “Use on Current Draft” only when nonempty retained words have
non-null same-source contexts with full mismatch; source current; Steer enabled;
execution idle/awaiting-choice; publication neither committing nor uncertain;
presentation exact-draft; exact displayed frame branch/graph equals currentDraft;
frame attempt session/assignment/intent/workEpoch/source equals current view/context;
current context parentBranchId equals that draft. Decision floor is exactly
no decision, keep-review or partial. Exclude every other review including Guide
revision-choice/taste; keep their focused existing routes. Existing view proves
the exact draft; no runtime/host/view API addition.

The native type=button sits near composer guidance in ASK_CONTROL_CLASS. An
explicit gesture calls only onDraftChange with unchanged text/current context,
then focuses existing inputRef with preventScroll. Keep textarea node/value/
selection; no emit/onInput/Keep, automatic dispatch, resource or History work.
Other source reconciliation/demonstrated-anchor and host initial admission stay.
The pure lifecycle matcher adds a direct source import through assignmentScheduling;
the full source matcher adds assignmentInterruption. These helper modules stay
under the existing agent-run pin. Emitted size is unmeasured, budgets fixed.
No npm dependency/schema/backfill/provider/grant/consent/Stop/Undo change.

Required reader migration: replace only the obsolete stale-context dispatch
expectation in existing AskExperience.test.tsx:81 with no dispatch. Retain its
capture/typing/original-context/editability assertions, cases and fixtures.
No new assertions now. Falsify design and record justified deviations.
Root preserves old isolated branches and owns records/commits/serial imports.

## Deferred acceptance

`npm test -- src/ui/automation/agentRun/creative/partner/AskExperience.test.tsx src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.test.tsx`
and one frozen combined `npm run gate` remain deferred until owner authorization.
Witness held rendering/typing/current-draft settlement, no stale dispatch,
explicit rebind then separate accepted submit, caret/native-node continuity,
changed source/Context priority, pending review/IME/Stop/Continue/Keep successors
and zero automatic work from rebind. All tests/checks/scanners/type/lint/docs/
build/browser/server/smoke/installs/gates unrun; native/typing/closure/fit unqualified.
Report exact source outcomes/readers/deviations and excluded states. Source
rollback only; no durable-data rewrite. Keep round local and qualified main unchanged.

> **DEVIATION (source review, 2026-10-01):** The first implementation compared
> currentDraft.sourceDigest with the live view source. Canonical derives the
> draft digest from its immutable graph source S0; assignmentCoordinator's Keep
> settlement retains that graph while advancing the live anchor Hn, and
> assignmentEvidence:64–69 fences those identities separately. The corrected
> predicate checks graph.sourceDigest against draft.sourceDigest and the full
> frame-attempt source against the live view, with draft intent and frame parent
> correlation. The first implementation also exposed stale-word feedback for
> the normal empty composer after accepted submission; mismatch now requires
> nonempty trimmed words. Exact admission for nonempty requests stays closed.

## Implementation outcome

Ask uses the shared five-field context matcher with explicit null/null initial
admission. Nonempty stale words cannot dispatch; runtime availability retains
feedback priority. The exact displayed-draft proof exposes Use on Current Draft
only in the admitted decision/execution/publication states. Its local gesture
retains the words, changes their context and focuses the same composer; sending
remains separate. The composer has a fixed sibling position across this action.
One existing stale-send expectation migrates to no dispatch; all existing
capture, original-context, typing and editability assertions remain. No new
cases/assertions/fixtures. Architecture, adversarial and matching UX actual-source
reviews are CLEAR on the corrected source. Root owns local
commits and serial integration after writer return. Runtime/native node/caret,
IME, Stop/Keep races, typing/closure and emitted fit remain unrun and unqualified.

## Serial integration

Isolated commit a95f7b8b is imported as 30582c1e after UX146 710da1a6.
The sole CHANGELOG conflict retains both entries and prior history. Scoped
original/imported product and existing-reader diffs are empty; the old isolated
branches and original commit remain retained. No gate or main integration runs.
