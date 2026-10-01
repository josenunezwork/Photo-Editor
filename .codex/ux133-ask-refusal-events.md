# UX133 — Ask Refusal Events

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux126-jobs-explicit-acknowledgements.md / ux130-activity-review-focus.md.
Date: 2026-10-01. Source baseline: clean 062c046b in agent-engine-ux.
Implementation follows UX132 in the isolated attached agent-intake-clarity
checkout, with one writer. Root integrates reviewed slices serially.
Primary main remains b2ddd3c1. Owner says “also dont test until end”.
Independent architecture/product source design is GO; implementation is pending.

## Evidence and bounded goal

AskExperience preserves the original input context of words typed while work
renders. Checked draft settlement changes parentBranch/decision with the same
sourceDigest. Composer source checks therefore permit an explicit send, while
the runtime correctly returns stale-attempt for that original context without
advancing viewRevision. A repeated Cmd/Ctrl+Enter can return the same refusal.
emit allocates another local failure object, but the inner status span keeps
refusal-${viewRevision} and identical text. React can retain its DOM unchanged;
there is no new local announcement node for the second explicit attempt.

Source references: AskExperience composer context/emit/currentFailure/status,
WorkspaceHost.onInput and assignmentCoordinator checked-draft settlement/exact
input-context refusal. UX discovery is GO. Native speech has not been observed;
distinct DOM events do not guarantee every polite utterance is spoken.

## Ownership and suggested correction

One writer owns only
src/ui/automation/agentRun/creative/partner/AskExperience.tsx.
Add a private monotonic event identity to locally recorded refusals/caught errors.
Allocate outside state updaters and preserve sequence across ordinary null clears.
Use that identity for the inner span only when the displayed sentence is from
the current local failure, based on branch provenance rather than message
equality. Keep the revision-derived key when runtime refusal wins. Falsify the
proposed lifetime/precedence through source
reads and record deviations before expanding scope.

Preserve revision-bound local visibility, runtime-refusal precedence, stable
outer status/describedby IDs, one-copy rendering, runtime/progressive keys and
quiet background updates. Prompt/context/caret/focus, submission/composition
guards and all action callbacks remain unchanged. No new copy/API/timer/queue,
consent/Stop/provider authority, data/Undo, accounting or fixed-limit change.
No mandatory reader migration is proposed; no new cases/fixtures/assertions now.
No schema/backfill/data rollback; rollback is source only. Root owns records
after the writer returns ownership, and commits with hooks bypassed.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/creative/partner/AskExperience.test.tsx
npm run verify:quick
npm run gate
```

At authorized end, witness two identical explicit local refusals at one unchanged
viewRevision. Require a replaced inner span and stable outer region, preserved
text/caret and no focus/action change. Preserve runtime-refusal priority, revision
retirement, caught-error feedback, background silence, progressive/runtime
announcements and mounted/Strict behavior. Native speech may coalesce; typing,
accessibility/runtime behavior and bundle fit remain unqualified.

All tests/checks/scanners/build/browser/server/smoke/installs/gates stay deferred.
Keep this slice local/unqualified, with main unchanged until the authorized
combined frozen-tree gate passes.
