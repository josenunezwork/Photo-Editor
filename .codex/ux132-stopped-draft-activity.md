# UX132 — Stopped Draft Activity

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux103-ask-decision-and-direction-context.md / ux130-activity-review-focus.md.
Date: 2026-10-01. Source baseline: clean 062c046b in agent-engine-ux.
Root reuses the clean attached agent-intake-clarity checkout on a new branch
from that baseline; the previous 96570816 source branch remains retained.
Primary main remains b2ddd3c1. Owner defers all testing until the end.
Implementation baseline: 0e409125 in codex/ux132-ask-feedback (records only
after the source baseline). The projection is implemented; independent
adversarial, product/accessibility and reader actual-source reviews are CLEAR.

## Evidence and bounded goal

A settled unkept Ask draft can be stopped through the real typed input. The
coordinator revokes coverage, withdraws publicationReview and sets stopped,
while deliberately retaining currentDraft. Canvas prepareReview cannot recreate
review while stopped. CreativePartnerWorkspaceHost projects that view into
Activity; its Stop dispatches the same typed input. projectAssignmentActivity
tests currentDraft before stopped execution, selecting “Draft in progress;
not saved” for the retained stopped draft.

Source references: assignmentCoordinator.stop, assignmentLifecycle review
withdrawal, creativePartnerCanvasHost.prepareReview, WorkspaceHost Activity and
activityProjection.projectAssignmentActivity. The existing CP18 public journey
and coordinator readers establish retained-draft Stop/Continue; they do not
assert this Activity label. Product discovery and independent adversarial/product
source design are GO. No affected owner session was observed at runtime.

## Ownership and suggested correction

One writer owns only
src/ui/automation/agentRun/creative/partner/activity/activityProjection.ts.
Insert execution === 'stopped' with existing COPY.stopped after uncertain,
busy and committed precedence, before currentDraft. Falsify that order against
held evaluation and late Keep settlement before editing; record deviations here.

Preserve unconfirmed results, pending settlement and a proven late Keep commit.
Leave grouping/partial warnings, retained draft/frame data, review identity,
explicit Continue, Stop availability and UX103's initial-decision branch intact.
No new copy/control/focus/authority or proposed mandatory reader migration.
Source rollback affects the status projection only; no schema/backfill/data
rollback. Preserve Undo, consent/Stop/provider, accounting and fixed limits.
No new cases, fixtures or assertions during deferral. Root records and commits
after writer ownership returns, then integrates serially into agent-engine-ux.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/creative/partner/activity/activityProjection.test.ts
npm run verify:quick
npm run gate
```

At authorized end, witness Activity after settled-draft Stop and held-evaluation
Stop. Require stopped feedback with retained pixels/words and revoked Keep;
preserve partial grouping, late committed/uncertain Keep and explicit Continue.
Native status/focus/speech and emitted fit remain unqualified. All acceptance
is unwritten/unrun now; no tests/checks/scanners/build/browser/server/installs/
gates until the owner authorizes the end. Main stays unchanged and this slice
remains local/unqualified.

## Implementation outcome

The sole worker adds one exact stopped branch in projectAssignmentActivity,
after uncertain/busy/committed precedence and before currentDraft. The writer
then implements disjoint UX133 serially and returns ownership to root. No design
deviation, new cases/fixtures/assertions, reader migration, copy/API/dependency
change. Independent GPT-6.1 Sol adversarial, product/accessibility and reader
actual-source reviews are CLEAR. Pending settlement and factual late Keep retain
their preceding branches; grouping and all controls/review identity are unchanged.

Stop/Continue mounted behavior, late publication variants, native focus/speech,
typing/source/docs and fit remain unwritten/unrun. No executable checks ran.
This slice is local/unqualified. Root serially imports source commit da9e7c94
as 9239d650 after engine UX131's 4a9498d8 and UX134's 7a0525d0. Only CHANGELOG
requires reconciliation; all entries remain. Primary main is unchanged and
nothing is published.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
d617871871c93328764e51b344af7eb7ab1081f555068f9e98f93913e3e02827
(Activity projection and CHANGELOG only). This is bookkeeping, not qualification.
Commit hooks are bypassed under the owner's testing deferral.
