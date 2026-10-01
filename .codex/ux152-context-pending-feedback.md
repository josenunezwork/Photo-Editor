# UX152 — Context Pending Feedback

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
cp3-context-series-and-migration.md. Date: 2026-10-01.
Product baseline clean a4a8db70; isolated branch starts 833d9e5f.
Primary main clean b2ddd3c1. Owner says “also dont test until end”.

## Evidence and goal

Ask Context can retain an unsaved Save for Later form while the person confirms
Forget Companion Context. Adapter:195 passes global state.busy to that form;
Forget:264–274 invokes only controller.forgetProjectContext, whose write:294
sets shared busy while deleting records. The note's Save callback never runs,
but CONTEXT_COPY.pending:41 makes the disabled Save caption “Saving…”.
UX discovery and independent architecture/copy design are GO for neutral wording.

## Ownership and suggested design

The isolated builder serially owns only creative/partner/context/contextCopy.ts
under agentRun. Change CONTEXT_COPY.pending to “Working…”. Exactly three existing
save forms read it with the Adapter's shared Context busy: direction, unresolved
choice and preference. Actual saves become less specific during the wait; existing
outcome/status feedback still names the operation. Do not add operation state.
Keep labels, form names, input, scopes, disabled/Cancel behavior, validators,
Forget/Erase consent and result wording, focus and all persistence handlers.
No API/schema/dependency/import, included influence, data/Undo, Stop, provider,
resource, bundle structure or fixed-limit change. Source rollback restores copy.
No mandatory reader migration identified; current readers import copy and the
pending test checks retained input/disabled Cancel without caption assertions.
No new cases/assertions/fixtures. Falsify assumptions and record deviations.
Root owns docs/commits/serial integration; one writer/checkout, preserve others.

## Deferred acceptance

`npm test -- src/ui/automation/agentRun/creative/partner/context/ContextSavePanels.test.tsx src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx`
and one frozen combined `npm run gate` stay deferred until owner authorization.
Hold Forget with unsaved note/veto/direction; inspect neutral pending feedback,
retained fields/control blocking, then normal restoration on success/refusal.
Preserve genuine Save and reference inspection. No tests/checks/scanners/type/
lint/docs/build/browser/server/smoke/installs/gates run; native speech/layout,
runtime timing, typing/closure and emitted fit remain unqualified. Report exact
one-value source outcome/readers/deviations and remaining acceptance honestly.

## Implementation outcome

The sole isolated builder changes only CONTEXT_COPY.pending to Working….
All three shared-busy consumers, their names/idle captions/input/validators/
disabled controls, explicit Forget/Erase consent and result feedback are unchanged.
Architecture/copy and matching UX actual-source reviews are CLEAR. No required
reader migration, design deviation or new test material. Writer returned
ownership; root commits locally with hooks bypassed. Held operations, native
speech/layout, runtime timing, typing/closure and emitted fit remain unrun.

## Local integration receipt

Isolated source commit bf301915 imports serially as 487e18b8. The owned Context
product diff between original and import is empty; only CHANGELOG insertion
overlap is resolved, retaining all entries. The original isolated branch remains.
Combined product tree 04446fe52865d93bf9a16bb44f75acef8b8ceb80 stays local and
unqualified. Qualified main remains b2ddd3c1; acceptance and publication defer.
