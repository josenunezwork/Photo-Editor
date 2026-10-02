# UX179 — Retired Instant Tally Feedback

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux178-verdict-neutral-tally-failure-copy.md. Date: 2026-10-01.
Baseline: clean engine 46eb06e9; qualified main b2ddd3c1 stays fixed.
All executable acceptance and new test material are owner-deferred until the end.

## Evidence and goal

Instant Keep queues canonical preference writes, releases its grant/child and
retains runId. Mounted Stream Clear remains enabled. A real ambient Web Lock
timeout/rejection or native storage refusal returns ok:false after Clear or newer
accepted Run preparation; flushInstantVerdicts currently checks only mounting.
Its old diagnostic can appear beside newer presentation. Held timing is conditional
and native-unrun. Architecture, adversarial/readers and matching UX design are GO.

## Ownership and suggested contract

One sole engine builder owns only AgentRunWorkspace.tsx flushInstantVerdicts and
its adjacent mechanism comment. Root owns records/commits after explicit return.
Other writers use separate checkouts; overlapping Workspace changes remain serial.
Final indexed three-role GO precedes writer; actual-source reviews follow return.

1. Capture checkpointEpochRef.current and commonRunAdmissionRef.current once at
   flush entry before the loop. Add exact equality of both plus existing mounted
   check ONLY around negative-result checkpoint status publication.
2. Keep every recordAgentTasteVerdictSerializedV2 call unconditional and unchanged.
   Compare admission identity, never mutable pending. Keep changes neither owner;
   Instant grant/child release must not retire legitimate current failure feedback.
3. Clear advances epoch; accepted Run replaces admission before preparation awaits.
   Start Over retires at its existing revision settlement, not at click entry.
   Clear does not explicitly empty existing checkpoint text. Already displayed or
   same-owner competing diagnostics remain outside this late-publication boundary.
4. Preserve kept/undone settlement, Undo, storage/locking, authority, consent, Stop,
   provider/resources/accounting and limits. No ref/state/import/API/await/retry change.
5. No tests/checks/scanners/diff-check/type/lint/docs/build/browser/server/install/
   gates or new cases/assertions/fixtures. Report falsification or mandatory migration
   before widening; dated DEVIATION precedes corrective reliance.

No mandatory existing reader migration identified. Cost is two captures and two
comparisons per refused result. Rollback removes presentation guards without data
repair. Native Clear/new admission/settled Start Over, current kept/undone refusals,
late successful persistence, status/focus/speech, Strict replay, typing, closure,
fixed emitted fit and one shared owner-authorized frozen-tree end gate remain
unwritten/unrun. Canonical writes continue after presentation retirement.

## Final indexed design review

Indexed 6d930ea9 receives architecture, adversarial/readers and matching UX GO.
No correction or mandatory reader migration required. Actual-source reviews follow
writer return; all executable acceptance and new material remain deferred.

## Actual source checkpoint

The sole GPT-6.1 Sol Workspace writer returns the flush-only +7/−1 hunk. Root
reads the full product diff; independent architecture, adversarial/readers and
matching UX actual-source reviews are CLEAR. Two captured values and exact
negative-result comparisons match the indexed scope. Every canonical tally call
and success path remain exact; no pending/grant guard or new state/import/API.
UX182's subsequent lifetime/Autopilot corrections leave this hunk unchanged.

Root records and commits the coherent Workspace ownership slice only after the
same writer's explicit return and final UX182 reviews. No mandatory migration,
reader edit or new material. Native Clear/new admission/settled Start Over timing,
current kept/undone refusal, late successful persistence, speech/Strict behavior,
typing/closure/fixed emitted fit and shared end gate remain unwritten/unrun.
Already displayed text and same-owner competing diagnostics stay outside scope.
