# UX126 — Jobs Explicit Acknowledgements

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux125-jobs-recovery-focus-ownership.md. Baseline: locally committed UX125 at
084f7818 in codex/agent-engine-ux. Qualified main stays b2ddd3c1. Date: 2026-10-01.
One builder owns two products and one necessary existing reader migration,
then returns ownership to root. Independent GPT-6.1 Sol durable-state,
architecture, product/accessibility and adversarial source designs are GO.
All executable acceptance stays deferred under “also dont test until end”.

## Evidence and bounded goal

automationJobResumeHandoff freezes “Job is Queued/Running” from the returned
record for a two-second dialog announcement. The coordinator can immediately
claim or settle that job, so the announcement can disagree with current row
narration. The returned record remains the correct routing source.

Shortening that sentence to “Resume saved.” would expand the existing identical
string coalescing: a second explicit acknowledgement can bail out of string
state and fail to restart the current timer. The planning receipt already uses
private event identity, but its retained record differs from dialog feedback
which clears after two seconds.

Use historical Resume acknowledgement and distinct private explicit events in
the existing stable polite region, while keeping current row status narration.

## Suggested implementation and ownership

Falsify each seam before editing; record deviations here. Own only
src/ui/automation/jobs/AutomationJobsDialog.tsx,
src/ui/automation/jobs/automationJobsCopy.ts and necessary existing
src/ui/automation/jobs/AutomationJobsDialog.test.ts copy-reader migration.
Preserve the preceding UX125 delta and its reader; no new cases/fixtures.

1. Replace nullable dialog string state with a private readonly { id, text }
   event or null. Add one monotonically increasing ref local to the mounted
   dialog, and a stable announceDialog(text) helper. Allocate ID in the explicit
   helper before setting state, outside React functional updaters. Ordinary
   null clears do not reset the sequence.
2. Migrate exactly the four existing non-null setters: exact unverified,
   exact missing, Review acknowledgement and Resume handoff. Keep all current
   guards, one-use consumption, destination prerequisites and focus scheduling.
   Add the stable helper to the three affected effect dependency lists. Keep
   health recovery dependencies and background row narration untouched.
3. Preserve the 2000ms duration, effect cleanup and null clears. The timeout
   captures its event object and clears only that exact object. New identical
   text has a new event identity and restarts that duration; an obsolete timer
   cannot clear the successor.
4. Preserve the existing outer polite sr-only div, mounted and unkeyed. Render
   only the explicit event as an inner span keyed by its ID. Keep the existing
   loading/error/count fallback. Do not add another live role, focus transfer
   or event queue.
5. Put “Resume saved.” in the copy module and use that constant in the existing
   handoff helper. Preserve destination/jobId derived from returned status.
   Migrate the two existing helper announcement expectations to import the
   constant; refine the first title to attribute returned status to routing.
   Preserve its destination/jobId and other assertions. No new assertions.

No durable state, schema/backfill, row controls, provider consent, execution
authority, data/Undo, Stop, resource accounting or fixed-limit change. Existing
Review/Resume producer lifetime remains separate from event identity. This is
bounded feedback correction within the existing dialog seam.

## Limits

Event identity establishes a React/DOM replacement, not guaranteed repeated
speech. Assistive technology can coalesce polite announcements, and several
batched events can commit only the newest event. This remains a single slot,
not a queue; its timer does not measure speech completion. IDs order published
feedback, not request currentness or stale async producer suppression.
Production close unmounts Jobs; same-instance controlled close retains its
existing clear branch. Do not claim cross-instance feedback ownership.

## Deferred acceptance

```sh
npm test -- src/ui/automation/jobs/AutomationJobsDialog.test.ts src/ui/automation/jobs/AutomationJobsDialog.focus.test.tsx src/ui/automation/jobs/AutomationJobsDialog.cancel.test.tsx
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun until authorized end acceptance:

- Identical explicit acknowledgements inside the window replace the inner
  event node while retaining the outer region and restart duration.
- An old timeout cannot clear a newer event, including identical text;
  sequence remains distinct across ordinary clears.
- Repeated unverified recomputation stays once per request; current Review/
  Resume focus, exact routing and current row narration remain intact.
- Controlled close/reopen, unmount/Strict, native speech ordering/coalescing,
  typing/dependencies, source/docs and combined fixed fit remain unqualified.

No tests, quick/type/lint/docs/source checks, builds, browser/server work,
installs or gates now. Main stays unchanged until one authorized shared gate
passes on the frozen combined tree. Source-only rollback; no data migration.

## Outcome

One builder implements two products and the necessary existing copy-reader
migration, then returns ownership to root. The three-file delta adds 39 lines
and removes 22. Four explicit producers, three stable-helper dependencies,
captured event timeout and keyed child preserve existing guards/fallback/focus;
the two helper expectations import copy and retain routing/jobId assertions.
Final independent GPT-6.1 Sol architecture, adversarial, product/accessibility
and reader actual-source reviews are CLEAR; no required correction or additional
migration. No new cases/fixtures/assertions and no executable qualification.
UX43–126 remain local/unqualified and main unchanged.

## Continuation

Engine discovery, architecture and adversarial design are GO for the next
reviewed-preparation slice in Workspace only: capture the originating exact
pending Mark record, carry it through a private Prepare helper/preview option,
and retire only after existing synchronous capture refusals before accepted
capture. Public Prepare stays zero-argument because native onClick passes it
directly. Both delayed creative-session fallbacks must carry their original
record, including explicit null, rather than reading a newer Mark at settlement.
Automatic captures stay unset. Keep the slot/busy lifetime until Mark finally.
Task, Instant, goal edits, ordinary Run, successful creative-session admission
and already-open pauses remain separate; no Workspace change in UX126.
UX127 implements the reviewed path with final independent actual-source
clearance; held and native acceptance remain deferred.

Full Context recovery needs a dedicated surviving-session projection and a
shared narrow admission/reset lease. Source synthesis now proposes retaining
historical recovery provenance through installed-but-storage-pending and
clearing it only at exact successful completion after IDB plus local publication.
This refines the prior host-ack projection boundary for stable, truthful UI;
the lease already prevents the authority race. It is a proposed design choice,
not a proven defect in the unimplemented early-clear alternative. Renewed
adversarial/product review is required before writing that contract. Narrow
shared contention covers positive Include and both Fresh paths; other local
saved-record writes/captures retain their own snapshot.busy exclusions. No
Context products changed here.

## Local commit receipt

Staged products/reader/changelog binary-diff SHA-256:
33fb89b830fa07c92e79c4f77c04cf63fe9860b977bbaad0145dcff2f0cf8a10
(JobsDialog, copy, existing helper reader and CHANGELOG only). This is
bookkeeping, not qualification. Hooks are bypassed under the owner's testing
deferral; no main integration, publication or executable acceptance is implied.
