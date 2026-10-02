# UX174 — Current Region Mark Presentation

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux171-ended-ask-draft-binding.md. Date: 2026-10-01.
Engine discovery baseline 8355b0fab; indexed predecessor f93dd321; main b2ddd3c1.
Owner defers all executable checks and new acceptance material until the end.
This resumed round remains local; qualified main stays fixed.

## Evidence and bounded goal

Ask's Host starts mark A and requests canvas presentation. The mounted Open Ask
control returns to review without cancelling A. RegionReviewPanel permits Mark
Area in marking as well as reviewing, so the person can start B for the same
review/decision. The canvas session aborts A before installing B; the real pointer
producer resolves A with null and markRegion returns false. A's fulfilled Host
callback ignores that result and passes the same live-session and decision checks,
then requestReview clears B's newer canvas presentation while B remains armed.

The original catch-after-End hypothesis is NO-GO: the production pointer request
resolves cancellation, and no ordinary held rejection route was found. A catch-only
change misses the demonstrated fulfilled-false route. An accepted-result-only
guard also fails the intended current cancellation/invalid-geometry return to
review. Give each marking gesture exact private presentation ownership instead.
This is source-backed chronology, without a held native gesture witness.

## Sole ownership and contract

One worker owns only src/ui/automation/agentRun/creative/partner/host/
CreativePartnerWorkspaceHost.tsx in the isolated attached checkout on a fresh
codex/ branch from the indexed combined engine state. Engine and isolated writers
have different checkout ownership; root records/commits/imports only after explicit
return. Final indexed architecture, adversarial/readers and matching UX GO precedes
assignment. Independent actual-source reviews follow return, then serial integration.

1. Add one private ref for the current mark presentation owner. Mint a fresh opaque
   owner after capturing a nonnull live session and before requesting peek or
   calling live.markRegion. B retires A before B synchronously aborts it.
2. Both fulfillment and catch require exact owner identity, mounted.current, the
   same captured live session and the current captured decision ID. Consume the
   matching owner before failure/review presentation. Obsolete completion is quiet.
3. Preserve current fulfillment for true and false: valid geometry, invalid geometry
   and native cancellation return to review. Do not gate on acceptance truthiness.
   Current catch retains COPY.actionFailed and review; no new failure route is claimed.
4. Keep native abort, region acceptance/refinement/cancellation, decision clearing,
   Stop, End/disposal and UX171 word retirement. Preserve existing controls, focus,
   subscriptions, review proof, mask resources, Undo and provider/consent fences.
5. No public API, imports, copy, state, subscription, queue, module, storage, native
   resource allocation/accounting, pixel mutation or fixed bundle limit changes.
6. No tests/checks/scanners/diff --check/type/lint/docs/build/browser/server/smoke/
   installs/gates or new cases/assertions/fixtures. Report a mandatory existing reader
   migration or falsified premise before widening. Record dated DEVIATION before
   relying on corrective changes.

## Readers, cost and rollback

Independent architecture, adversarial/readers and matching UX design are GO.
Current Host fixtures do not create region reviews; RegionReviewPanel readers omit
onMark. Existing composer, safe-exit, refusal, region cancellation and acceptance
contracts remain applicable. No mandatory existing reader migration is identified.

Cost is one private ref, at most one retained owner, one small opaque object per
gesture and a bounded settlement predicate. No subscription/render state or native
resource is added. Rollback removes that presentation ownership without data repair.

## Deferred acceptance and required result

At owner-authorized end, review the existing Host, RegionReviewPanel, pointer and
region-controller readers, appropriate repository quick checks, one shared combined
tree gate and boot acceptance. Required witnesses remain unwritten/unrun:

- Held native A → Open Ask → Mark Area B → cancelled A settles: B retains canvas
  presentation until its own settlement, with no obsolete failure publication.
- Current accepted mark, invalid geometry and native cancellation return to review.
- Replaced true/false replies, decision retirement, End, Stop and unmount retain
  exact native retirement and consent behavior; current failures remain factual.
- Focus/speech and pointer/keyboard behavior, typing, closure and fixed emitted fit.

Report exact delta, ownership/reader evidence, independent actual-source reviews,
deviations and all unrun limits. Source clearance does not qualify runtime or landing.

## Implementation receipt — 2026-10-01

Final indexed 2823e389 receives architecture/adversarial/readers/matching UX GO.
The sole GPT-6.1 Sol worker uses the clean combined indexed 144245d2 on the fresh
isolated branch and explicitly returns Host +14/−2. Root reads the complete diff.
One private ref and fresh captured owner/decision precede peek/native entry. Both
callbacks share exact currentness, consume ownership before presentation and keep
current true/false returns; only obsolete presentation becomes quiet.

Independent architecture, adversarial/readers and matching UX actual-source CLEAR
find no correction or mandatory reader migration. Lifecycle/native/resources and
UX171 remain unchanged. Actual cost includes one predicate closure per invocation,
with at most one latest owner held in the ref, and no new queue/subscription/state.
CHANGELOG records the behavior. Root records/commits after return, then awaits
engine writer return before serial import. No tests/checks/hooks or new acceptance
material run; held timing/current/retired/native/typing/closure/fit/end acceptance
remains unrun. Source clearance stays local; main remains fixed.

## Local combined checkpoint — 2026-10-01

Isolated source 0e5c0dd02c6dac68408fcb2162c5dc74a96910de imports serially as
e19a8f53cc91dde49168f1c56873f8c357e99658 after both writers return and their
actual-source reviews. Root resolves a PLAN-only conflict, preserving all receipts
and dated closed markers. No product correction; scoped Host comparison is empty.

One independent combined architecture/source review is CLEAR: three products
+23/−3 versus 8355b0fab, including this +14/−2; six records and no reader/test/
script/config/package changes. No new import/schema/public/native authority or
resource/budget change. The separate read-only inventory confirms Host fixtures
have no region review and panel readers omit onMark: overlapping A/B/current false/
retirement/native focus/speech/typing/closure/fit/end qualification remains unwritten/
unrun. Source clearance is local; qualified main stays fixed.
