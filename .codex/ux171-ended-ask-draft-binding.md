# UX171 — Ended Ask Draft Binding

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux148-explicit-correction-rebind.md.
Date: 2026-10-01. Engine source 86b212b3; heartbeat baseline 5f57813ab.
Owner defers all executable acceptance and new test material until the end.
This resumed round remains local; primary main b2ddd3c1 stays fixed.

## Evidence and bounded goal

AskExperience retains the assignment's exact inputContext when a person types an
unsent correction during an admitted proposal or choice. Nonempty edits preserve
that binding. End Ask & Open Agent Run invokes Host.endAndOpenLegacy, which refuses
committing/uncertain publication, otherwise disposes the session and clears its
session/view. It currently preserves both words and their expired context.

AgentWorkspaceShell keeps that Host mounted when opening the legacy surface, and
Try Ask returns to it. The new production canvas session initializes source/graph
null; its initial inputContext/currentDraft are null. UX148 sourceMismatch therefore
disables the retained correction's initial Show Me action despite an open photo and unbound
admission. Nonempty editing keeps the old context, and Use on Current Draft has no
current draft to bind. Emptying and retyping is the remaining ordinary escape.

Preserve the words and detach only their revoked referents at the successful
explicit End gesture. A later explicit submit action still admits the fresh source through
existing runtime fences. No provider send or automatic new-context binding occurs
at End. This is a source-reachable stuck draft, without native/runtime reproduction.

## Sole ownership and contract

One isolated builder owns only
src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.tsx.
Root owns indexed records, commits and serial engine integration after explicit
return. Final indexed architecture, adversarial/readers and matching UX GO precede
assignment; independent actual-source reviews follow. Engine writers have distinct
ownership and root performs no overlapping checkout writes.

1. In successful endAndOpenLegacy, retain the current publication refusal first.
   Use existing functional setDraft to retire only context to null, preserving the
   exact current text. Return the same draft object if its context is already null.
2. Place retirement after the existing session disposal/clearing and before onLegacy.
   Add no async wait, new state/ref/hook/import/API/module or loading boundary.
3. Preserve initial source admission, ordinary typing, source reconciliation,
   retained words, Stop/Continue and UX148 same-session exact matching/rebind.
   Do not relax sourceMismatch or bind a new context when the new view arrives.
4. Preserve committing/uncertain exit refusal before every retirement or disposal.
   End still revokes the session; old completions retain existing disposal fences.
   Add no execution, provider sharing, grant, pixel/history/Undo, resource or budget
   change. Consent, native admission and fixed bundle limits remain binding.
5. No tests/checks/scanners/diff --check/type/lint/docs/build/browser/server/smoke/
   install/gate or new cases/assertions/fixtures. Report mandatory reader migration
   or falsified premise before widening; dated DEVIATION precedes corrective source.

## Readers, cost, rollback and limits

Independent architecture and adversarial source tracing establish the actual Shell
return and initial null context. Matching UX and final indexed confirmations precede
writer assignment. Existing Host safe-exit and words-through-body/presentation
readers, Ask initial admission and UX148 readers retain their separate contracts;
none witnesses the complete End → Try Ask sequence with retained non-null context.
No mandatory reader migration identified.

Cost is one functional update of existing draft state at explicit End, allocating
only when a non-null binding is retired. No new request, resource or durable write.
Rollback removes that update; no storage/schema/backfill. This does not globally
unbind drafts at passive replacement, cancel words, admit context or qualify late
completion exclusion beyond existing fences.

## Deferred acceptance and required result

At owner-authorized end, use existing CreativePartnerWorkspaceHost.test.tsx,
AskExperience.test.tsx and AgentWorkspaceShell.test.tsx, relevant runtime/session
readers, verify:quick, one shared gate on frozen combined source and repository boot
acceptance. Required held proposal/choice → End → Try Ask witnesses preserve exact
words with null binding, then require one later explicit fresh source admission.
Retain null-context no-op, current same-session mismatch/rebind, ordinary typing,
Stop/Continue, old completion exclusion and unchanged committing/uncertain refusal.
Native focus/speech, timing, typing, closure and emitted fit remain unrun.

No new acceptance material now. Report exact gesture placement/delta, preserved
words/admission/refusals, readers, independent source reviews and deferred limits.
Source clearance is local and does not qualify runtime or landing; keep main fixed.

> **DEVIATION (implementation, 2026-10-01):** Final indexed adversarial review
> clarifies that the visible initial action is Show Me; submit names the action.
> Existing exit and retained-words readers are separate, without a combined return
> witness. Corrected these records before writer assignment; product scope is unchanged.

## Implementation receipt — 2026-10-01

Corrected indexed pre-edit 57ab001a; architecture, adversarial/readers and matching
UX GO precede the sole isolated builder. The writer explicitly returns before root
records/commit. Actual Host delta is +1/−0: functional retirement after session/view/
peek clearing and before onLegacy, preserving current words and the null-object
no-op. AskDraft has exactly text/context; publication refusal remains first.

Independent architecture, adversarial/readers and matching UX actual-source reviews
are CLEAR. Root reads the complete scoped diff. No correction or mandatory reader
migration. Existing factory and admission identity fences, UX148 exact same-session
matcher and later explicit source admission stay intact. No new provider dispatch,
copy/control/import/ref/state/module/resource or durable write. CHANGELOG records
the retained correction's usable return route. Cost/rollback match the contract.

All held End/return/admission/completion/native focus/speech/Strict/typing/closure/
emitted-fit/end-gate evidence stays unrun; no new material or executable checks.
Commit hooks remain bypassed. Serial engine integration waits for explicit engine
writer return; no main integration, runtime or landing qualification is claimed.

## Serial integration and combined checkpoint — 2026-10-01

Isolated f1a941c67b830cbd8bf43060a8ef416ce57b603f imports to engine
55909104cc9c7ad9acf4a25279f62fc0bf0757fc after both explicit writer returns and
individual source CLEAR. CHANGELOG merges automatically; no conflict or product
correction. Scoped Host comparison is empty. One independent combined architecture/
source review is CLEAR: four products +153/−42 versus 5f57813ab, including this
+1/−0; six record files and no reader/test/script/config/package changes. All named
held/native/typing/closure/emitted-fit/shared acceptance remains unrun; main fixed.
