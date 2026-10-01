# UX121 — Jobs Refresh Admission

Implementation starts from locally committed UX120; acceptance remains deferred.
Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux120-exact-job-verification-ownership.md. Baseline: clean ee78b29b in
codex/agent-engine-ux. Qualified main stays b2ddd3c1. Date: 2026-10-01.
One builder owns two product files plus
necessary existing-reader migrations, then returns ownership to root.
Independent GPT-6.1 Sol data-boundary, architecture and adversarial source
designs are GO. All executable acceptance remains deferred under
“also dont test until end”. The written slice has independent source clearance
recorded below; executable acceptance remains unqualified.

## Evidence and bounded goal

automationJobsStore.refreshSnapshot already returns true for current-list
admission and false for a newer list or local mutation superseding the read.
The public refresh awaits it and discards the result; Dialog's observational
wrapper maps every fulfilled promise to true. Coordinator poll, BroadcastChannel,
job-change/pump completion and mutation reconciliation can start a newer read
while a Dialog opening/Retry read remains held. Its unadmitted completion then
counts as successful negative verification against cached ready rows, consuming
an exact target/critic notice as missing. UX120 binds the evidence to its request
but cannot repair the discarded store admission result.

Expose the existing boolean through that narrow API. Preserve the store's
current publication, fallback, epoch/generation and mutation-health mechanics.
There is no database schema, backfill, durable rollback or mixed-version change.

## Suggested implementation and ownership

Falsify each seam before editing; report deviations here. Own only:

1. state/automationJobsStore.ts: change AutomationJobsState.refresh to
   Promise<boolean>, and return the existing refreshSnapshot result. Document
   its admission meaning briefly at this existing API. Keep hydrate, all writes,
   internal snapshot/fallback/health/rejection/sorting behavior unchanged.
2. jobs/AutomationJobsDialog.tsx: let
   refreshAutomationJobsWithoutUnhandledRejection accept Promise<boolean>,
   preserve the fulfilled boolean and map rejection to false. Correct its
   existing comment to explain current-list admission, not successful promise
   settlement. Keep UX120's exact request/generation record and all current
   positive exact-row/focus/Retry/one-use guards. No new automatic retry or UI.
3. Necessary existing-reader migrations only: focus deferred promises/mock
   signature return boolean and existing successful releases supply true;
   series/cancel successful mocks return true; general wrapper positive fixture
   returns true; resourceScope refresh spy resolves true while hydrate stays
   void. No new cases/fixtures. The cloud Library refresh API is unrelated.

The five reader files are AutomationJobsDialog.focus.test.tsx,
AutomationJobsDialog.series.test.tsx, AutomationJobsDialog.cancel.test.tsx,
AutomationJobsDialog.test.ts and lib/platform/resourceScope.test.tsx. Reconfirm
the inventory on the actual implementation baseline. Coordinator's private
void wrapper, series review and interruption/row callers ignore the result;
preserve those call sites and their rejection handling.

False means no current-list admission. A same-epoch stale success can still
supply degraded fallback after a newer failure, so do not claim no publication.
It must not authorize verified absence or consume the exact critic request.
An exact visible row retains its independent positive path. Map false to the
existing failed verification/unverified feedback without inventing a store
error. Healthy false Health Retry remains quiet under the existing visible
feedback filter and must not announce refreshed or trigger recovery focus.
Preserve data/Undo, consent/Stop/provider boundaries, accounting and fixed limits.

## Limits and recovery

True establishes admission at publication time, not atomic/continuing freshness
through later Dialog effects. A later refresh/mutation or synchronous subscriber
may retire that snapshot. Keep this explicit; no broader currentness proof.
At this baseline, healthy supersession with an absent exact row leaves only
Close and a fresh Review request for recovery. UX123 now adds the separate
current-request Refresh control and persistent description, with source
clearance and executable acceptance deferred.

## Deferred acceptance

```sh
npm test -- src/state/automationJobsStore.test.ts src/ui/automation/jobs/AutomationJobsDialog.test.ts src/ui/automation/jobs/AutomationJobsDialog.focus.test.tsx src/ui/automation/jobs/AutomationJobsDialog.series.test.tsx src/ui/automation/jobs/AutomationJobsDialog.cancel.test.tsx src/lib/platform/resourceScope.test.tsx
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun until authorized end acceptance:

- Current admitted list, including empty, returns true. Held old list after
  newer read or successful local mutation returns false; fallback remains false.
- Hold Dialog opening/Retry A, start coordinator B or complete local mutation,
  then settle A: no missing handoff/critic consumption from unadmitted evidence.
- Existing exact row with false still resolves under focus rules. Own true
  absence retains the current one-use path; newer request ownership remains.
- Healthy false Health Retry stays quiet with no refreshed/recovery-focus claim;
  failed database read retains actual shared error/unverified behavior.
- Native pending/unverified recovery, dependencies/typing/readers and combined
  fixed fit remain unqualified. Inspect later freshness as a separate contract.

No tests, quick/type/lint/docs/source checks, builds, browser/server work,
installs or gates run now. Main stays unchanged until one authorized shared
gate passes on the frozen combined tree.

## Outcome

Data-boundary discovery, architecture and adversarial designs are GO for two
products plus five mandatory mock/fixture migrations. Root reads corroborate
the public discarded result and wrapper behavior. The seven-file implementation
adds nineteen lines and removes twenty. Final independent data-boundary,
architecture, adversarial, product/accessibility and reader actual-source reviews
are CLEAR; no required correction or additional migration. The five existing
fixtures retain their positive boolean and rejection scenarios without new
cases/fixtures. No executable qualification; UX43–121 remain local/unqualified
and main stays unchanged. Point-in-time freshness remains separate; UX123
records the later exact-request Retry correction and its deferred acceptance.

## Continuation

Independent engine discovery confirms the remaining executeProposal region
opening can survive Stop. UX122 implements the existing execution-owned region
predicate and stop outcome with final source clearance; pre-run Mark remains
separate. Product discovery also confirms the healthy-unverified exact-request
recovery gap. UX123 implements one stable shared Refresh Jobs action with final
product/accessibility, architecture, adversarial and reader source clearance.
Both retain deferred executable acceptance.

Context architecture confirms project-controller replacement inside a surviving
Canvas session can retain stale runtime context while losing UX118's local reset
flag. Full session replacement instead begins current. Complete A→B/no-selection
recovery is DEFERRED for a separately owned session reset lifecycle; a B-only hint
would leave removal/no-selection stranded. Do not silently reset in cleanup or
copy acknowledgement logic into no-project JSX. Activity navigation discovery
finds current synchronous selection and retired asynchronous metadata publishing
already cover the examined held-read navigation question; no patch is justified.
All these findings are source evidence, with native/runtime witnesses deferred.

## Local commit receipt

Staged product/readers/changelog binary-diff SHA-256:
76b08ed1a255c0834b757bb53d2d2ff79060eaefe55c57e926e805a2fbe8b061
(two products, five existing readers and CHANGELOG only). This is bookkeeping,
not qualification. Hooks are bypassed under the owner's testing deferral; no
main integration, publication or executable acceptance is implied.
