# UX111 — Cancellation Notice Ownership

Read first: AGENTS.md, PLAN.md and ux110-saved-direction-currentness.md.
Baseline: clean codex/agent-engine-ux at e2b4d37a; main remains b2ddd3c1.
Date: 2026-10-01. One builder owns JobsDialog, then returns ownership to root.
Independent GPT-6.1 Sol architecture, adversarial, product/accessibility and
reader actual-source reviews are CLEAR. All executable acceptance remains
deferred under “also dont test until end”.

## Evidence and written behavior

AutomationJobsDialog.confirmCancel closes confirmation, publishes an immediate
requested notice, and starts its exact-ID durable cancellation. Cancellation
does not lock row controls while that write is held. A person can confirm B
or retry A while A's write is pending. Both old completion branches previously
replaced the single transient notice unconditionally, erasing newer feedback.
Job ID equality alone cannot distinguish same-job retries or A → B → A.

Own only src/ui/automation/jobs/AutomationJobsDialog.tsx and root records:

- Give the existing private cancelNotice slot one attempt object, minted for
  each confirmed request and included with its immediate requested sentence.
- Fulfillment and rejection use pure functional state setters. Only the exact
  attempt that still owns the current slot replaces it; retired attempts return
  the current state unchanged. Preserve result-to-copy mapping exactly.
- A separate useLayoutEffect keyed only to open clears confirmation and notice
  on committed close. No cleanup retirement, refresh dependency or row-lifetime
  coupling: Strict replay and open-dialog section reclassification retain the
  current attempt. Queued old settlement cannot recreate a cleared slot.
- Every authorized requestJobControl(jobId, 'cancel') still runs. Retain durable
  outcomes, shared mutation health, provider/store announcements and accounting.
  Superseded writes do not disappear; only obsolete transient replacement is
  declined. Keep the existing single foreground notice and both row projections.

Production close unmounts Jobs, and a new mount has independent state. The
committed-close effect also handles a retained same-instance consumer. Preserve
the two-press confirmation and safe initial Cancel focus, status role/copy,
all controls and UX101 CSV-read/late-cancel behavior. No pending lock, per-job
notice collection, exported type, schema, authority, resource or provider change.
Data/Undo, consent/Stop boundaries and fixed budgets remain unchanged.

No reader migration or new case/fixture. Current held-write, late terminal and
row-reclassification assertions keep their meaning; declared source readers
and section maps remain outside the diff. Product scope is one file, 36
insertions and 10 deletions.

## Deferred acceptance

```sh
npm test -- src/ui/automation/jobs/AutomationJobsDialog.cancel.test.tsx src/ui/automation/jobs/AutomationJobsDialog.focus.test.tsx src/ui/automation/jobs/AutomationJobsDialog.test.ts
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun. At the authorized end:

1. Hold A's confirmed cancellation, confirm B, then fulfill or reject A after
   B's acknowledgement. Keep B's transient text and witness both durable calls.
2. Repeat for two attempts of the same job and A → B → A, with reverse settlement
   order. Only the newest exact attempt owns feedback; no ID-only shortcut.
3. Close/reopen the same mounted instance with confirmation or a held notice.
   Neither returns; late old settlement cannot recreate the transient notice.
   Fresh confirmation after reopening works, with its own token.
4. Refresh or reclassify a job while confirmation/write is pending. Keep its
   dialog-owned decision/notice and factual row status; preserve shared mutation
   health after an older request rejects. No authorized write is suppressed.
5. Retain current-attempt requested, recorded, late terminal, refused and rejected
   outcomes. Inspect native status speech, nested-dialog focus return, touch/
   keyboard operation and Strict effect/updater replay.

No tests, checks, builds, browser/server work, installs or gates ran. Native/
storage/React scheduling, typing/source/docs and combined fixed-budget fit
remain unverified. Keep qualified main unchanged until one authorized shared
gate passes on the combined frozen tree with the qualified runtime and limits.

## Outcome and continuation

The one-file feedback correction is written; all four independent actual-source
reviews are CLEAR, with no correction, reader migration or design deviation.
UX43–111 remain local/unqualified.

The retained earlier-series review affordance receives architecture/adversarial
design review next. It will disable only an exact retained live series while
the selected child is busy, with the existing busy explanation. Current and
saved review navigation, Stop and Return retain their own availability.

Jobs recovery remains a distinct engine candidate. Architecture and adversarial
design review refine UX109's plan before implementation, with product review
continuing:

- Dialog latest-request/open-lifetime ownership must span both exact reads,
  navigation, enqueue and close. A newer failed/blocked request still retires A.
- Existing dispatch helpers live in JobsDialog, so two-file ownership can remain
  JobsDialog plus Workspace; bridge/storage/locator contracts stay unchanged.
  Add an optional currentness callback at those helper boundaries. Guard before
  focus and after its synchronous listeners, before enqueue and after its mounted
  listener before the compatibility event, then before dialog close.
- Workspace uses one recovery/foreground predicate across checkpoint hydration,
  parked-goal lookup and deferred focus. Include exact document/goal/mailbox
  entry identity, effect lifetime, preparation and run/Instant/Autopilot/procedure
  admission. Run's digest reads precede controller acquisition, so accepted
  admission needs a private synchronous occupancy token with exact cleanup.
- Rebase only hydration's own changed fields. setComposerOccupied(false) can
  synchronously let the brief pump publish a FOREIGN goal-mailbox entry; keep
  captured mailbox identity across that notification and retire goal/focus when
  replaced. After publishing the parked goal, require its exact created entry
  to remain present before reporting/focusing success. Sequence numbers can
  repeat after consumption and cannot prove identity.
- Preserve independent host digest reread, authorityGranted:false, redaction,
  empty accepted-mutation ledger, resource accounting and ordinary source/
  consent/Stop fences. Use the existing guarded focus thunk.

Actual recovery implementation and meaningful A/B/read/focus/brief-pump/Strict/
foreground admission witnesses remain unwritten/unrun. UX109's other queued
precise Fresh refusal and automatic-invalidation recovery remain separate.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
1f07b6f9d9d2360d164a51187e9ee41dc913ce56c1162e95cc6beda70b6e91e1
(JobsDialog and CHANGELOG only). This is bookkeeping, not qualification.
Commit hooks are bypassed under the testing deferral; no main integration,
publication or executable acceptance is implied.

## Continuation note (2026-10-01)

UX112 writes the retained busy-series review affordance. Further independent
recovery design finds that bridge-unchanged ownership is insufficient for
queued A superseded by failed B before lazy mount, and for delivered A with
held hydration. The refined private bridge owner and product feedback/readiness
requirements are recorded in UX112; recovery is not yet implemented or qualified.
