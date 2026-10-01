# UX167 — Closed Series Comparison Feedback

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux104-series-stop-request-ownership.md and ux112-retained-series-review-availability.md.
Date: 2026-10-01. Heartbeat baseline c6e56e26; primary main b2ddd3c1 stays fixed.
Owner says “also dont test until end”; this round remains local and all executable
acceptance and new test material are deferred.

## Evidence and bounded goal

Mounted Series Activity Open Review calls showReview (SeriesWorkspace.tsx:72).
Compare Source and Draft sets inspectedId and emits before awaiting inspectSource
(seriesReviewController.ts:220–226). The comparison mounts an enabled Close
Comparison (:103–111) while the read is pending. Close clears the inspection,
advances inspectionEpoch and aborts native work (creativePartnerSeriesRuntime.ts:120).
Native aborted guards can return cancelled (seriesNativeHost.ts:145).

inspectSource (:174–192) guards successful preview adoption with ownedEpoch,
but missing-source/native-refusal/missing-preview/catch feedback is unguarded.
A closed comparison can publish obsolete refusal through retained review
view.message. This is production source reachability, without runtime reproduction
or an affected owner record. Suppress that obsolete inspection feedback while
preserving current refusals, successful token ownership and settlement.

## Ownership and constraints

One sole isolated builder owns exactly
src/automationRuntime/creativePartnerSeriesRuntime.ts. Root creates a new
codex/ux167-closed-series-comparison branch in the attached intake checkout from
committed combined pre-edit records, preserving its UX165 branch. UX168 has a
distinct sole engine writer and two Context products. Neither edits the other's
checkout. Root owns records/commits/imports after explicit return, with serial
integration and commit hooks bypassed for the owner's testing deferral.

1. Scope the change to inspectSource. Reuse !disposed && ownedEpoch ===
   inspectionEpoch; add no state/epoch/ref/public API or import edge.
2. After held project/incarnation metadata reads, recheck currentness before
   needs-source feedback or additional native inspection. Retired work returns false.
3. Gate native refusal/missing-preview and caught-exception feedback with the same
   currentness. Preserve genuine current failures, including current cancelled.
4. Preserve late successful preview-token release. Do not return before examining
   a successful native result whose token needs release. Preserve exact successful
   adoption and source proof; no preview survives epoch/disposal retirement.
5. Preserve unconditional inspectionRunning=false and busy=false in finally.
   Busy remains held until this invocation settles, so cleanup cannot release a
   successor inspection. Keep synchronous admission and invalid-input behavior.
6. Do not include stopped in this predicate or blanket-suppress cancelled: Stop
   does not advance inspectionEpoch and its current cancellation feedback remains.
   Close changes the epoch; plain Activity navigation deliberately retains runtime.
7. No shared refuse/timer/abort protocol/controller/UI/copy/preparation/publication/
   persistence/source-proof/resource-accounting/consent/Stop/Undo/limit changes.
   No path move, dependency, new authority or lowered bundle gate.
8. No tests/quick checks/scanners/diff --check/type/lint/docs/build/browser/server/
   smoke/install/landing gate. No new cases/assertions/fixtures. Report mandatory
   existing reader migration or falsified premise before widening ownership.

## Suggested design — falsify before editing

Use a local predicate captured after ownedEpoch allocation or direct equivalent
guards. Recheck after both metadata reads and before head refusal/native admission.
For native refused or missing-preview outcomes, return existing refuse only while
current; otherwise false. Keep the subsequent successful-result branch's existing
late-token release. Catch likewise publishes proof-unavailable only while current.
No broad formatting or helper refactor is required.

Architecture, adversarial/readers and matching UX design are GO. Final indexed
confirmation precedes assignment; independent actual-source review follows return.
Record factual/design deviations as dated DEVIATION blocks here before relying
on them. Rollback changes presentation suppression only, with no data backfill.

## Readers, cost and deferred acceptance

No mandatory migration identified: creativePartnerSeriesRuntime.test.ts current
invalid-input/inspection/Close/resource readers, seriesReviewController readers
and SeriesWorkspace comparison readers retain their meanings. The runtime path
pin in scripts/chunk-policy.ts:96 stays unchanged. No new source-reader material.

Cost is a local predicate/guard branches in an existing async invocation, with
no durable cost or new module/loader. Closure/emitted fit remain unmeasured.
This does not claim cancellation of held metadata reads, native cancellation
latency, continuous foreground ownership or a general feedback queue.

At the owner-authorized end: npm test -- src/automationRuntime/creativePartnerSeriesRuntime.test.ts
and appropriate existing Series controller/Workspace readers; repository
verify:quick and one frozen combined npm run gate plus repository boot acceptance.
Witness Close during project/incarnation/native waits, cancelled/refused/missing
preview/rejected reads, current failures, positive inspection, explicit Stop,
late successful-token release and unchanged finally/busy/source proof. Native
focus/speech, storage/GPU timing, typing/closure and emitted fit remain unrun.

Report actual delta/guard placement, resource-release/Stop distinction, reader
necessity, independent reviews/deviations and all unrun acceptance. Keep main fixed.

## Implementation receipt — 2026-10-01

Combined indexed pre-edit records: 433570d76885834c81a207c3e7d361946b7205fa.
Sole isolated builder returned ownership before root records or commits.
Actual product delta is one existing runtime file, +4/−2, confined to inspectSource:
the post-metadata guard precedes head refusal/native admission; native failure and
catch feedback require the exact live inspection epoch. The existing late
successful-token release, exact preview adoption and unconditional finally remain.
No stopped predicate was added, preserving current Stop cancellation feedback.

Independent architecture, adversarial/readers and matching UX actual-source reviews
all returned CLEAR. Root read the complete scoped product diff. No design deviation,
mandatory reader migration, import, state, public contract, storage or resource
protocol change was identified. No reader/test/script/package/config files changed.
CHANGELOG records the visible Close Comparison correction.

Only source/document and ordinary Git metadata reads ran in this heartbeat. All
named behavioral/native/typing/closure/emitted-fit/end-gate acceptance remains
unrun under the owner's deferral. This is source clearance, without qualification.
Held metadata reads still settle; no native cancellation-latency claim is made.
Integration awaits explicit engine writer return and remains local.

## Serial integration receipt — 2026-10-01

Isolated ea02fdb476522e2c9d755e207c258d503c80df74 imports to engine
708aa310572c44ed363145730ddd6500cc32c396 after both writers explicitly return.
No integration conflict or product correction. Frozen combined source
17605c4e2d08b2d6a34c996c8142326ce858b681 receives independent architecture/source
CLEAR: four products +281/−33 against heartbeat c6e56e26, including this +4/−2.
Scoped isolated/import source comparison is empty. Records follow source freeze;
all behavioral/native/typing/closure/emitted-fit/end-gate acceptance remains unrun.
Primary main stays fixed; no push or main integration.
