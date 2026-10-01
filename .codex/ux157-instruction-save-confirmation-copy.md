# UX157 — Instruction Save Confirmation Copy

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux142-duplicate-instruction-guidance.md and ux152-context-pending-feedback.md.
Date: 2026-10-01. Engine baseline 41a3606f; primary main b2ddd3c1.
Owner says “also dont test until end”; keep this round local.

## Evidence and goal

saveProjectInstruction returns failed for busy/disposed/unready state, storage
exception, or inability to verify a line after the canonical write and refresh.
The last path can follow a committed brief change; none proves rollback.
CONTEXT_COPY.instructionFailed currently claims nothing changed. Replace that
unsupported claim with confirmation-based guidance using existing controls.
This corrects feedback only; UX154 ownership/data admission is separate design.

## Ownership and suggested design

Root owns only contextCopy.ts for this one-value product edit, plus records and
local commits. Other product writers have returned; one writer per checkout.
Matching UX and adversarial source designs are GO for the exact sentence:
“The project brief save could not be confirmed. Refresh the context and review
the brief before trying again.” Use the existing CONTEXT_COPY.instructionFailed
property. No other copy, prop, handler, pending/consent, field, controller, store,
focus or status semantics change. Falsify assumptions and record deviations.

Existing Refresh Context and Edit Project Brief provide the named recovery
steps when available. The wording promises neither successful recovery nor
unchanged data. ProjectInstructionDiffPanel keeps its status paragraph and Save
description association. No mandatory reader migration identified; readers use
copy constants and do not pin the old sentence. No new test material now.
No authority, transport, schema, data rewrite, Undo/resource or limit change.
Rollback changes guidance alone. Existing wrapping is retained; native layout/
speech and emitted fit are not established by source review.

## Deferred acceptance and report

`npm test -- src/ui/automation/agentRun/creative/partner/context/ProjectInstructionDiffPanel.test.tsx src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx`
and one frozen combined `npm run gate` remain deferred until owner authorization.
Witness pre-write refusal, storage exception, committed write with unconfirmed
refresh, current recovery controls, narrow/zoom layout and native announcements.
No tests/quick checks/scanners/type/lint/docs checks/build/browser/server/smoke/
installs/gates or new cases/assertions/fixtures. Report the exact value/file,
independent source reviews/readers/deviations and unrun limits. Keep main fixed.

## Source outcome (2026-10-01)

Root changes only CONTEXT_COPY.instructionFailed to the approved sentence.
Matching UX and adversarial actual-source reviews are CLEAR against 38cdb112.
No reader migration, design deviation or new test material. The existing status
paragraph/Save description, other outcomes and all handlers remain unchanged.
No rollback claim is made. Only source/spec and ordinary Git reads ran; all
failure/recovery, native speech/wrapping, typing/closure and fit acceptance remains
deferred. This source-reviewed copy checkpoint stays local and unqualified.

## Local checkpoint receipt (2026-10-01)

Pre-edit 38cdb112 precedes local source 0cba18bd. Combined product freeze is
26e3a18c against 575cfa15. UX154 now preserves returned durable saved/unchanged
through later refresh failure; this neutral copy continues to cover pre-write
refusals and Store cache-publication failure after a possible commit. Existing
separate refresh feedback remains. Source reviews stay CLEAR, with no reader
migration; native/typing/fit acceptance remains unrun and main b2ddd3c1 unchanged.
