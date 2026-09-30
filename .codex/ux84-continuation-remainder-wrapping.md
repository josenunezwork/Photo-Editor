# UX84 — Continuation Remainder Wrapping

Read AGENTS.md, PLAN.md, UX83 and docs/agents/spec-authoring.md first.
Start at clean ebb20bdf in the attached agent-engine-ux worktree. Root is
the sole writer; GPT-6.1 Sol specialists review source independently.
The owner defers tests until the end: run no tests, quick/type/lint/docs/
source checks, builds, browsers/servers/smoke, installs or gates. Keep qualified
main b2ddd3c1 unchanged and this resumed candidate local/unqualified.

## Evidence and goal

RunContinuationUnservedClauses renders clause text and its reason in a grid
list item with typography only. buildAgentSegmentHandoffV1 and its parser
permit eight clauses and 280 characters per text/reason, including unbroken
tokens. Such a token can exceed a narrow column. This is inspected source
evidence, not native reproduction. UX51 receipt and UX72 plan review already
wrap their separate remainder surfaces; this shared renderer does not.

There are two real paths: Workspace's availableSegmentHandoff feeds
StreamRegion's terminal RunContinuationCard; startContinuation stores that
handoff and forwards its unservedClauses to GoalComposer's continuation
details. Both mount the same RunContinuationUnservedClauses.

Let admitted text and reasons wrap within both continuation displays while
preserving their complete characters and current handoff rules.

## Suggested design, constraints and ownership

Add only the existing [overflow-wrap:anywhere] utility to the shared clause
list item. It is inherited by the inline text span and reason and lowers
their grid min-content contribution. Record justified deviations here.

1. Preserve text, reasons, order, keys, headings, count/clamp bounds, copy,
   element structure, other classes and normal short-text presentation.
2. Preserve Continue and Dismiss, editable goal/draft ownership, focus,
   terminal eligibility and new-run preview/consent. Text remains local-only.
3. Preserve data/Undo, Stop, provider/recipient boundaries, resource accounting,
   lazy residency and fixed limits. Add no module, dependency or authority.
4. Root owns RunContinuationCard.tsx, CHANGELOG, this spec/index and appended
   PLAN. GoalComposer, Workspace, handoff contracts and all fixtures remain
   inspected seams. Specialists own no edits.

## Deferred acceptance and report

Inspect exact class/source/SHA readers; migrate only a genuine affected reader.
No new fixture or class-mirror test is justified for this reversible style fix.
Keep existing continuation exact-text/reason, no-memory-claim, eight-row cap,
explicit Continue and GoalComposer remainder/dismiss/goal coverage unchanged
and unrun. At the authorized end, inspect both real displays with long
unbroken admitted text/reasons near the 280-character bound, narrow widths
and zoom. Complete text must remain readable within the column; short text,
keyboard navigation, Dismiss and fresh preview/consent must remain usable.

```sh
npm test -- src/ui/automation/agentRun/run/RunContinuationCard.test.tsx src/ui/automation/agentRun/workspace/GoalComposer.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.segmentTrain.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.segmentConsent.test.tsx
npm run verify:quick
npm run gate
```

Use UX42's qualified runtime and one shared gate on the frozen combined tree.
The gate owns full verify/build/unit/default and Agent Run browser/census/
budget acceptance. Native layout, typing/source/docs and combined emitted
fit remain unknown; prior Agent Run headroom was 0.29 kB. Increase no budget.
Record actual-diff reviews, unchanged readers, unrun acceptance and staged
product/changelog fingerprint. Commit locally with hooks bypassed under the
owner's deferral; UX43–84 remain local/unqualified.

## Retained discovery

Fresh architecture inspection finds the separate AX14 saved-selection slot
readout in GoalComposer can display a valid unbroken name of up to 64
characters without an anywhere break rule. Retain this for fresh bounded
caller/reader review; it is outside UX84 ownership and remains unchanged.

## Local implementation and source review

The sole product change adds [overflow-wrap:anywhere] to the existing shared
clause list item. Clause span and reason inherit it in both real consumers.
Text, separator, keys, order, limits, other classes, callbacks, goal/focus,
fresh consent and wire exclusion remain unchanged. No reader migration or
design deviation is needed. Existing fixtures are unchanged and unrun.

Independent GPT-6.1 Sol architecture, product/accessibility and adversarial
actual-diff source reviews are CLEAR. The bounded independent stream/status
inspection finds no stronger justified change. Root alone changes the owned
product/changelog and records. The separate slot-name finding remains retained.

No test, quick/type/lint/docs/source check, build, browser/server/smoke,
install or gate ran. Native containment in both displays with near-cap text
and reasons, eight rows, narrow panes/phone widths/zoom, vertical scrolling,
keyboard/action usability, focus visibility, speech, current utility emission,
typing/source/docs and fixed combined emitted fit remain unverified. Commit
locally with hooks bypassed under the owner's deferral; qualified main
b2ddd3c1 stays unchanged. UX43–84 remain local/unqualified until one authorized
shared gate passes on the frozen combined tree.

Staged product/changelog binary-diff SHA-256:
`942c104bd6dfd5f1d06702e019d854fd9a41b91fa3c44348cf5e1704293700c1`

The fingerprint covers RunContinuationCard.tsx and CHANGELOG only; records
are excluded. It identifies this reviewed local slice, not qualification.

## Follow-up selected

Fresh source review selects the retained slot-name finding for UX85. Its
separate specification records actual save/live-store/policy reachability,
one-row wrapping, unchanged readers and deferred acceptance. UX84's shared
continuation change remains unchanged and local/unqualified.
