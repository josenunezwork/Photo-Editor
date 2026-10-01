# UX140 — Current Park Save

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ax9-park-and-resume.md.
Date: 2026-10-01. Source baseline: clean 4c4b664c98bd4c0fe8b7a3d42c6337e9eb40266a
in agent-engine-ux. Primary main remains b2ddd3c1. Owner says “also dont test
until end”. Source evidence establishes reachable paths, not runtime qualification.
Root owns records, commits and serial integration; one writer per checkout.


## Source evidence and goal

Workspace.saveInteractiveCheckpoint at baseline 12234 returns void on database
refusal/failure while retaining the earlier interactiveCheckpointRef.
parkInteractiveRunForClose at 12416 awaits it then accepts any retained link.
AgentWorkspaceShell at 515 closes on parked. A prior save followed by unsaved
progress and a refused latest update can therefore close without saving current
recovery metadata. Applied edits remain in the document/History.

Adversarial inspection adds a concrete database edge: create(A), update(B),
create(A) returns deduped with B; interactiveRunDatabase.test.ts at 170 records
this existing contract. A positive status alone cannot confirm this save's digest.
Architecture and product designs support a current exact save receipt.

## Ownership and suggested design

One GPT-6.1 Sol worker owns only
src/ui/automation/agentRun/AgentRunWorkspace.tsx in agent-engine-ux, before UX141.
Give private saveInteractiveCheckpoint an explicit Promise<boolean>. True only
after current mounted/epoch/bindings admission and created/deduped/updated with
saved.run.checkpoint.checkpointDigest === checkpoint.checkpointDigest, before
adopting that exact link/journal. Every early/refused/retired/caught path returns
false; mismatch uses existing save-refused feedback, preserving prior link/journal.
Keep captured-prefix accounting and finally writer release unchanged.

Capture existing non-null bindings and checkpoint epoch at Park admission.
Require exact true plus mounted/same epoch/exact bindings after the save.
Recheck ownership after optional goal-list await before creating its local text
record, and after optional goal retention before returning parked. Goal-store
failure remains best effort once the exact checkpoint receipt is confirmed.
Public parked/unavailable, Shell feedback/close guard and all other callers stay.

This explicitly strengthens AX9 §3B's historical settled-save/non-null-link rule;
do not rewrite AX9. Falsify against current source and record justified deviations.
No new store API, schema, counter, cancellation, dependency, copy or authority.
Preserve data/Undo, consent/Stop, providers, resources and fixed budgets.
Required existing reader migration: AgentRunWorkspace.park.test.tsx's two positive
create/update mocks return the submitted checkpoint (arguments one/three), rather
than their fixed digest and empty journal. Retain statuses, job IDs, all cases and
assertions. The engine worker also owns that existing reader migration.
Source rollback restores only
the private receipt/admission projection; durable jobs are never rewritten.

## Deferred acceptance

`npm test -- src/ui/automation/agentRun/AgentRunWorkspace.park.test.tsx src/lib/automation/project/jobs/interactiveRunDatabase.test.ts`
is deferred. Witness old-link plus refused/thrown save, exact created/deduped/
updated success, A→B→deduped-A mismatch, optional goal-store failure and owner
retirement during save/list/create awaits. Failure keeps the workspace open and
the prior checkpoint retained. Native navigation, typing/closure and fit are unrun.
At the owner-authorized end, freeze the combined tree and run one shared gate:
`npm run gate`, covering typecheck, build, Vitest, both Playwright suites,
automation:check, automation:artifacts:check and docs:check. Relevant focused
commands below are also deferred; their inclusion does not authorize execution.
All tests/checks/scanners/type/lint/docs/build/browser/server/smoke/installs/gates
remain unrun. No new cases, assertions or fixtures now. Record source outcomes,
changed files, reader migrations, deviations and unrun witnesses honestly.
Local/unqualified; keep main unchanged until the authorized shared gate passes.

## Implementation outcome

The sole engine worker gives the private save its explicit boolean result.
Every unavailable/unmounted, retired, refused and caught path returns false.
Positive status also requires exact submitted digest before all link/journal/
captured-prefix adoption; true follows only that adoption. Failure feedback uses
the same mounted/epoch/exact-bindings owner. Park captures non-null bindings and
epoch, requires exact true/current after save, rechecks list/before create and
fences its final return after best-effort goal retention. Existing writer-lock
finally, journal-prefix accounting and public parked/unavailable remain intact.
The two existing positive mocks return the submitted checkpoint; status/job IDs,
cases and assertions remain. Writer ownership returned. Independent adversarial
and matching product/accessibility actual-source reviews are CLEAR; baseline
reader mapping finds no additional migration. No design deviation beyond the
predeclared AX9 strengthening/digest refinement. Root commits locally with hooks
bypassed. Runtime/native/typing/closure/fit and every executable check remain unrun.

Combined architecture source review is CLEAR at 2041c7a37. It separately records
an unchanged persistence boundary: journal projection/checkpoint construction
awaits precede selecting the prior link and invoking the database, with owner
adoption checked afterward. This slice confirms exact local adoption and Park
completion, not prevention of a retired durable invocation. Investigate existing
pre-write admission next; no runtime cancellation proof is claimed here.
