# UX26 — Clear Run Continuation

Date: 2026-09-28
Status: scoped — baseline proof and implementation pending
Baseline: `8e7353b1de1530e1feade637f0c861a08a01771b`
Checkout: attached `agent-engine-ux`, branch `codex/agent-engine-ux`.

## Evidence and intended behavior

The UX25 read-only follow-up found that an eligible finished run presents an
enabled Continue in a New Run card and a redundant disabled generic Ask action
with detail that describes ordinary run submission. Capture the mounted/browser
baseline before changing presentation. A valid continuation should present one
clear forward action while preserving the retained goal and fresh review path.

## Bounded scope

- Use the existing non-null `availableContinuationSeed` as the presentation
  guard. Its producer already requires a finished run, an eligible needs-input
  or budget outcome, and a valid closed seed.
- In `AgentRunStreamRegion`, omit only the generic action and its
  `AgentRunPrimaryActionDetail` when the seed exists.
- Mark the existing Continue button in `RunContinuationCard` as the primary
  action. Preserve exactly one marker across intake and stream.
- Keep card placement, Clear Run & Receipts, authority explanation, status,
  preview, budget HUD, journal, History and Undo. Use existing design tokens.
- Do not change the seed producer, `startContinuation`, goal/focus behavior,
  consent, provider transport, Stop, execution authority, fixed budgets or
  accounting. No Workspace closure growth, dependency or bundle-limit change.
- Completed, stopped, ineligible, malformed-seed and mechanical-failure states
  retain their existing recovery controls. Independent review must verify that
  a continuation cannot hide a required failure/recovery action.

## Ownership and qualification

Root owns this spec, index, PLAN and final local landing. One builder owns the
two presentation modules, existing primary-marker and segment-train tests,
the geometry/review browser acceptance and changelog. Read-only UX and safety
specialists review before and after implementation. No concurrent writers.

1. Prove baseline duplicate action behavior with a focused meaningful regression
   before product edits; retain fixture errors separately from defect evidence.
2. Cover needs-input and budget continuation, single marker, absent generic
   detail, retained Clear, and unchanged ineligible/failure behavior.
3. Extend existing mounted continuation coverage to retain its fresh preview,
   fresh consent, closed wire context and accounting assertions.
4. Browser acceptance uses the real post-mutation needs-input path. Prove the
   old edit remains in native History, Continue drafts the retained editable
   goal without requests or mutations, and Prepare Exact Preview is next.
   Capture desktop and phone layout; review Clear and its explanation.
5. Pin Node 24.20.0 / npm 11.16.0. Run focused checks, `verify:quick` before each
   coherent commit and `docs:check` for documentation changes. Never edit while
   a browser or gate is running.
6. Freeze the combined tree, then npm install and one shared full `npm run gate`,
   standalone privacy inspection and owned local dev/HTTP smoke. Preserve and
   diagnose failures before any rerun; do not weaken safety assertions.
7. Docs-only closeout, executable parity, local main fast-forward and main quick.
   Keep publication local. The heartbeat continues unless the user says stop.

Scratch evidence: `/private/tmp/ux26-qualification/`.
