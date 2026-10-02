# UX182 — Circle It Apply Revocation

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
cr7-circle-it.md.
Date: 2026-10-01. Baseline clean engine 46eb06e9; main b2ddd3c1 stays fixed.
All executable acceptance and new test material are owner-deferred until the end.

## Evidence and goal

Mounted exact Circle It review offers Apply, Cancel, Back and Escape, including
phone peek. Apply's existing three-stage executor accepts signal/assertActive but
Workspace forwards neither. Stage 1 consumes its capability before native gate
wait, removing it from the live set. A peer same-origin native File/Open holds the
shared lock through awaited project import. Cancel revokes live tokens but cannot
retire that consumed predecessor; later publication/successor stages can continue.
Old completion also blindly clears review, writes notice/timeline and finishes.
This source-supported native chronology is unrun. Architecture, adversarial/readers
and matching UX design are GO for Workspace ownership using existing executor inputs.

## Ownership and suggested contract

One sole engine writer owns only AgentRunWorkspace.tsx's Circle It owner/lifecycle/
Apply seams. UX179's distinct flush change shares that sole writer. Root owns records/
commits after explicit return. Final indexed three-role GO precedes source; independent
actual-source reviews precede serial integration. No executor/capability/API redesign.

1. Replace Boolean Apply fence with one private exact owner containing captured
   preparation, fresh AbortController and monotonic receiptRetired flag. Claim it
   synchronously before mint/callback work. Keep slot until exact owning finally.
   Declare stable retire/clear helpers beside early refs before callbacks using them.
2. Pass existing executor signal and assertActive requiring committed Circle It lifetime,
   exact occupied owner, unaborted controller, exact current preparation and live
   documentReplacementEpoch equal to preparation.canvasGeneration. Check live epoch
   synchronously and subscribe only to genuine epoch replacement for prompt retirement.
3. Cancel/Back/Escape abort before clearing review/revoking live tokens, retaining
   factual receipt eligibility. Stop/Clear, teardown, genuine replacement, accepted
   new run/recovery/goal/source scope, and new review monotonically retire receipt
   BEFORE abort/clear/publication. Respect source invalidation's captured-live-run
   early return. Inspect every actual admission hook before relying on it.
4. Do not retire unconditionally in clearRunForDocumentChange or compare original
   Document, checkpoint/provider generation, run ID, stage or stopRequested. Circle
   It's own checked stage 1 replaces Document identity and can retire those run refs.
   Native checked commands preserve documentReplacementEpoch; replacement increments it.
5. Current execution results retain existing complete/refused/partial presentation.
   Explicitly cancelled exact owner with receipt not retired, mounted same replacement
   epoch and completedStages>0 may publish ONLY existing completed-count/Undo notice.
   It must not clear another review, publish applied, append completion timeline or
   change stage. Zero-work cancelled or stronger-retired completion stays quiet.
6. Finally clears only exact owning slot, allowing native cleanup to finish. Already
   published History/checkpoints remain real and undoable. A successor may be minted
   while a published predecessor settles; next inactive stage revokes it before dispatch.
   Guarantee no subsequent dispatch/publication after inactivity, without rollback claims.
7. Preserve capability/executor/gate/store APIs, strip props/copy, provider/consent,
   resource/checkpoint cleanup, budgets/accounting and limits. No stored migration,
   generic authority or new command. Pre-gate clone/mask allocation remains possible;
   cancellation promises queued-publication prevention, not zero transient allocation.
8. No tests/checks/scanners/diff-check/type/lint/docs/build/browser/server/install/
   gates or new cases/assertions/fixtures. Report falsification or mandatory migration
   BEFORE widening; dated DEVIATION precedes corrective reliance.

## Readers, cost, rollback and deferred acceptance

No mandatory existing strip/executor reader migration identified. Cost is one bounded
owner/controller/flag, stable helpers, an epoch subscription, existing-input wiring
and scoped retirement hooks in the existing lazy Workspace. Emitted byte cost is
unmeasured; fixed limits remain binding. Rollback removes Workspace wiring without
data repair; committed native History remains intact.

Native peer-lock Apply→Cancel/Back/Escape, zero-work quiet result, cancellation after
1/2/3 proven steps/count Undo receipt, stronger/newer scope silence, own-stage successor
preservation, GPU cleanup, three ordinary Undos, phone focus/speech, Stop/Clear,
replacement/same-object replacement, Strict teardown/replay, current success/refusal,
typing/closure/fixed emitted fit and one shared frozen owner-authorized end gate remain
unwritten/unrun. Source review is local and cannot qualify cancellation behavior.

## Final indexed design review

Indexed 6d930ea9 receives architecture, adversarial/readers and matching UX GO.
No required correction or mandatory reader migration identified. Exact admission
hooks and truthful partial receipt allowance must be inspected before implementation
relies on them. All executable acceptance/new material remains deferred.

> **DEVIATION (implementation, 2026-10-01):** The sole writer's final inspection
> falsifies the assumed lifetime stability of the existing broad teardown effect:
> it depends on settleAutopilot, whose identity depends on injected historyStore
> and now. The frozen first pass adds retirement there and could abort a live Apply
> during dependency cleanup. Writer stops and explicitly returns ownership before
> correction. Root reads the complete +80/−14 Workspace diff and the dependency
> chain; no corrective reliance, acceptance or new test material occurs.

The bounded correction removes only the new retirement call/dependency from that
existing broad teardown. Extend the newly added replacement-epoch subscription
effect instead: retain its unsubscribe, then return cleanup that strongly retires
Circle It and unsubscribes. That effect depends only on retireCircleItReview,
whose two helpers have empty dependencies. This supplies actual lifetime/Strict
cleanup without a new effect or an injected-seam dependency; replacement notification
and synchronous native currentness remain exact. No other source behavior widens.
Independent indexed architecture/adversarial/matching UX clearance must precede
the sole writer's correction; actual-source reviews follow explicit return.
Cost adds one retained unsubscribe binding/cleanup closure inside the already
authorized subscription. Native Strict/lifetime/own-successor/partial receipt,
typing and emitted fit remain unrun; existing broad teardown behavior stays intact.

> **DEVIATION (implementation, 2026-10-01):** Independent adversarial and matching
> UX review reject the first cleanup-only correction: broad cleanup still sets
> shared mountedRef false when historyStore/now changes, while its reset effect
> depends on checkCompanion and excludes those seams. Circle It currentness and
> partial receipt eligibility still read that shared flag. Architecture's first
> cleanup-only GO is superseded. This is a supported injected-prop lifecycle path;
> no ordinary-shell prop change or native reproduction is claimed. Root reads the
> reset/dependency chain and records this before corrective reliance.

The revised bounded correction additionally gives Circle It one private lifetime
ref initialized false. In the same stable epoch subscription effect, setup sets
it true; cleanup sets it false BEFORE strong retirement and unsubscribe. Use only
this committed-lifetime ref in Circle It's execution and cancelled partial-receipt
predicates. Leave every shared mountedRef read/write, including UX179, exact.
Keep exact Apply occupancy, preparation, signal and live epoch fences; setup cannot
revive an aborted owner or retired receipt. No new effect/public API/native inputs/
resource lifetime widens. Additional cost is one boolean ref and its bounded
setup/cleanup/predicate accesses. Final indexed three-role GO must cover this full
revision before correction; actual-source reviews follow writer return. The injected
seam change/Strict lifetime witness remains unwritten/unrun alongside prior acceptance.

Final revised indexed fe92a44d receives architecture, adversarial/readers and
matching UX GO for the full committed-lifetime correction. These supersede the
cleanup-only architecture GO and two NO-GOs. No further correction or mandatory
migration is identified. Root's subsequent UX180 commit changes only its separately
cleared Jobs source/records; Workspace first pass remains frozen. The same sole
GPT-6.1 Sol writer may now apply only the revised correction and return ownership.

> **DEVIATION (implementation, 2026-10-01):** Final adversarial source audit finds
> the first pass omits accepted startAutopilot entry retirement. It passes its
> production/source/policy guards, claims admission, publishes preparing-output
> and awaits before later output replacement/exact-preview retirement. A real
> delayed companion probe can make auto route ready during captured local Circle
> review; source invalidation records that key but respects the live-run return.
> Own stage 1 can subsequently clear the run's identity without changing native
> replacement epoch. Existing pace/intake guards do not include Circle occupancy.
> This supports a newer Make It admission during old native wait or cancelled
> partial settlement, before output publication retires the old owner/receipt.
> Native chronology remains unrun. Root reads admission/Make It/intake guards and
> records the omission before corrective reliance; first actual architecture/UX
> CLEARs do not qualify this missing Autopilot boundary.

The bounded correction is one retireCircleItReview() call in startAutopilot
immediately AFTER its final livePolicy ready guard and BEFORE startedAt/run ID,
controller claim, state publication or first await. Refused entries remain exact.
This supplies the already-indexed accepted-new-task boundary, with no guard,
policy, authority, output preparation, API, resource or budget change. Root owns
the one-step correction after the writer's explicit return. Independent indexed
architecture/adversarial/matching UX GO must precede that call; final actual-source
confirmation covers this correction and supersedes incomplete hook clearance.
Cost is one existing stable helper call. The delayed probe/own-stage/held gate/new
Make It witness remains unwritten/unrun with all prior acceptance.

Indexed third correction 3ebae8ff receives architecture, adversarial/readers and
matching UX GO before root's one-line edit. Visible Stream Recheck Connection
is an additional real route to ready auto transport during captured Circle review.
The active native-wait route supports the omitted boundary; cancelled-partial
timing remains deferred. Other actual-source hunk clearances stand, with final
confirmation required for the new entry call. Root remains the sole writer.

## Final actual source checkpoint

The same GPT-6.1 Sol writer returns the corrected committed-lifetime first pass
at 628dc33e, +87/−14 combined with disjoint UX179. Root's sole one-step Autopilot
correction follows indexed three-role GO/record 5029da57 and adds only the entry
call. Final Workspace delta is +88/−14: UX179 +7/−1 and UX182 +81/−13. Root reads
the complete diff; independent architecture, adversarial/readers and matching UX
final actual-source reviews return CLEAR, superseding incomplete lifecycle/hook
dispositions. Both implementation deviations and the admission omission remain
recorded; no further correction or mandatory reader migration is identified.

Private false/setup-true lifetime and false-before-retirement cleanup stay in the
stable epoch subscription. Exact owner/preparation/signal/live epoch fences forward
existing native inputs. All accepted new-scope hooks retire before publication;
captured-source exclusion and own-stage successor preservation remain exact.
Cancelled confirmed steps may publish only count/Undo within surviving receipt
scope; strong/newer retirement stays quiet. Own finally releases occupancy after
native settlement. Shared mounted behavior, APIs, strip controls, canonical native
resources/checkpoints/History/Undo, authority/provider/accounting/limits stay intact.

Source completion is local only. Root commits the coherent Workspace slice with
mutation hooks bypassed; main stays b2ddd3c1. No tests/checks/scanners/type/lint/docs/
diff-check/build/browser/server/install/gates or new assertions/cases/fixtures.
All listed native cancellation/partial/resource/Undo/phone/replacement/injected-seam/
Strict/delayed-probe/current success-refusal, typing/closure/fixed emitted fit and
shared frozen owner-authorized end acceptance remain unwritten/unrun.
