# UX189 — Pending Repair Decline

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and UX131/UX137.
Date: 2026-10-01. Engine baseline 970829dcdfe963f257f815f1bd7b32fe161f3e50;
qualified main b2ddd3c1 stays fixed. All executable acceptance/new test material
remain owner-deferred until the resumed round ends.

## Evidence and goal

Workspace.acceptRepairOffer:10912 consumes result eligibility/checkpoint before
awaited revertAgentMutationCheckpoint. Production Jobs runNext:568 can hold the
same shared native Web Lock. Both RepairCard buttons remain enabled (:210–232;
DecisionRegion:980–989). Later Keep Reviewing only clears the offer (:11049).
The queued helper's assertActive rejects Undo, but the outer post-await exact
eligibility object remains current/used, so the caller clears conversation/verdict/
diff and reports a stopped refusal. No Undo occurs, yet ordinary review disappears.
UX131 deliberately preserved the competing-choice boundary. This is source-backed
native asynchronous reachability; timing remains unrun.

Goal: a later Keep Reviewing preserves ordinary result review while repair Undo is
still unapplied, preserving settlement when Undo has already published.

## Ownership and suggested contract

Root solely owns src/ui/automation/agentRun/AgentRunWorkspace.tsx in engine,
sequential with UX188. UX190 writes only isolated Jobs. Final indexed architecture,
adversarial/readers/matching UX GOs are recorded before source; independent actual
source review precedes local commit and serial integration.

1. Only declineRepairOffer changes. Capture current offer and result eligibility.
   If offer exists and eligibility is used, read live document/history and require
   original exact document identity, revision, generation and top Undo command,
   plus `runDocumentRef.current === eligibility.document`. The helper adopts its
   checked successor through that ref before resolving; retain this publication
   witness even if History later returns to the original document object.
   Only then replace eligibility with a shallow copy carrying `used: false`, before
   clearing the offer as today. Do not mutate the old object.
2. Existing exact-object fences retire both queued helper and old caller. Ordinary
   Keep/manual Undo recheck native document/history proof using copied fields.
   Do not restore mutationCheckpointRef or revive its consumed checkpoint handle;
   manual result Undo already uses checked native History directly.
3. If Undo has published, original proof fails; leave eligibility consumed so real
   Undo receipt/refund/predecessor settlement finishes. Preserve current refusals,
   plan cursor/accounting/ledger, Clear/new-goal retirement and unconditional cleanup.
4. No new state/ref/hook/API/copy/control/focus/speech channel or stored data. Preserve
   Undo, Stop/consent, provider boundaries, resources/accounting and fixed limits.
5. No tests/readers/scripts/config/package edits or new cases/assertions/fixtures.
   No tests/checks/scanners/diff-check/type/lint/docs/build/browser/server/install/
   gates. Falsified premises/migration stop implementation; record dated DEVIATION
   and renew independent review before corrective reliance.

Suggested design may vary only with recorded evidence. Cost: conditional live/history
read, existing proof comparisons and one shallow copy for an unapplied pending decline.
Emitted cost unmeasured. Existing callback/ordinary Keep/manual Undo readers remain
compatible; no mandatory migration identified. No durable migration/backfill. Rollback
restores the previous pending-decline behavior.

## Deferred acceptance and report

Unwritten/unrun: held native lock → Undo & Try Again → Keep Reviewing → release;
retained Keep/manual Undo; published Undo before outer acknowledgment; current
refusal, uncertain mutation, generation/history drift, Clear/new goal, cleanup,
focus/speech, typing/emitted fit. Owner-authorized frozen combined end gate includes
typecheck/build/vitest/both Playwright suites/automation:check/automation:artifacts:
check/docs:check and current AGENTS requirements.

Report complete diff, indexed/actual independent dispositions, proof and already-
applied boundary, cost/deviations/migration, local commit and unrun witnesses.
Source clearance is not native/runtime/type/fit/landing qualification or publication.

## Final indexed design review

Architecture, adversarial/readers and matching UX return final indexed GO at
77a0fff1, including the exact runDocumentRef publication witness. No correction
or mandatory reader migration. Synchronous native-store subscriber reentry retains
UX131's existing limits; no new general concurrency guarantee is claimed. Root
records all three confirmations before its sole Workspace source edit.

## Actual source checkpoint

Root implements exactly Workspace +14/−0 over indexed receipt 009edd9d, only in
declineRepairOffer. All five proof witnesses guard the fresh object before offer
clear; old object/checkpoint/ref/dependencies remain unchanged. Independent actual
architecture, adversarial/readers and matching UX return CLEAR with no correction,
deviation or mandatory migration. Real held-lock/settlement/focus/speech/typing/fit
and every deferred witness remain unwritten/unrun; local source completion only.
