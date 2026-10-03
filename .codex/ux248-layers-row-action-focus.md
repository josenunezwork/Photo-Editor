# UX248 — Layers Row Action Focus

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, corrected UX197 lifecycle.
Date 2026-10-02; baseline b88c4a3f. Root owns records/Git. Sole isolated Layers writer
owns LayersPanel.tsx and new sibling useLayerRowActionFocus.ts under src/ui/panels.
Astra/Sol Fast only. Tests/checks/build/browser/install/new material/gates deferred.

## Evidence and goal

Document search includes visibility and mask-enabled terms. A focused native eye
(ordinary/batch visibility or Alt/Option solo) or Shift-mask toggle can remove its
row from filtered results. Tabstop assignment does not move browser focus. Native
focus loss is source-inferred, not reproduced. Restore continuity to the next surviving
former row, otherwise previous, otherwise captured Filters, without changing selection.
Header lock, context-menu portal actions, rename and range-anchor redesign are excluded.

## Suggested ownership design

1. One nullable claim ref in a satellite captures exact focused button/row/layer,
   panel/list/Filters nodes and DOM document; model/revision/replacement epoch;
   query/color/former displayed order; selection/edit target and history; closed action
   kind/label, phase and observed post-document. Retain references, never pixel copies.
2. Install before the existing mutator. Pass native currentTarget through private row
   callbacks. Failed capture declines focus only; preserve mutation/announcement order.
   After normal return arm only the surviving claim with exactly one source-to-post
   document transition, revision +1, unchanged epoch/selection/filter and a NEW exact
   existing-label commandPublishedForDocument witness reachable in current history.
   No-op/refusal/substitution/multiple publications decline; rethrow errors unchanged.
3. One lifecycle layout effect owns one store subscription plus focusin, pointerdown,
   keydown, window blur and visibilitychange listeners. Permit source and one expected post-doc
   during execution; same-document history publication is not another mutation.
   Incompatible selection, epoch or document retirement is permanent for that claim.
4. New input/focus/claim, explicit filter updates, rename/context-menu entry, window
   loss, observed hidden document and unmount retire. Wrap current query/color/clear
   filter setters to retire before update so A→B→A cannot revive a claim.
5. A second no-dependency layout effect consumes once BEFORE eligibility. A pre-arm
   synchronous commit consumes and declines; outer return must not recreate it.
   Strict cleanup retires, setup cannot arm. Require exact post-doc/render/epoch,
   compatible selection/filter, detached source button+row and absent layer in view;
   connected destination/panel, same DOM document, foreground visible document,
   fresh null/body focus, visible non-hidden/non-inert/non-aria-hidden ancestry, and
   no OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR surface. Survivor handoff requires the same
   connected captured list. Exact empty rendered results may use captured Filters with
   detached captured list and null current list ref, because the empty branch unmounts
   the treegrid. Keep all other ownership/focus guards. Consume before preventScroll focus.
6. Choose nearest surviving row in captured displayed order, next before previous;
   otherwise same captured Filters control. No waiting/polling/frame or future retry.
   A surviving source row gets no handoff. Keep existing focusLayerRow/rename/navigation.

## Costs and limits

One ref, two stable callbacks (run/retire), two layout effects, six subscriptions with
cleanup, bounded claim allocation and short-lived old DOM/model/history/order refs.
O(n) survivor work/style reads only for an eligible claim. Seven semantic render ports:
model/query/color/displayed IDs and three node refs. Closed action/source/mutator are
invocation arguments. Report actual captures, not dependencies hidden in an options bag.
One sibling import; satellite uses React, existing store publication query, model types
and focus selector. No state tick, timer, pixel buffer, persistence/provider authority,
store/schema or command catalog changes. Pixels/Undo/selection/consent/Stop unchanged.
Fixed bundle/capture limits bind; formal/emitted costs remain unmeasured.

Preserve ordinary/batch/solo announcements, Shift-mask targets, search token semantics,
forced-expanded groups/empty recovery, roving navigation and UX197 rename readers.
LayersPanel.rowWidth.test.ts source locality/geometry must be inspected. No mandatory
reader migration initially known; existing manual remains accurate. Root may describe
handoff in existing keyboard/filter paragraph. Rollback removes focus plumbing only.

Indexed independent architecture/adversarial/UX GOs precede source grant. Record dated
DEVIATION before relying on falsified premise. Whole-checkout and file return precedes
frozen actual three-role SOURCE CLEAR, coherent hook-disabled commit, serial integration,
combined architecture and final records. Primary main b2ddd3c1 unchanged; no publication.
Deferred end acceptance: genuine keyboard/pointer/search removal, focus retention,
nearest survivor/emptyfallback, reentry, refusal, multi-command, stale-render, Strict,
window/visibility/portal loss, speech/zoom/native fit and shared frozen npm run gate
(typecheck/build/vitest/both Playwright suites/automation:check/
automation:artifacts:check/docs:check). No new test material now; no runtime claim.

> **DEVIATION (implementation, 2026-10-02): Indexed review finds LayersPanel's empty
> result branch unmounts its treegrid/list ref, contradicting an unconditional connected
> list requirement for Filters fallback. Separate exact-empty fallback eligibility from
> survivor-list eligibility. Architecture also finds keyboard input without focus/store
> change was not observed by the five subscriptions. Add document keydown retirement,
> pricing six subscriptions. Both corrections precede source grant; renewed GOs follow.**

> **DEVIATION (implementation, 2026-10-02): Actual source review finds the consuming
> layout effect reads13 bindings despite seven semantic inputs. Honor the satellite
> capture budget by moving its existing eligibility/destination body into an explicit
> argument-based module helper; keep claim drain in the effect before the helper call.
> This changes the seam only, not focus behavior. Report actual captures before commit.
> History proof also costs O(H) with temporary stack arrays/Set, beyond the originally
> described O(N) survivor work. Run is memoized over fresh displayed IDs, not invariant
> across renders; the stable retire callback still owns lifecycle subscriptions.**

## Source checkpoint, 2026-10-02

Indexed architecture, adversarial and UX renewals approved the amended empty-list and
keyboard contract before sole Sol writer curves_implementation received the Layers
checkout. After its whole-checkout return and the seam-only repair, all three actual
reviewers returned SOURCE CLEAR: history_admission_design, small_batch_actual_review
and layers_selection_discovery. Root committed 1b5fe908 and imported serially as
2e3c4cb9f. Two products +309/-12, including the 278-line hook. No mandatory reader
migration was identified. Existing Layers filter guidance and Unreleased are aligned.

Manual captures: consuming effect 9, explicit module helper 5, run 11, lifecycle 5,
capture 3, publication 1, arm 3, retire 1. One ref, two callbacks, two layout effects
and six cleaned-up subscriptions; no timer or new authority. History evidence costs
O(H) with temporary stack arrays and a Set; nearest surviving row work is O(N).
Fresh displayed IDs change the run callback identity; stable retire owns subscriptions.
Native focus timing, speech, Strict behavior, types, formal/emitted fit and acceptance
remain unverified. Combined final source review follows the other workflow packages;
all executable qualification and main integration remain deferred.
