# ADR 0203 — Draft ADR: a Look run whose tab closed continues in the next tab

- Status: accepted (decided in the wave 1 follow-ups of the project-screens round; recorded by lane pn2-auto-resume)
- Supersedes in part: the rule in `src/lib/automation/project/jobs/coordinator.ts` that interrupted records are
  never candidates and always wait for a person.

## Context

A saved-Look run (`project-method-v1`) of hundreds of photos stops when its tab closes or crashes. The next tab
that holds the execution lock interrupts it at once, and until now the run stayed Stopped until a person pressed
Resume, even when the ledger proved nothing was in flight.

## Decision

When `runNext` runs inside the execution lock and takes over a Look run leased to another owner, it resumes that
run itself (actor `automatic-recovery`) only if all hold:

1. the kind is the Look job kind; batch export, rollout and creative-series jobs are never auto-resumed (external
   effects or a live grant);
2. no pause or cancel was requested before the tab died;
3. the ledger is at a safe boundary (`resumeSafety === 'safe'`, no active photo);
4. attempts are below the policy cap;
5. at most two automatic resumes in a row that settled no photo, counted from the stored attempts and item
   end times so a reload does not reset it (a crash loop stops);
6. the host says every remaining photo exists and is readable with `queryPermission` alone; a permission prompt
   is never shown without a click.

Otherwise the run stays interrupted for a person, with an info event `Not continued after the tab closed: <code>`
(`uncertain-ledger`, `attempt-limit`, `no-progress`, `sources-need-access`, `control-pending`; read back with
`autoResumeRefusalFromMessage`). A resumed run records "Continued after the tab closed." once this tab claims it.
Expired-lease recovery without the lock is unchanged.

The control a run carried is read inside its recovery transaction (`recoverStaleRunningReporting`), and the resume
happens only while the run is the exact record recovery wrote (`resumeOrphanedRun`), so a Stop pressed just before
or just after recovery is kept.

## Consequences

- Work continues without a click only for a local Look run the person started; a Look job has no provider,
  export or publication port, so no paid call is reachable.
- The job database gains three small methods (`recoverStaleRunningReporting`, `resumeOrphanedRun`,
  `appendInterruptedRunNote`); no stored format changes.
