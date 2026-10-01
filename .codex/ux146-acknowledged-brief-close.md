# UX146 — Acknowledged Brief Close

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ax15-standing-project-brief.md and cp3-context-series-and-migration.md.
Date: 2026-10-01. Baseline: clean dde73bba in agent-engine-ux; owned products
match discovery baseline 9a490651. Primary main b2ddd3c1 stays unchanged.
Owner says “also dont test until end”.

## Evidence and goal

Context Adapter:213–214 immediately unmounts canonical AgentProjectBriefEditor.
Editor flush:188–227 awaits storage, retains failed pending draft privately and
shows failure only while mounted. Blur/unmount fire-and-forget flushing can fail
after Close, losing that draft and hiding its error. Architecture, adversarial
and matching product designs are GO for acknowledged explicit close.

## Ownership and suggested design

One engine worker owns AgentProjectBriefEditor.tsx and
creative/partner/context/ProjectContextWorkspaceAdapter.tsx under agentRun.
Add an optional editor-owned Close configuration with onClose and existing label;
an optional className may preserve the Adapter's exact existing control style.
Adapter passes COPY.closeBrief, a callback stable per controller and existing
ASK_CONTROL_CLASS. Move its Close node into the Editor after existing controls.
Positive callback sets editingBrief false then requests controller.refresh.

Claim an exact request synchronously, capturing project ID, draftRevision and
callback. Await existing flushBrief once; only literal true plus current request,
mounted/same project/revision/latest exact callback may close. Compare function/
ID witnesses, never refreshed project or inline configuration object identity.
Clear only that request in finally; retire requests on cleanup including Strict
replay. Keep pending presentation consistent when the same mount is replayed.
Reject unsaveable EDITED drafts (revision>0) by the same storage/compiler admission
as editDraft. Empty edited drafts can clear; unchanged loaded invalid drafts at
revision zero can close. Do not interpret no queued save as valid edited text.

Keep close-pending separate from draftBusy. Close is unavailable during Clear,
Publish or Record persistence; synchronous handlers for those actions and decision
note/verdict changes consult the Close latch. During Close, brief typing stays
editable and advances revision, retiring completion. Stable Close remains
focusable during its own pending flush via aria-busy/aria-disabled plus handler
guard. Retain existing validation/persistence alerts and failure text; no automatic
focus movement or follow-on save/close for a superseding revision.

Existing flush is a save acknowledgment, not exact durable-digest/existence proof:
store void actions swallow a missing-row result. Do not widen store/database APIs
or add a project-cache requirement that invalidates legitimate prop-only callers.
Default Project Detail/disclosure cleanup/project replacement best-effort behavior
and explicit decision-record semantics remain separate. No data/Undo/consent/Stop,
provider/resources/budgets, schema/backfill/npm dependency or loader change.
No mandatory reader migration found. Falsify design and record deviations.
Root owns records/commits after writer return; one writer/checkout and serial imports.

## Deferred acceptance

`npm test -- src/ui/automation/agentRun/AgentProjectBriefEditor.test.tsx src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx`
and one frozen combined `npm run gate` remain deferred until owner authorization.
Witness held success/rejection/retry, edited invalid/empty/revision-zero invalid,
new typing/duplicate Close, conflicting persistence/decision input, callback/keyed
project retirement and Strict replay, stable refusal focus and refresh after ACK.
Default Project Detail remains unchanged. No new cases/assertions/fixtures now.
All tests/checks/scanners/type/lint/docs/build/browser/server/smoke/installs/gates
stay unrun; native/typing/closure/fit unqualified. Report source/reader/deviation/
remaining boundaries accurately. Source rollback is coherent; no data rollback.
