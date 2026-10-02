# UX180 — Saved Job Retention Guidance

Read first: AGENTS.md, PLAN.md and docs/agents/spec-authoring.md.
Date: 2026-10-01. Baseline clean engine 46eb06e9; main b2ddd3c1 stays fixed.
All executable acceptance and new test material are owner-deferred until the end.

## Evidence and goal

Mounted queued batch Pause creates paused attention. Acknowledge preserves execution
facts, adds attentionReviewedAt and keeps that row operational in Saved. Canonical
garbageCollect includes every unpinned terminal OR acknowledged row, including
unfinished saved work, under the existing 90-day/500-record policy. It deletes job,
events, items and checkpoint atomically. Footer currently singles out terminal jobs
and pre-acknowledgment help omits this cleanup eligibility.

Pin is mounted for every readable row; canonical Pin/GC share the jobs transaction.
Pin first excludes the row; GC first makes later Pin missing without resurrection.
Advice belongs before acknowledgment and grants no grace period. DATA/canonical,
adversarial/readers, documentation/copy and matching UX exact-copy design are GO.
No cleanup policy change is authorized.

## Ownership and suggested contract

Root owns automationJobsCopy.ts and its two consumers in AutomationJobsDialog.tsx
only after the engine builder returns. Final indexed confirmations precede source;
independent actual-source review precedes coherent local commit/serial integration.

1. Add two static constants to existing automationJobsCopy.ts, importing through
   its existing sibling edge. Pre-Acknowledge help is exactly:
   “Clears this warning only; status, results, and artifacts do not change. Unpinned
   acknowledged jobs are eligible for normal local cleanup. Keep this job pinned
   before acknowledging to retain it beyond normal cleanup.”
2. Healthy runner-available footer is exactly: “The local job runner is available.
   Keep jobs pinned to retain them beyond normal local cleanup.” Preserve fatal,
   degraded and runner-unavailable branches, control placement/labels/pending gates,
   announcements, destinations, focus and every canonical operation.
3. Keep the original help sentence verbatim. Existing browser toContainText of that
   sentence remains valid; no reader edit or new assertion follows. A proposal
   replacing that sentence would need an existing-reader migration, outside this shape.
4. No policy/schema/API/state/read/transaction/authority/resource/accounting/limit
   change or data migration/backfill. Already pinned rows receive meaningful advice.
5. No tests/checks/scanners/diff-check/type/lint/docs/build/browser/server/install/
   gates or new cases/assertions/fixtures. Report falsification or mandatory migration
   before widening; dated DEVIATION precedes corrective reliance.

Cost is two static strings and two render substitutions through the existing import
edge. Rollback restores presentation without data repair. Native Pin/acknowledgment/
default cleanup ordering, current pinned/unpinned help, health precedence, wrapping,
speech/focus, typing/closure/fixed fit and one shared frozen end gate remain unrun.
No promise of post-cleanup recovery or preservation outside local storage is added.

## Final indexed design review

Indexed 6d930ea9 receives DATA/canonical, adversarial/readers and matching UX GO
for the exact retained-first-sentence shape. Documentation/copy design also agrees.
The replacement-only reader migration is withdrawn; no reader edit/new material.
Actual-source review follows root edit; all executable acceptance remains deferred.
Independent indexed architecture GO confirms the same two-product scope and
canonical cleanup/Pin ordering without a policy or lifecycle change.

## Actual source checkpoint

After the Workspace writer explicitly returns, root adds the two approved static
constants and imports/substitutes only the existing help and healthy available
footer. Full Jobs delta is +10/−3 across the two owned product files. Root reads
the complete scoped diff; independent architecture, DATA/canonical, adversarial/
readers and matching UX actual-source reviews return CLEAR without correction.
The original help sentence stays verbatim; other health branches, control gates,
canonical writes/transactions and all data policy remain exact. No mandatory
reader migration, implementation deviation, data repair or new acceptance material.

Local source completion only. Native ordering, current pinned/unpinned help,
wrapping/speech/focus, typing/closure/fixed emitted fit and shared end gate above
remain unwritten/unrun. Root commits this coherent slice with mutation hooks
bypassed; qualified main stays b2ddd3c1 and publication stays local.
