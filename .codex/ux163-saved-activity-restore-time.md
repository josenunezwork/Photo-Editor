# UX163 — Saved Activity Restore Time

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux159-saved-activity-failure-status.md and ux130-activity-review-focus.md.
Date: 2026-10-01. Engine heartbeat baseline 99509376; primary main b2ddd3c1
stays fixed. Owner says “also dont test until end”; this resumed round stays local.

## Evidence and bounded goal

projectSavedSeriesReviews at activityProjection.ts:139–146 processes metadata
by ascending outer updatedAt, but the restore branch retains only the recovered
payload. Saved target status uses that restore at seriesView.ts:104; the correlated
standalone card is suppressed at activityProjection.ts:173. Visible savedAt and
card.updatedAt at :160–161 retain only the earlier preparation/manifest/publication
group time; groupActivityCards at :124 sorts by that same time. A later exact Put
Back can therefore show an older update time/order despite its current restore
status. This is a reachable source sequence, not an owner record/runtime witness.

Use the observation time of exactly the restore selected for each displayed
target. Preserve status, counts, inert review and every correlation boundary.

## Ownership and constraints

One sole builder owns only these two isolated intake-checkout products:

1. src/ui/automation/agentRun/creative/partner/activity/activityProjection.ts
2. src/ui/automation/agentRun/creative/partner/series/seriesView.ts

Root creates codex/ux163-saved-activity-time from the committed pre-edit engine
spec, preserving the prior UX162 branch. Root owns all docs/commits/imports after
explicit writer return. UX164 has a separate engine-only writer after its own
design/spec clearance. Other specialists remain read-only; serial integration.

1. Keep the existing record sort and restores array order/first-match behavior.
   Recovery parses fresh objects; key metadata time by the returned recovered
   object, not raw payload, operationId or a looser identity.
2. Export/reuse correlatedSeriesPutBack with its body and callers unchanged.
   Preserve committed target/source admission and exact job/project/incarnation/
   manifest/document/publication/version/head/version-tile/revision/savedAt rules.
3. Only the helper's returned restore for displayed manifest.targets contributes
   time. Groups without a journal keep their existing time; older restores cannot
   move a group backward. Unknown/refused statuses retain their factual times.
4. Standalone suppression uses weaker jobId+digest matching; keep it and orphan
   timestamps outside this slice. Never use that test to admit grouped time.
5. No copy/control, key/review/section/progress/count/partial/status, snapshot or
   capability changes. Preserve UX159 unknown/failure precedence and UX130 focus
   identity. No React hook/state, loader/module/dependency edge, persisted schema/
   backfill, pixel/Undo, consent/Stop/provider/resource or fixed-limit change.
6. No new cases/assertions/fixtures or reader edits. Report any mandatory existing
   reader migration before widening ownership. No executable checks or --check.

## Suggested design — falsify and report deviations

Export the existing correlatedSeriesPutBack function; do not rewrite its predicate.
Activity already imports seriesView, so reuse that existing edge.

Add one projection-local Map<SeriesPutBackJournalV1, number>. After recovery
returns a valid restore, append that exact object to the existing array and
associate it with the enclosing record.updatedAt. Retain the same input ordering.
The recovery parser creates fresh parsed objects (seriesPutBack.ts:31–45, :63–65).

For a group with a publication journal, iterate displayed manifest.targets with
the same journal and restores array used by projectSavedSeriesManifestTargets.
Starting at group.updatedAt, include only the mapped timestamp of the exact
restore returned by correlatedSeriesPutBack. The journal's embedded complete
manifest is already the selected display manifest. Use the resulting maximum
for both COPY.savedAt(new Date(updatedAt).toLocaleString()) and card.updatedAt.
No timestamp serves as proof of success; existing target projection stays exact.

Architecture, adversarial and matching UX source designs are GO. Obtain final
spec confirmation before assignment and actual-source reviews after return.
Record dated deviations here if any source claim fails. Rollback removes only
projection metadata retention and helper export; durable data stays unchanged.

Final spec confirmations are GO from architecture, adversarial and matching UX
roles. No source-design correction or mandatory reader migration identified.

## Readers and deferred acceptance

No mandatory reader migration identified: activityProjection.test.ts:53–88
recovered uncertainty/manifest/orphan, :90–98 partitioning/input immutability;
seriesView.test.ts:63–82 exact correlation/refused/uncertain facts. The current
restore projection case gives journal and restore equal outer timestamps, so it
does not witness the distinct-time defect. Preserve its meaning unchanged.

At owner-authorized end: npm test -- src/ui/automation/agentRun/creative/partner/activity/activityProjection.test.ts
src/ui/automation/agentRun/creative/partner/series/seriesView.test.ts;
npm run verify:quick, one frozen combined npm run gate and repository boot
acceptance. Witness distinct Keep/restore times, multi-target maximums, later
identity mismatches, duplicate first-match/order/ties, refused/uncertain recovery,
older times, reopen/exact review and orphan behavior. Native focused Open Review
reorder, reading order and speech remain unwitnessed; stable keys prove none of
that. Add no automatic focus or action. All typing/closure/emitted fit is deferred.

Defer every test/quick check/scanner/type/lint/docs/whitespace check/build/browser/
server/smoke/install/landing gate. No qualification now; no new test material.
The prior UX161 accidental mechanical check stays documented in that round and
must not recur. Report actual delta, helper preservation, map/edge cost, reviews,
deviations/readers and remaining limits. Local commits only; main unchanged.

## Source outcome (2026-10-01)

Sole isolated writer returns two products +16/−5 against pre-edit 2cda554c.
Architecture, adversarial/readers and matching UX actual source reviews are
CLEAR. The helper gains export only; its exact body/callers/find stay unchanged.
One local map shares the existing recovered objects and holds one numeric outer
time each; one extra correlation pass over displayed manifest targets expires
with the projection. Existing module edge, statuses/counts/keys/inert review and
standalone handling remain intact. No deviation or mandatory reader migration,
new test material or resource/authority/budget change. Distinct-time/first-match/
reopen/native reorder/typing/emitted-fit and combined acceptance remain unrun.
Root records/commits after explicit return, then serially imports locally.

## Combined source receipt (2026-10-01)

Pre-edit 2cda554c → source/import f8570946 (same SHA in both checkouts).
UX164 ee447cd4 freezes the combined engine against heartbeat baseline 99509376:
three products +214/−38, consisting of UX163 +16/−5 and UX164 +198/−33.
Independent combined architecture review is CLEAR; both UX163 products remain
identical to the isolated/import commit. No further reader migration or new
test material. Only records follow this freeze. Source review provides no
runtime/native/typing/closure/emitted-fit or landing-gate qualification; every
listed acceptance remains unrun. Qualified primary main stays unchanged locally.
