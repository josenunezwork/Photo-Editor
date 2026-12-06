# Draft ADR: a Look run whose tab closed continues in the next tab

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
5. fewer than two automatic resumes since the completed count last moved (a crash loop stops);
6. the host says every remaining photo exists and is readable with `queryPermission` alone; a permission prompt
   is never shown without a click.

Otherwise the run stays interrupted for a person and the refusal (`uncertain-ledger`, `attempt-limit`,
`no-progress`, `sources-need-access`, `control-pending`) is kept by the coordinator. A resumed run records the info
event "Continued after the tab closed." once this tab claims it. Expired-lease recovery without the lock is
unchanged.

## Consequences

- Work continues without a click only for a local Look run the person started; a Look job has no provider,
  export or publication port, so no paid call is reachable.
- The refusal is held in memory: the job database has no way to append an event to an unleased record. A durable
  refusal event needs a database API (owner of `database.ts`).
