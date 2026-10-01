# UX162 — Resolved Context Choice Status

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux160-context-inspection-preview-ownership.md and ux154-instruction-append-and-acknowledgement.md.
Date: 2026-10-01. Engine baseline 231f526f; qualified main b2ddd3c1 stays fixed.
Owner says “also dont test until end”; this resumed round remains local.

## Evidence and goal

Save for Later→Inspect→Mark Resolved writes payload.status resolved through the
existing exact save (projectContextController.ts:431). Storage continues to
classify every unresolved-choice as disposition unresolved
(creativeContinuityDb.ts:250). ContextRecordCard reports Resolved (:27), while
the Adapter's card and Inspect disposition paragraphs (:194/:273) still say
Needs Interpretation. Runtime interpretation already distinguishes a resolved
choice as already-satisfied (contextInfluence.ts:67–70). This is a reachable
source sequence; no owner record or runtime reproduction is claimed.

Present resolution consistently while keeping storage disposition and unavailable
or withdrawn evidence authoritative. No new interpretation or consent is granted.

## Ownership and suggested design

One builder owns only these two isolated intake-checkout files:

1. src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.tsx
2. src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx

Root creates a codex/ux162-resolved-context branch from the committed pre-edit
record, preserving the previous UX159 branch. UX161 has a separate sole writer
in engine only after design clearance. Root owns all records/commits and serial
integration after explicit writer return. Other lanes remain read-only.

Suggested design: use the exact conjunction payload.kind unresolved-choice,
payload.status resolved and disposition unresolved. Suppress only that card's
generic disposition paragraph; the existing Card Resolved paragraph remains.
In Inspect, use existing COPY.resolved for that same conjunction, otherwise keep
COPY.disposition. No inference from click, pending state, notice or callback.
Preserve missing-reference/revoked precedence, written vetoes and unresolved
choices, current failure/refresh guidance and every control/inclusion rule.

Required existing reader migration: in the existing Mark Resolved case, capture
the article already returned by saveNote and scope the existing COPY.resolved
assertion with within(article). Inspect now repeats that truthful result, so a
document-wide single-match query becomes ambiguous. Preserve the pre-resolution
two-label assertion, exact action queries, durable status assertion and timing.
No new cases/assertions/fixtures/helper/import; within already exists.

No storage/runtime/Card, copy constant, public type/prop/export, state/hook/focus,
live region, deletion/authority, schema/backfill, loader/dependency, pixel/Undo,
consent/Stop/provider/resource accounting or fixed-limit change. Keep UX154's
form ownership and UX160's preview guidance intact. Rollback reverts presentation
and that reader scope only; saved resolved facts remain ordinary readable data.

Falsify the claims through source; record dated deviations here before relying
on them. Architecture/adversarial/matching UX designs must be GO before edits.
Report any additional mandatory reader need before widening ownership.

Architecture, adversarial and matching UX designs are GO for the exact predicate
and single existing query scope. No additional design deviation is identified.

## Deferred acceptance and report

At authorized end: `npm test -- src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx src/ui/automation/agentRun/creative/partner/context/AskContextPanel.test.tsx`,
`npm run verify:quick`, one shared frozen combined `npm run gate` and repository
boot acceptance. Witness normal resolution/reopen, refused resolution retaining
unresolved guidance, missing-reference/withdrawn precedence, refresh failure,
stable inclusion/consumed evidence and native speech/focus/wrapping.

All assigned UX162 tests/quick checks/scanners/type/lint/docs/whitespace checks/
builds/browser/server/smoke/installs/gates remain unrun. The necessary query migration
adds no test material. Runtime/native/typing/closure/emitted fit stays unqualified.
Report source/reader delta, deviations, independent reviews and remaining limits;
local commits only, keep main fixed.

## Source outcome (2026-10-01)

Sole builder returns Adapter +8/−2 and its required existing reader +2/−2
against pre-edit e8ce635b. Exact kind/status/disposition predicates keep the
Card's Resolved text and select it in Inspect, preserving unavailable/withdrawn
alternatives. The single reader scope retains its existing assertion/action/
timing/durable facts. Architecture, adversarial/reader and matching UX actual
source reviews are CLEAR. No deviation, extra migration, new test material or
storage/action/form/focus change. All executable/native/typing/closure/fit and
combined acceptance remain deferred; root commits before serial import.

Isolated source 302bdf11dac07761b316c2e9b21eb6ec8cd0a539 imports as
df7f75e7ab3d6abde1d9599629c783352eb6e599 without conflict. Original/import
product and reader comparison is empty. UX161 follows in the engine only;
combined product freezes at 3b486472 against heartbeat 231f526f. No additional
Context edit, reader migration or qualification follows this import.

Independent combined architecture review is CLEAR at that freeze. Exact
resolution predicates and required existing article scope compose with UX161;
form/actions/reference precedence remain intact. All runtime/native/typing/
closure/emitted-fit and shared landing acceptance remains deferred.

The combined round's accidental Workspace-only whitespace check is documented
as a process exception in UX161 and PLAN. It changes no UX162 acceptance result
and supplies no behavioral or landing qualification.
