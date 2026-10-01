# UX138 — Context Consumption During Inspection

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux128-session-context-recovery.md. Date: 2026-10-01.
Source baseline: clean combined 290369477 in agent-engine-ux.
Implementation follows UX135 serially in that checkout, one worker.
Primary main remains b2ddd3c1; owner defers all testing until the end.

## Source evidence and goal

A checked draft consumes an included saved record. Choose/Replace Local Reference
calls controller.selectLocalReference, publishing busy while awaiting inspection
without invalidating includedManifest. The adapter maps busy into disabled action
currentness. AskContextPanel also uses that action flag for consumption, changing
the record to “Not Used for This Draft”. Canvas context.getConsumed still returns
the exact consumption because source/draft/display/context did not change.

References: ReferenceTray selection, projectContextController.selectLocalReference,
ProjectContextWorkspaceAdapter availability, AskContextPanel/ContextRecordCard,
contextPresentationTypes equality/dependency helpers and Canvas context.getConsumed.
Independent UX discovery and adversarial source design are GO. No runtime label
or affected owner draft is claimed.

## Ownership and suggested design

One worker owns only
src/ui/automation/agentRun/creative/partner/context/AskContextPanel.tsx.
Allow currentness.reason === 'busy' alongside currentness.enabled in the display-
only current predicate, retaining the exact project ID condition. Keep manifest
equality and per-record dependency kind/ID/revision/digest plus actual consumed
dependencies. Other disabled reasons remain excluded. Falsify this suggested
exception through current production retirement paths and record deviations.

Busy priority can hide unavailable inventory, but failed/stale refresh invalidates
includedManifest; writes invalidate before busy; deactivation/disposal clears it;
project replacement mounts a new controller with null inclusion. Canvas consumption
requires exact current source/draft/frame/context. Preserve all those fences.
This is a projection of supplied evidence and observed retirement, not an ongoing
storage-freshness guarantee. Controls keep existing availability and busy feedback.

No callback/action/admission/resource authority, model inclusion, provider sharing,
consent/Stop, focus, data/Undo, accounting, API/dependency or fixed-limit change.
Local reference remains withheld from instructions and model requests. No required
reader migration identified; no new cases/fixtures/assertions now. No schema,
backfill or data rollback; source rollback restores the predicate. Root records
and commits with hooks bypassed after the writer returns ownership.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/creative/partner/context/AskContextPanel.test.tsx
npm run verify:quick
npm run gate
```

At authorized end, hold real reference inspection after exact record consumption.
Require factual used labels while controls remain disabled; absent/mismatched
consumption, wrong project, revised dependencies/lifecycle, stale inventory and
project replacement still withhold use. Native speech/focus/layout, typing/source/
docs and emitted fit remain unwritten/unrun. All tests/checks/scanners/type/lint/
docs/build/browser/server/smoke/installs/gates stay deferred. Local/unqualified;
main unchanged until one authorized combined frozen-tree gate passes.

## Implementation outcome

One GPT-6.1 Sol worker implements this exact Panel predicate after UX135, then
disjoint UX137 and returns ownership. Only enabled-or-busy display currentness
changes; project ID, manifest equality, exact dependency evidence and action
availability remain. Independent GPT-6.1 Sol adversarial, product/accessibility
and reader actual-source reviews are CLEAR. No design deviation, required
migration, new cases/fixtures/assertions or API/copy/dependency change.
Held inspection/stale variants, native, typing/source/docs and emitted fit remain
unwritten/unrun. Root commits locally with hooks bypassed; no executable checks
or publication and primary main is unchanged.
