# UX226 — Automation Panel Show Delivery

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX224, shell
panelDock signals and current MenuBar/AppShell/PanelDock producers, mounting,
visibility, Focus and readers. Date 2026-10-02. Clean engine baseline 8032a816,
products/manuals bbd0a86f. Root owns records/Git/manuals; one isolated GPT-6.1 Sol
writer may own exactly three products after final indexed GOs. No initial source
grant. Main b2ddd3c1 fixed; all execution and new test material owner-deferred.

## Evidence and goal

Pro Automation Show dispatches while a globally hidden dock has no listener.
AppShell mounts the dock conditionally; PanelDock registers its own command effect
only after mount. Narrow Show replays on one frame, which cannot await delayed
chrome loading. Existing openAutomationPanel restores global visibility before
dispatching Show. Source establishes lost delivery, without native reproduction.
Goal: retain one eligible private Show request until its actual same-surface dock
can reveal Automation, with explicit retirement and no focus or execution grant.

## Ownership and suggested contract

1. Sole isolated writer owns src/ui/layout/MenuBar.tsx, AppShell.tsx and
   PanelDock.tsx. Root owns this spec/index/PLAN/Unreleased/Git. Preserve UX224
   generic panel behavior, IDs/labels/aliases/metadata/memo dependencies and Focus.
   Pro Show uses existing openAutomationPanel(false); Hide dispatch stays exact.
   Existing editor.window.toggle-automation-panel tier/authority remains unchanged.
2. Private unexported AppShell surface/request/lifecycle types; one new ref cell
   retains generation/current request. Request fields are generation, surface,
   consumed, awaitingVisibility and exact unsubscribe array. Retirement clears
   only matching identity and drains that request; new Show retires prior first.
3. Fresh editor/Agent/Studio snapshots admit Pro, outside Hub/Zen/Studio, with no
   mounted Ask hiding manual panels, and showPanels or mounted manual-panel override.
   agentMounted means __AGENT_RUNS__ and Agent open. Keep isolation/quarantine/inert/
   disabled ownership exact. Pick/ReturnType types reuse existing store edges.
4. Extend existing shell command effect to capture phase before dock publication.
   Stable helper dependencies replace narrowWorkspace registration dependency.
   Every validated Show synchronously clears pending legacy Focus. Reservation
   advances the existing lifecycle generation before retirement and fresh eligibility,
   even when admission refuses; an admitted Show stores that local generation.
   Valid Focus/Hide/Toggle retain retirement before the existing legacy Focus
   delivery/feature/presentation guards, including fresh in-flight reentrant Focus.
   Preserve the existing Focus hook/frame using previousNarrowWorkspaceRef; its
   immutable payload is { command: Focus, showGeneration: number }. Focus captures
   the current Show generation when queued. Before delivery flag or dispatch, its
   frame compares captured/live generation. A stale frame only cleans up its own
   exact payload. Finally also uses identity-conditional functional pending cleanup
   so reentrant newer Focus is preserved. Show leaves frame replay; no new hook,
   ref, effect or timer. A consumed Show still invalidates older Focus via generation.
5. While pending delivery or visibility, three scoped editor/Agent/Studio observers
   filter relevant keys and compare supplied previous/next eligibility against fresh
   other stores. Either ineligible side or changed hidden global visibility retires.
   Capture validated collapsed visibility and auxiliary reset in the same effect;
   cleanup removes listeners and retires pending ownership. Close drawer retires.
6. Optional PanelDock consumeAutomationShow and automationShowSurface props.
   AppShell wide host supplies wide; existing NarrowPanelDockSheet forwards narrow.
   Managed consumer without surface declines; bare mounts keep direct Show. Read
   exact current request/current viewport/fresh eligibility at consumption. Viewport/
   reserved mismatch retires; old caller/reserved mismatch declines without consuming
   the replacement host's matching request. Mark consumed before native setter/
   persistence, retire unless marker pending. No post-publication acknowledgement.
7. Existing dock command effect handles Show and drains once after registration;
   no new effect/timer. Stabilize existing collapse/toggle helpers with useCallback
   and give exact effect/helper dependencies. Preserve setter/persistence ordering.
8. Narrow awaitingVisibility is reservationSurface narrow AND either previous
   narrow presentation false or previousShowPanels differs from fresh showPanels.
   Existing visibility effect completes only live exact marker, fresh eligibility,
   current viewport narrow, captured narrow true and captured/fresh visibility equal.
   Stale render keeps pending. Marker precedes generic hidden handling, including
   Ask override. Clear marker; retire if consumed, otherwise retain for delayed mount.
   Generic reopen stays Inspector; unrelated panel focus behavior stays exact.
9. Named imports use existing edges only: AppShell visibility event/validator and
   auxiliary-reset event from panelDock; PanelDock useCallback from React. Keep
   lazy EditorChrome residency and source-reader/SECTION MAP comments exact.
   No new React request state, effect, timer, store/schema, resource, pixel/file
   retention, provider/Cloud/Stop/Undo/authority or bundle-budget change.
10. Manual read-name inventories: menu factory/Pro callback 4/3; reserve/consume/
    retire 11/7/1; visibility/listener 12/14; replay effect 7; each observer 5;
    native helpers 2/2; dock effect 7. Costs include one ref/request/cleanup allocation,
    one two-scalar pending payload per queued legacy Focus, three pending-
    only subscriptions, two shell event listeners, three stable shell callbacks
    and two dock callbacks. Formal/emitted measurements remain unknown. AppShell
    is outside ADR 0068's seven-file section; MenuBar reuses existing catalog seam.
11. Required end reader migrations: existing AppShell stale-Automation-context
    reader explicitly seeds Pro; earlier Essentials setup/reset omits mode, and
    mock cannot prove consumption. Preserve bare Show/Focus/menu/catalog/aliases/
    persistence/reset readers. AppShell.test.tsx's CHROME_SEATS reader at 1518–1527
    requires exact prop-free PanelDock JSX; at authorized end adapt that existing
    assertion to the intended managed consumer/surface props while retaining its
    dock skeleton/seat requirement. No mandatory manual migration established. Roll
    back all three products together, no data migration/backfill.
12. Admission/consumption snapshots do not detect intermediate wide→narrow→wide
    history. Blocked-storage remount can initialize collapsed. Reentrant older
    ineligible notification can refuse fail-closed; no retry/delivery guarantee.
13. Final indexed architecture, adversarial/readers and matching UX GOs precede
    sole grant. Explicit returned ownership and actual frozen three-role SOURCE
    CLEAR precede commit/import; serial integration, combined architecture and
    final records follow. Falsified premise requires dated DEVIATION and renewed
    GOs before reliance. Every Git mutation disables hooks during testing deferral.

## Deferred acceptance and report

Unwritten/unrun: native menu/palette Show, hidden/delayed/wide/narrow/storage paths,
marker order/Ask override/surface retirement/transient canonical exits/Strict cleanup,
Focus replay/reset/close/newer request/isolation, speech/focus/touch/fit, typing,
formal/emitted limits. At owner-authorized end migrate the existing Pro and dock-seat readers and
run one shared frozen npm run gate per AGENTS plus native acceptance. Prior UX229
three failure assertions and UX213 reader repair remain unmade. No tests/checks/
scanners/type/lint/docs/whitespace/build/browser/server/install/gates/new material
now. Report source inventory/readers/ports/cost/receipts/ownership/commits/deviations/
unrun limits. No main/landing/publication qualification; broader loop ACTIVE.

> **DEVIATION (implementation, 2026-10-02): The initial single-reader premise is
> false. Independent adversarial source review found AppShell.test.tsx's CHROME_SEATS
> assertion at 1518–1527 requires prop-free PanelDock JSX, whereas the intended
> managed host passes two props. The contract now records this second existing
> reader adaptation for owner-authorized end, preserving the skeleton requirement.
> No reader was executed or edited. Renewed indexed GOs precede source grant.**

## Final amended indexed receipts (2026-10-02)

Architecture /root/sample_save_design, adversarial/readers /root/native_controls_review
and matching UX /root/handoff_actual_ux return renewed final indexed GO at
416afdedd4f222894053ae56026ed498d09eee7d. The dated reader-premise deviation and
two deferred migrations resolve the only blocker; no product-design correction.
The initial no-grant clause is historical after root records these GOs and grants
the sole isolated GPT-6.1 Sol writer the exact three products. Root owns all
records/Git; returned ownership and frozen actual three-role CLEAR precede commit
and serial import. All five skeleton seats and null-fallback boundaries remain.
Formal/emitted/native/executable/new-material/end evidence stays deferred, main
fixed, broader loop ACTIVE.

> **DEVIATION (implementation, 2026-10-02): The indexed step 4's retirement-before-
> replay-guard premise is false for internal legacy Focus. In the frozen isolated
> source over 2760ef76, AppShell's older Focus frame at 895–899 dispatches after a
> newer Show; capture retires that newer Show at 842 before checking the internal
> replay flag at 845. With the lazy dock absent, retained Show is lost. Matching UX
> returns SOURCE HOLD; earlier actual architecture/readers CLEAR receipts are
> historical for this uncorrected candidate. No navigation commit/import occurs.
> An exact generation-aware replay amendment and renewed indexed GOs must precede
> source correction, then all three actual reviews repeat. No runtime check ran.**

## Suggested generation-aware replay refinement (2026-10-02)

Fresh architecture synthesis scopes the correction to AppShell only. The existing
generation persists after Show consumption; comparing the live request alone would
miss that chronology. Clearing React pending state alone would miss pre-flush
delivery. Keep the existing Focus pending hook, with readonly command/showGeneration
fields. Move Show's generation increment before request retirement/eligibility.
The command listener clears pending Focus on Show and preserves existing valid
Focus/Hide/Toggle retirement-before-delivery-guard ordering and legacy queueing.
The frame refuses generation mismatch before delivery and clears only
its captured payload on stale/finally paths. Existing setter/frame cancellation,
native Focus, other helpers/observers/props/imports/persistence/skeletons remain exact.
Listener inventory is 14 and replay effect 7; all other declared inventories stay.
One bounded pending Focus payload replaces the earlier primitive; no extra state
hook/ref/effect/timer/module or data/authority is introduced. Actual source and all
reader/formal/emitted/native costs require renewed review. No correction grant yet.

### Pre-source design clarification (2026-10-02)

Root's e553f6b4 draft moved the internal delivery guard before retirement. Fresh
architecture/native synthesis rejects that relocation because the global delivery
flag cannot distinguish fresh in-flight reentrant Focus. The final suggested
correction fences stale scheduled Focus in its frame and keeps retirement ordering
exact. The original deferred-before-newer-Show chronology is blocked before dispatch;
already admitted synchronous/reentrant dispatch retains the indexed fail-closed
limits. No source relied on the rejected draft; renewed indexed GOs remain pending.

## Final clarified replay indexed receipts (2026-10-02)

Architecture /root/sample_save_design, adversarial/readers /root/native_controls_review
and matching UX /root/handoff_actual_ux return renewed final indexed GO at exact
e79331c7fa691a92729b62c8ecb70c61b5c72e75. No further pre-source correction or reader
migration. Root records before taking sole one-file AppShell correction ownership
in the returned isolated checkout; MenuBar/PanelDock remain frozen. The original
candidate's actual HOLD persists until the corrected complete three-product tree
receives all three renewed actual SOURCE CLEAR verdicts. Listener 14/replay 7 and
bounded payload/updater allocations remain explicit. Two AppShell migrations and
all native/executable/new-material/formal/emitted/end work remain owner-deferred.
Main fixed, broader loop ACTIVE.

## Corrected actual source receipts (2026-10-02)

Architecture /root/sample_save_design, adversarial/readers /root/native_controls_review
and matching UX /root/handoff_actual_ux return renewed SOURCE CLEAR for the complete
corrected isolated candidate over 2760ef76, final indexed approvals recorded at
fbecd7e11ddc7f9412b46a65094c22fe9fc122da. Exactly AppShell +186/−18, MenuBar +1/−1
and PanelDock +19/−7 total +206/−26. Original +189/−22 HOLD is historical; corrected
generation/pre-dispatch/identity cleanup closes that scheduled replay chronology.
No further correction or migration. All inventories match the clarified contract;
the ref initializer also allocates per render and cleanup creates bounded updater
functions. The replay refinement adds no additional hook/ref/effect/timer/module/authority.
Root records before sole source commit and serial import. Original writer explicitly
returned both the original delta and checkout; root alone applied the indexed
AppShell correction and retains both checkouts. Two AppShell migrations and prior
UX229/UX213/UX236 reader work stay unmade end obligations. No mandatory manual/data
migration. Combined architecture and final records follow on immutable combined
source. Native/type/formal/emitted/executable/new-material/end qualification stays
deferred, main fixed, broader loop ACTIVE.

## Local source commit and serial import (2026-10-02)

Root commits the corrected three-product isolated delta d3468eab35cf60a804d40363256148913558ac80
only after all actual receipts are recorded at 2f69f6d8. Serial import a839a3fd31a94dc08fde3d744ce91eced19d1f48
has an empty exact three-product comparison. Root Layers/Properties source is
cc92ca2bd7a54aafb0d996de93deeca2d5ea0238. Immutable combined source a839a3fd3 against
bbd0a86f contains six products +224/−30 and no manual delta. Three current specs,
index and Unreleased align. Primary main remains clean b2ddd3c1; intake clean
d3468eab and both checkouts root-owned. Combined architecture then final records
remain next. Source inventories/costs and all unrun native/type/formal/emitted/
executable/new-material/shared-gate obligations remain explicit; prior readers
stay unmade, broader loop ACTIVE.

## Combined source receipt (2026-10-02)

/root/combined_source_architecture returns SOURCE CLEAR for immutable
a839a3fd31a94dc08fde3d744ce91eced19d1f48 against bbd0a86f: six products +224/−30,
no manual delta. No additional correction/deviation/migration. Corrected generation/pre-dispatch/identity cleanup composes with prior UX224
generic panel reveal and UX223 handlers. Two AppShell reader adaptations remain.
Exact isolated d3468eab/import a839a3fd3 navigation comparison is empty. Source
inventories and retained lifecycle/formatter/metadata costs match; formal/emitted
measurements remain unknown. Root records before independent final records review.
Every native/type/executable/new-material/end-gate/landing/publication obligation
and prior UX229/UX213 repairs remain deferred, main fixed, broader loop ACTIVE.

## Final records receipt (2026-10-02)

/root/checkpoint_records_review returns records CLEAR for the four final records
+58/−1 over 5d19e9b4. No record correction or additional migration. The immutable
source freeze remains a839a3fd3: six products +224/−30, no manual delta. Historical
holds/grants, returned ownership, source costs, index and Unreleased align. Root
retains both checkouts; the two AppShell adaptations and all current/prior end
qualification remain owner-deferred. Broader loop ACTIVE.
