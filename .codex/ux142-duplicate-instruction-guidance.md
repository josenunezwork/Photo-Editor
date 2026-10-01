# UX142 — Duplicate Instruction Guidance

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and cp3-context-series-and-migration.md.
Date: 2026-10-01. Source baseline: clean 4c4b664c98bd4c0fe8b7a3d42c6337e9eb40266a
in agent-engine-ux. Primary main remains b2ddd3c1. Owner says “also dont test
until end”. Source evidence establishes reachable paths, not runtime qualification.
Root owns records, commits and serial integration; one writer per checkout.


## Source evidence and goal

ProjectContextWorkspaceAdapter at 242 clears instructionStatus when the real
Inspect → Use as Project Instruction shortcut opens. The canonical controller
save at 447 refreshes the brief and retains the saved context. Reopening the same
saved Avoid line therefore reaches duplicate=true, status=null, pending=false.
ProjectInstructionDiffPanel at 35/64 disables Save while omitting its available
“This line is already in the project brief.” explanation.
Independent UX discovery, adversarial and product source designs are GO.

## Ownership and suggested design

One builder owns only
src/ui/automation/agentRun/creative/partner/context/ProjectInstructionDiffPanel.tsx
in the isolated attached agent-intake-clarity checkout, followed serially by
UX143/UX144. Root preserves its previous branch and imports finished slices serially.
Derive effectiveStatus = status ?? (!pending && duplicate ? 'unchanged' : null).
Use existing STATUS_COPY; every explicit host status wins, even while pending.
Only the new fallback is suppressed during pending work. Duplicate uses the
selected list and trimmed line; no retained derived state.

Add unconditional useId; give the existing status paragraph that instance ID and
associate Save only while the paragraph renders. Keep Save guard, radios, Cancel,
callbacks, feedback, focus, controller and storage unchanged. No new copy, state,
props, authority or dependencies. Preserve data/Undo, consent/Stop, providers,
resources and fixed budgets. No mandatory existing reader migration identified.
Source rollback affects presentation only. Falsify and record justified deviations.

## Deferred acceptance

`npm test -- src/ui/automation/agentRun/creative/partner/context/ProjectInstructionDiffPanel.test.tsx src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx`
is deferred. Witness reopening a saved Avoid instruction, switching to Keep
without a duplicate, explicit full/failed/saved status precedence and pending-null.
Description resolves only to the mounted instance paragraph; rendering makes no
storage callback. Native focus/speech, typing and emitted fit remain unrun.
At the owner-authorized end, freeze the combined tree and run one shared gate:
`npm run gate`, covering typecheck, build, Vitest, both Playwright suites,
automation:check, automation:artifacts:check and docs:check. Relevant focused
commands below are also deferred; their inclusion does not authorize execution.
All tests/checks/scanners/type/lint/docs/build/browser/server/smoke/installs/gates
remain unrun. No new cases, assertions or fixtures now. Record source outcomes,
changed files, reader migrations, deviations and unrun witnesses honestly.
Local/unqualified; keep main unchanged until the authorized shared gate passes.

## Implementation outcome

The sole isolated builder derives effectiveStatus exactly as specified, adds
unconditional useId and connects Save only to its mounted status paragraph.
Selected-list duplicate detection, explicit-status precedence, pending action
guards, callbacks and focus remain unchanged. Adversarial and matching product
actual-source reviews are CLEAR, including current-reader compatibility.
No mandatory migration or design deviation. Writer ownership returned; root
commits locally with hooks bypassed. Runtime/native/typing/fit criteria and all
executable checks remain unrun. Root imports isolated 88820d7d as 61ac1c6c
after UX140/UX141; the sole CHANGELOG conflict retains all current/prior entries.
Original isolated commits remain retained. Primary main unchanged.
