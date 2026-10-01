# UX115 — Run Admission Recovery Ownership

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux113-recovery-gesture-ownership.md. Baseline: clean codex/agent-engine-ux at
d08d1669; qualified main remains b2ddd3c1. Date: 2026-10-01.
One builder owns two product files, then returns ownership to root.
Independent GPT-6.1 Sol architecture, adversarial, product/accessibility and
reader lanes review source. All executable acceptance remains deferred under
“also dont test until end”.

## Evidence and bounded goal

AgentRunWorkspace.run passes synchronous entry gates before hydrated/fresh
goal, catalog and engine digest awaits. Browser grant/transport preparation
and local region opening can also await before controllerRef and
executionOwnerRef are acquired. Recovery checks those live owners only before
its own read; UX113 currentness tracks the explicit recovery gesture. An older
recovery read, parked-goal lookup or focus frame can therefore publish across
a newer accepted common run, including one that has already settled.

Add private ordering and occupancy for the common run admission prelude.
Preserve intentional recovery over a settled preview, paused/finished run or
idle goal; retained admission identity alone never blocks a new recovery.
No new execution, consent, provider, persistence or document authority.

## Suggested implementation and ownership

Falsify each seam before editing; record deviations here. Own exactly:

1. agentRun/AgentRunWorkspace.tsx: add one private useRef holding an exact
   record with pending:boolean. After synchronous refusal gates, claim a new
   pending record before the first admission await. Include pending alongside
   common run's first controller/executor early return, outside the later
   Autopilot unsupported-settlement gate. Enclose only the digest/initialization/browser/
   preview-validation/local-region prelude in try/finally; preserve surrounding
   continuationContext and resumingHydrated for the existing execution loop.
   Finally releases only this exact record's pending flag and retains its
   identity. The existing synchronous live owner/controller acquisition follows
   immediately, without an await. Preserve the execution loop's own finally.
   Capture admission identity at recovery listener entry and require equality
   through its existing isCurrent predicate. Preserve the existing live-owner/
   pending-review refusal priority, then refuse pending admission using the
   distinct status below. Pending itself is an entry refusal, not part of
   isCurrent, so the current refusal can actually reach its feedback.
2. agentRun/workspace/copy.ts: add one reachable checkpoint status key for
   pending admission, using the attempt-relative complete sentence:
   “The checkpoint was not opened while a run was being prepared in this tab.
   Try again from Jobs after that preparation settles.”

Pending occupancy ends only when its owning prelude settles, including early
returns and thrown preparation. Stop, Clear and effect cleanup must not clear
the record or its pending flag early. Existing preview, Stop/provider
revocation and checked execution remain authoritative; this record does not
make digests abortable or establish broader Stop ownership. Preserve redacted
recovery, exact rereads, empty accepted-mutation ledger and conservative
accounting. No bridge, queued locator, subscription/effect replay change.

Private occupancy is not execution and does not add a cancellable control.
Checkpoint feedback may outlive preparation, so describe the refused attempt
historically. Keep existing native controls, focus helper, status region,
SECTION MAP and source-reader boundaries. Necessary existing-reader migrations
only; no new cases/fixtures during deferral. This is a bounded correction of
the existing common run/recovery path, not a new feature in the large file.

Every accepted shared run() entry gets the record, including task-mode calls;
Instant/Autopilot's earlier admission protocols, procedure admission, goal/
Prepare/source/document/mailbox changes and broader effect lifetime remain
separate. Retained identity prevents old recovery from reviving after a newer
common run settles; it is not a general foreground epoch.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/AgentRunWorkspace.park.test.tsx src/ui/automation/agentRun/workspace/copy.checkpoint.policy.test.ts
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun until authorized end acceptance:

1. Hold fresh and hydrated admission digests, then request recovery. Explain
   the actual refusal, without implying execution or a newly available Stop.
2. Hold recovery A's checkpoint, parked-goal or deferred focus phase; accept
   common run B, settle B, then release A. No old hydration, words, success or
   focus can replace B's newer work. Include task-mode B entering shared run()
   and a duplicate invocation while that prelude is pending.
3. Exercise binding mismatch, browser transport refusal, thrown preparation
   and local-region return; release only the exact pending owner.
4. Stop/Clear during admission keeps recovery refused until the old pending
   attempt settles, with existing revocation and exact preview checks intact.
5. Deliberate later recovery over settled preview/idle draft still succeeds;
   preserve positive cold lazy/Strict handoff after successful Jobs close.
6. Inspect status speech, keyboard focus and narrow wrapping, and qualify
   combined typing/source policy and fixed emitted bundle limits.

No tests, quick/type/lint/docs/source checks, builds, browser/server work,
installs or gates run now. Main remains unchanged until one authorized shared
gate passes on the combined frozen tree.

## Outcome

Independent architecture, adversarial, product/accessibility and reader design
supports the bounded retained admission seam. The two-product implementation
is written. Final independent architecture, adversarial, product/accessibility
and reader reviews of the corrected actual source are CLEAR. Product diff:
two files, 298 insertions and 275 deletions, including one-level local
indentation of the existing prelude. No executable qualification is implied.
No necessary reader migration or new
cases/fixtures. Product review requires historical refusal wording because the
existing checkpoint status can survive preparation settlement.

> **DEVIATION (source review, 2026-10-01):** The first written claim excluded
> autopilotTask !== null, interpreting earlier task admission as a reason to
> skip its later shared run() entry. Architecture initially accepted that
> narrower interpretation, then root's scope question and adversarial review
> trace recovery A remaining current across task-mode B's shared prelude and
> settlement. The builder makes the record unconditional after the existing
> shared-entry gates and simplifies exact-owner finally. Earlier task admission
> controllers/epochs/grants/budgets remain unchanged. Final reviews inspect
> this corrected source, including the local block indentation.

## Separate limitations

Source inspection confirms existing ordinary Clear rejects eventual common
dispatch through binding or exact-document/preview guards. It does not make
the outstanding prelude disappear. A browser grant minted after Clear during
held descriptor/token/transport work can still be assigned before final
rejection; no dispatch follows through that path, but comprehensive grant
revocation is not established here. Late local-region opening/status settlement
also remains separate. Broader foreground, early task admission and effect
retirement must preserve positive lazy/Strict recovery; no general epoch is
introduced by this record.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
ec43e8c04fefa3fbe4dc7c5f203763737a76c3221f5d104dc7d52f6941bb9d1e
(two product files and CHANGELOG only). This is bookkeeping, not
qualification. Hooks are bypassed under the owner's testing deferral;
no main integration, publication or executable acceptance is implied.

## Continuation

UX116 follows this local slice and exposes the current cancellation notice
alongside unrelated Jobs row feedback. Recovery ownership is unchanged. Its
acceptance and UX115's combined qualification remain deferred.
