# UX159 — Saved Activity Failure Status

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux151-activity-pending-decisions.md and ux130-activity-review-focus.md.
Date: 2026-10-01. Engine baseline f1245964; primary main b2ddd3c1 stays fixed.
Owner says “also dont test until end”; this resumed round remains local.

## Evidence and goal

projectSavedSeriesManifestTargets retains a checked refused publication as
save-refused and a refused restore as put-back-refused (seriesView.ts:106–107).
countSeriesTargets includes those known failures in attention (:38).
projectSavedSeriesReviews maps attention to Needs a decision
(activityProjection.ts:163), while its exact saved review is inert. Live series
Activity already uses Could not complete for known failure (:108).

Use the existing COPY.failed for saved known failed/save-refused/put-back-refused
targets, keeping unknown precedence and genuine decision presentation. No runtime
reproduction or affected owner record is established; the persisted fact and
projection sequence are source evidence.

## Ownership and suggested design

One builder owns only
src/ui/automation/agentRun/creative/partner/activity/activityProjection.ts in the
attached agent-intake-clarity checkout, on a new codex/ux159-saved-activity branch
from root's committed pre-edit records. Preserve the previous UX156 branch.
UX158 has a separate sole writer in engine. Root owns records/commits and serial
integration after each writer returns; other specialists remain read-only.

Suggested design: in the grouped saved-series card status expression, immediately
after unknown, add targets.some with the exact three known failure statuses and
COPY.failed before counts.attention. Keep counts, details, partial warnings,
sections, ordering, grouping, timestamps, IDs/keys, exact inert review target,
progress, snapshot/Stop capabilities and standalone restore-card precedence.
Mixed known failure + real decision keeps individual target facts visible; the
group label summarizes the failure, as the live series label already does.
Unknown still dominates any known failure. Success/Put Back/unchanged, genuine
decision-only, unavailable and ready draft paths retain their labels.

No copy constant, storage/runtime/host/Card/Panel, consent/provider/Stop/Undo,
schema/backfill, pixel/resource accounting, authority or fixed-limit change.
Do not offer retry/approval from the saved card, or treat a draft as a saved result.
Keep UX130 review-focus ownership untouched. No new modules/exports/loaders.

Falsify each factual claim; record dated deviations here before relying on them.
Independent architecture/adversarial/matching UX designs must be GO. Inspect
existing consumers/readers and report any mandatory migration before changing one.
No new cases/assertions/fixtures during testing deferral.

Rollback reverts the projection branch only. Existing saved data remains unchanged
and readable; no repair/backfill or recovery of a refused operation is implied.

Architecture, adversarial and matching UX design reviews are GO for the exact
three statuses and unknown-first precedence. No mandatory reader migration.

## Deferred acceptance and report

At authorized end: `npm test -- src/ui/automation/agentRun/creative/partner/activity/activityProjection.test.ts`,
`npm run verify:quick`, and one shared frozen combined `npm run gate` plus repository
boot acceptance. Witness refused Keep and Put Back, preparation failed records,
reopen/exact inert review, mixed saved/failure/decision outcomes, unknown priority,
genuine decisions, successful Put Back/saved/unchanged/draft/unavailable, stable
counts/partial/grouping, native review focus and screen-reader status presentation.

No tests/quick checks/scanners/type/lint/docs/whitespace checks/build/browser/
server/smoke/installs/gates now. Typing/closure/emitted fit and runtime/native
acceptance remain unqualified. Report actual delta, necessary reader migration,
deviations/reviews and remaining limitations; keep main unchanged.

## Source outcome (2026-10-01)

Sole builder returns activityProjection.ts, +3/−1 against pre-edit 8a74d715.
Only the grouped saved-series status gains the exact known-failure predicate
after unknown. Architecture, adversarial and matching UX actual-source reviews
are CLEAR. Counts/partial/grouping/details and exact inert review/focus, live
projection and standalone restore remain unchanged. No design deviation or
mandatory reader migration; no new test material. All runtime/native/typing/
closure/emitted-fit and combined acceptance remain unrun. Root commits this
local slice before serial import; qualified main stays unchanged.

Isolated source 1b5d1f70 imports as a6dcc66f. Original/import product comparison
is empty. The import's CHANGELOG conflict retains both UX158 and UX159 entries;
no product conflict. Combined product freezes at 9614f55cb against f1245964.
Only root records follow; qualification remains deferred.
