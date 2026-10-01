# UX131 — Repair Settlement Ownership

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux44-result-saving.md / ux102-instant-admission-ownership.md.
Date: 2026-10-01. Baseline: clean 062c046b in codex/agent-engine-ux.
Qualified primary main remains b2ddd3c1. Owner says “also dont test until end”.
Implementation baseline: 0e409125 (records only after the source baseline).
The caller fence is implemented locally; independent adversarial, product/
accessibility and reader actual-source reviews are CLEAR. Root owns records
after the sole builder returns checkout ownership. Runtime qualification is pending.

## Evidence and bounded goal

AgentRunDecisionRegion wires Undo & Try Again to acceptRepairOffer. That caller
consumes the exact result eligibility, then awaits revertAgentMutationCheckpoint.
Shipped builds have no test-only immediate gate: the helper falls back to the
shared production Web Lock, which the Jobs coordinator owns through async work.
The repair caller has no controller/execution owner during that wait, so Clear
Run & Receipts remains enabled. Clear retires resultEligibilityRef and the offer;
goal/document retirement and fresh preparation also retire that eligibility.
The helper refuses the old Undo through its existing assertActive fence.

After the await, the caller unconditionally clears result presentation, detaches
authority and publishes a stopped repair refusal. That retired settlement can
overwrite Clear or newer preparation. The native mutation fails closed; this
slice concerns subsequent caller publication.

Source references: AgentRunWorkspace.acceptRepairOffer/clearRun, the Stream
region's Clear guard, agentMutationCheckpoint.revertAgentMutationCheckpoint and
AutomationJobCoordinatorProvider's runNext execution lock. Independent
architecture discovery and independent adversarial/product source design are GO.

## Ownership and suggested correction

One builder owns only src/ui/automation/agentRun/AgentRunWorkspace.tsx.
Immediately after the awaited revert, before getState and settlement writes,
return quietly unless mountedRef.current and resultEligibilityRef.current is
the captured eligibility. Falsify this suggested placement against the helper
and record deviations here before expanding scope.

Do not compare the settled document to eligibility.document: proven Undo adopts
its predecessor. Extra offer/ledger identity checks would change the separate
Keep Reviewing action during a pending repair. Preserve current-owner success,
refusal, uncertainty, proven refund and plan cursor restoration. No copy, public
API, busy state, queued-Undo cancellation or mandatory reader migration is
proposed. The existing closure already reads both refs; no new feature satellite
or dependency is introduced. Executable closure/typing/fit checks remain deferred.

Preserve data/Undo/history proof, consent, Stop/Clear, provider boundaries,
resource accounting and fixed limits. No schema/backfill/rollback of stored data
or admitted native history; source rollback reverts this caller fence only.
No new cases, fixtures or assertions during deferral. Root owns records/commits
after the builder returns ownership; hooks are bypassed under owner deferral.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/AgentRunWorkspace.test.tsx
npm run verify:quick
npm run gate
```

At authorized end, hold the actual production lock, activate repair, Clear, then
release. Require Clear's feedback/timeline and retained edit to survive. After
Clear, prepare/start newer work before release and require its authority and
presentation to survive. Preserve current-owner proven Undo/refund/pause and
current-owner genuine refusal/uncertainty. Held/native witnesses remain
unwritten/unrun; source review does not qualify runtime interleavings.

The fence follows recorded eligibility retirement. It does not add immediate
document retirement before the existing effect runs, change queued native Undo
admission after unmount, or redesign synchronous store-callback reentry.

All tests/checks/scanners/type/lint/docs/build/browser/server/smoke/installs/gates
remain deferred. Keep this slice local/unqualified and main unchanged until an
authorized shared gate passes on the combined frozen tree.

## Implementation outcome

The sole product delta adds one line immediately after the awaited revert,
before getState or any trailing settlement work. It checks mounted state and
the exact captured result eligibility. No design deviation, reader migration,
test/fixture/assertion change, callback dependency or public API change.
Independent GPT-6.1 Sol adversarial, product/accessibility and reader
actual-source reviews are CLEAR. Current-owner success/refusal and checked
predecessor adoption retain their existing path; retired callers return quietly.

The recorded-retirement boundary and native admission limits above remain.
Held/native retirement, typing, source/docs/closure checks and emitted fit remain
unwritten/unrun. No executable acceptance ran. This is local/unqualified;
qualified main stays unchanged and nothing is published.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
1cb683b2eb7e75b4d82569f7e533956f1cb3cf04ceabfdcfad4ac3f6b7bb29c1
(Workspace and CHANGELOG only). This is bookkeeping, not qualification.
Commit hooks are bypassed under the owner's testing deferral.
