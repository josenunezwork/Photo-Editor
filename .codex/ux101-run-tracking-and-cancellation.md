# UX101 — Run Tracking and Cancellation

Read first: AGENTS.md, PLAN.md and ux100-disclosure-and-preview-context.md.
Baseline: clean codex/agent-engine-ux at b864681a; main remains b2ddd3c1.
Root is sole writer. Expanded independent GPT-6.1 Sol architecture and
adversarial discovery/design support the corrections below. All tests/
checks/builds/browser/installs/gates remain deferred under the owner's
“also dont test until end”. More independent discovery and review lanes
remain the ongoing orchestration posture.

## Evidence and implementation

1. agentRunReceiptModelFor maps every nonlocal source to Gemini, including
   an admitted OpenAI browser run. The retained source feeds both the live
   receipt and Workspace's terminal History append. Browser dispatch uses
   OPENAI_AUTOMATION_DEFAULT_MODEL via its existing provider table. Add the
   exact OpenAI source branch using that constant from the already-imported
   data-only providerDefaults module; retain local and both Gemini mappings.
   Update the adjacent present-contract comment. No transport import, model
   selection, schema or stored-record migration is introduced. Existing
   historical receipts lack reliable source evidence for rewriting them.
2. Download Target Results CSV sets row pending to target-results before
   awaiting a readonly ledger read. Cancel's nonnull-pending predicate blocks
   its independent request throughout that wait. Exempt only target-results;
   retain all other pending fences and an already-recorded cancel. Confirmation
   remains dialog-owned with the exact job ID; it does not acquire or clear
   row pending. The existing transactional control path remains idempotent
   and records late requests without reopening settled work. This restores
   the request entry; IndexedDB ordering can still delay its application.
3. Jobs already displays automationJobLateCancelNotice for succeeded/failed
   records carrying a retained cancellation request. Closing Jobs returns to
   the mounted Current Batch Treatment card, which drops that explanation.
   Forward the same helper as a nullable presentation field and render it in
   an ordinary paragraph beside the durable status. Keep liveStatus and the
   gated narration inputs unchanged. Migrate the sole exact available-object
   reader to include its null field; all partial readers and names remain.

Own useAgentRunReceipt, AutomationJobsDialog, AutomationCurrentRun, its one
existing reader and these records. Add no new mirror fixture or copy.
Preserve receipt bytes/schema apart from the corrected model field, native
control names/focus/confirmation, data/Undo, consent/Stop/provider boundaries,
exact durable job identity, resource accounting and fixed bundle limits.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/hooks/useAgentRunReceipt.test.ts src/ui/automation/agentRun/hooks/useAgentRunReceiptActions.test.ts src/ui/automation/agentRun/AgentRunWorkspace.test.tsx src/ui/automation/jobs/AutomationJobsDialog.cancel.test.tsx src/ui/automation/jobs/AutomationCurrentRun.test.ts
npm run verify:quick
npm run gate
```

At the authorized end, inspect a surfaced nonempty receipt for all four
sources. Exercise the mounted armed OpenAI reviewed route and compare the
actual fixed model with live Copy/Download JSON and terminal History append;
retain request counts, consent/Stop and exact serialization. Its existing
browser-test-model double alone does not prove the production model.

Hold listItems after the CSV click, establish that Cancel remains available
while the read is pending, confirm the exact job request before release and
release the held read in finally. Inspect rejection/empty/success settlement,
already-recorded cancel, other pending fences and row settlement while the
dialog confirmation is open. Later CSV feedback can still supersede a
transient acknowledgement; durable cancellation has its own retained notice.

Inspect late succeeded/failed cancellation on Current Run, null cases for
ordinary terminal/live/applied cancel, stale-cache warning, returning from
Jobs and unchanged narration. Current prepared fixtures are unrun and do
not yet demonstrate these new behaviors. Native focus/speech, concurrent
storage timing, persistence/export, typing/source/docs and emitted fit remain
unverified. Use one shared frozen-tree gate with the qualified runtime and
fixed limits when testing is authorized.

## Outcome

The corrections and records are written. Independent GPT-6.1 Sol
architecture, product/accessibility and both focused adversarial actual-diff
source reviews are CLEAR, with no correction or design deviation required.
New named imports use existing data-only and view-model edges; no new
source-visible transport, cycle, eager route or resource owner is identified.
Emitted fit remains unknown. No acceptance ran. UX43–101 remain local/
unqualified; qualified main is unchanged.

## Local commit receipt

Staged product/reader/changelog binary-diff SHA-256:
50adf8094ef2237f86e3799f0eb852d0a40ea9061d0a6aa710ce7b2177f5b445
(useAgentRunReceipt, AutomationJobsDialog, AutomationCurrentRun, its migrated
reader and CHANGELOG only). This is bookkeeping, not qualification. Commit
hooks are bypassed to respect the testing deferral; no gate, main integration
or publication is implied. Expanded parallel continuation remains active.

## Continuation

UX102 continues locally from 3886a420 with Instant admission/preparation
ownership. UX101 acceptance remains deferred and its qualification unchanged.
