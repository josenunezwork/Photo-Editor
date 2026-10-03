# UX251 — Parallel Editor Workflow Improvements

## Read first and status

Read `AGENTS.md`, `PLAN.md`, this contract, and the relevant previous specifications before editing.
Product baseline: `da6c308e2ac541bae011d5080bb9aea56862afb1` in the attached
`agent-engine-ux` checkout. UX244–250 are already integrated and source-reviewed; preserve them.
The qualified main remains `b2ddd3c18cad99ff3353c9f11f2af382e8aff411`.

2026-10-03: source-backed implementation round. The owner asks for substantial improvements
across many portions, many Astra/Sol agents, and Fast processing. Configured priority/Fast was
read before dispatch. Only GPT-6.1 Sol and GPT-6 Astra routes are used. Source review is not
runtime qualification.

The owner explicitly defers **all** testing until the end: tests, quick/type/lint/docs/whitespace
checks, scanners, builds, browsers, smoke tests, dependency installs, new test material and landing
gates. Existing reader migrations are recorded, not performed. Every Git mutation disables hooks.
No main integration, publication, fetch or deployment belongs to this round.

## Coordination

Each package receives one sole writer in its own clean checkout branched from this round's
baseline. Root owns this spec, index, PLAN, manuals, changelog, ADR records and all Git mutations.
Writers are not alone: preserve integrated predecessor work and other owners' files. Return whole
checkout ownership explicitly after reporting. Independent specialists review actual diffs;
root imports accepted commits serially. Review depth follows risk; unchanged plans and routine
details do not need repeated approval rounds. A changed factual premise needs a dated deviation
here before reliance. No source moves or unrelated cosmetic sweeps.

Seven discovery lanes cover native effect gestures, document navigation/recovery, Library,
History, Run History retention, Crop completion and Color palette intake. A discovery-only lane
has no writing grant until its concrete file ownership and design appear below.

## A. Owned effect gestures and recoverable settlement

### Evidence and goal

`editorStore.ts:5499` commits/cancels a draft using a captured whole document; an intervening
command can be folded into that effect's Undo or lost on Cancel. A mismatched layer/node can
retire another gesture. Native low-level transition acquisition at `editorStore.ts:2450` does
not refuse effect drafts. Ordinary Save/tab paths already do: `CanvasView.tsx:1875` includes
effect drafts, with Save refusal at `useDocumentIO.ts:2255` currently mislabelled as raster work.
Deliver exact native ownership, all real gesture callers and reachable recovery together.

### Mandatory design and boundaries

1. Add session-only opaque identity tokens, explicit Begin/Preview/Commit/Cancel results and an
   exact-token Keep Current State recovery action. No IDs-as-token, tokenless preview mutation,
   unused core API, persisted token, automatic retry or broadened execution authority.
2. Active draft retains before-document only while exact rollback is possible. Require exact
   last document, History, session/replacement and relevant selection witnesses. Publish the
   next document and its ownership witness atomically before subscribers; recheck reentry.
   Wrong tokens leave the actual draft untouched. Use weak references for non-owning witnesses.
3. Commit preserves ordinary command labels, mint witnesses, selection-memory billing, History
   trimming and disposal. A narrow closure-private native facility atomically retires the exact
   draft with actual publication. Pre-publication failure stays recoverable; proven publication
   retires once; ambiguity/divergence becomes conflict without rollback or automatic retry.
4. Cancel restores the whole before-document only with exact witnesses. Conflict preserves current
   document/History/selection and releases heavy before/command references into a bounded marker.
   Old/unversioned or restored-session drafts become recovery state, never fresh live tokens.
5. Keep Current State checks the exact conflict token and preserves content and History. If the
   current revision is nonpositive, atomically publish a content-identical positive-revision
   wrapper using the retained positive floor, mark dirty and clear conflict. Do not fabricate
   command lineage or repair old History. Honest Save Project As fallback may remain necessary.
6. Native Undo settles an exact active draft, then rereads History and proceeds only on committed
   or unchanged. Conflict/refusal leaves History. Redo refuses an outstanding draft. Ordinary
   intervening commands are not automatically coalesced or auto-committed. UX198 local settlement
   failures must stop the same shortcut from escaping to global Undo.
7. The token lives in each real gesture handle, not a mutable latest-token ref. Propagate factories
   through NodeEditor, EffectDraftSlider, scalar/array ParamControl, Levels endpoints/channels,
   Curves pointer/keyboard/numeric records, opacity and optional structural ScrubValue transactions.
   No handle means no preview. Escape invokes exact Cancel, never a fresh preview of cached values.
   Preserve all non-effect ScrubValue behavior. Unmount retires local handlers without guessed rollback.
8. Mount persistent EffectDraftRecovery above selected layer/node/filter-dependent content. Active
   offers Finish/Cancel Adjustment; conflict explains Keep Current State, existing Undo and possible
   Save Project As. Native results determine feedback; blur that already settled is an ordinary no-op.
9. Keep ordinary Save/tab refusal and add effect-specific recovery guidance, with native rereads at
   transition/capture after awaits. Low-level transition/isolation acquisition refuses all effect
   drafts/conflicts while retaining existing authority precedence. No automatic continuation.

Suggested seams: `state/effectDraft.ts` for types/pure helpers, private native publication in the
store, small import-free shared copy, gesture hook and recovery component in lazy Properties.
Deviate with evidence and report; no generic exported state-patch authority. ADR0068 native seam
pricing must be reported for a root-owned addendum before integration. Pure/UX satellites should
remain within 12 closure ports; formal measurement is deferred.

### Sole product ownership

`src/state/editorStore.ts`; new `src/state/effectDraft.ts`; new
`src/lib/effect/effectDraftCopy.ts`; `src/ui/panels/PropertiesPanel.tsx`;
`src/ui/panels/properties/{ParameterSliderControls,ParamControl,ToneWidgets}.tsx`;
new `src/ui/panels/properties/{useEffectDraftGesture.ts,EffectDraftRecovery.tsx}`;
`src/ui/primitives/ScrubValue.tsx`; `src/ui/canvas/hooks/useDocumentIO.ts`.
The public-surface JSON is an existing test fixture: record its required added recovery action
for the authorized end; do not edit test material now. `useInspectorEffectUndo` and
`useEffectStackBrowser` are composition reads only unless an actual expansion is returned to root.

### Deferred acceptance and costs

Record existing native token/return readers, old draft fixtures, store public keys, transitions,
isolation/sessions, ParamControl/ToneWidgets/Levels/opacity/histogram/ScrubValue, recipe recorder,
demonstration-span, UX198 shortcuts and Save/tab readers. Preserve UX249 debt separately.
At authorized end exercise divergent commands, subscriber reentry/throws, wrong/retired tokens,
teardown recovery, Keep with negative revision, Undo/Redo and all permission/transition paths.
No new pixels, LUT copies, GPU snapshots, polling, persisted records or provider imports.
Report retained records, listeners/subscriptions, closure costs and exact production consumers.

## B. Open Documents and Recovery Review — starts after F's Canvas seam import

The 24-tab summaries are already shared by the tab strip and Hub Continue cards, but horizontal
truncated titles make repeated names/distant unsaved tabs difficult to locate. Native switching can
fulfill after refusal; active identity, not fulfilled Promise<void>, proves the selected tab. Existing
Canvas recovery clears offered rows, restores a batch, retains failed rows, but renders its dialog
only without a document. Partial success hides failures; dismiss releases rows and startup load runs
once. Closing tabs disposes sessions, so no Reopen Closed Tab feature is implied.

Sole products: `src/ui/layout/DocumentTabStrip.tsx`, new `DocumentNavigator.tsx` and copy in that
directory; `src/ui/hub/ProjectHub.tsx`; `src/ui/canvas/CanvasActionsContext.tsx`;
`src/ui/canvas/CanvasView.tsx`; new `hooks/useRecoveryReview.ts` and
`overlay/RecoveryReviewDialog.tsx` in canvas; existing `src/ui/canvas/recoverySessionCopy.ts`.
A gateway projection change, if actually required for the callback, must be named to root first.
No editorStore/useDocumentIO/effect control edit, command ID or new automation surface.

Mount the same small named navigator from editor strip and Hub, including zero-tab Hub recovery
access. Search full names, filter unsaved, show original ordinal/current/name/memory metadata. Use
existing native switch and verify published active identity; Hub keeps its confirmed activation and
request epoch. Refusal/stale results keep navigator available; no duplicate mutation-error feedback.
Keep all current tab strip close/navigation/focus/overflow and Hub Continue cards.

Explicit Review Recovery Checkpoints freshly loads existing storage through a presentation controller.
Keep original Restore All/Discard batch semantics and existing native callbacks. Failed rows stay
reviewable with another document open. Serialize review operations, retire stale loads/presentation
on exact request/lifetime and layout cleanup; dismiss/unmount cannot revoke admitted native work.
Release loaded payload list on close; dialog receives only metadata. No automatic load loops or new
storage/schema writes. Empty copy says no checkpoints found because loader cannot distinguish
empty from failed storage.

Mandatory exclusion: normalized currently-open tab IDs (legacy missing ID becomes current), rechecked
before Restore/Discard. Restored checkpoints get fresh tab IDs, so inside the existing successful
`if (opened)` branch observe that original checkpoint's handled metadata synchronously before existing
cleanup scheduling, without changing native mutation/disposal/order. Exact checkpointId when present;
legacy record-key/savedAt suppression is best effort and must be described that way. Following the
2026-10-03 review correction below, retain suppression across unconfirmed absence in the cache of
24 most recent handled record keys; observed changed same-key identity may retire its predecessor.
Eviction can reoffer older undeleted checkpoints. Do not retain pixel payloads in metadata or dialog.
Existing cross-window probing/legacy freshness limits remain; no stronger claim.

Suggested navigator five ports, controller at most eight Canvas inputs, dialog ten; report actual
semantic captures and imports. Existing Canvas recovery family remains, one success observer adds
one capture/dependency. New shared UI becomes Hub-reachable, no GPU/readback/listener requirements.
Root prices ADR0068 seam before import; formal/emitted measurement waits. Deferred readers:
recoverySessionDismissal source anchor/wiring/partial copy; ProjectHub.continue identity/refusal/stale
claims; strip/gateway focus/busy/proxy readers. Prefer optional presentation callbacks for compatible
fixtures with exact production wiring. Root updates documents-and-files, performance-and-privacy,
project-hub and overview recovery/tabs prose.

## C. Project Library open/recovery ownership

`ProjectDetail.tsx:758/807` ordinary/version Open awaits native work then unconditionally closes
Hub. Back/Escape or Hub search can depart A for B while awaiting; late A then closes B's destination.
The shared busy flag does not name A's pending document, and refusal only has transient toast context.

Sole products: `src/ui/projects/ProjectDetail.tsx`, new `useProjectDocumentOpenWorkflow.ts`, new
`ProjectDocumentOpenStatus.tsx`, and existing `projectDetailCopy.ts` in that directory.

Reserve exact attempt before first await: project/ref/title and head or exact version/tile identity.
A ref blocks same-tick duplicate Open before React publishes existing working. Keep native calls,
permission/hydration, successful linkage, touch ordering and shared working lifetime in current handlers.
Automatic Hub exit is a separate revocable presentation claim. Observe relevant Library/editor nav
fields while pending; retire permanently on project/Projects/Hub departure or newer document-search,
Cull or automation destination. Ordinary notes/rating/rename/counter updates do not revoke. Final exit
requires exact attempt/lifetime, live mount, open Hub/Projects and original selected project. A→B→A
and close/reopen never revive a revoked claim. Unmount retires subscriptions; admitted native work
continues and may open a tab while leaving newer Hub navigation intact.

> **DEVIATION (implementation, 2026-10-03):** repeating an already-active document search hit
> republishes identical section/project/ref fields. Field subscriptions cannot distinguish that
> repeat gesture from a no-op metadata update. The four-product package retires changed observable
> navigation, not an identical repeated hit; it adds no general navigation-generation authority or
> broad DOM listener. The repeated hit identifies the same destination and remains a known limit.

> **DEVIATION (implementation, 2026-10-03):** native `runAsNewDocumentTab` also closes Hub after
> successful capture, so guarding the Detail callback alone cannot preserve later navigation.
> C adds optional presentation-only `preserveHubOnOpen` to file-open options and the third snapshot
> argument. Root owns the shared `CanvasActionsContext.tsx` contract; A's sole `useDocumentIO.ts`
> writer forwards it through image, project, OpenRaster, Photoshop and snapshot wrappers and skips
> only the native automatic Hub exit when explicitly true. All default callers retain their behavior.
> C's three Open callsites pass true and make the existing post-bookkeeping exit decision. These
> supplements must compose before qualification; isolated C/A types may lag the root contract.

Name pending document/project outside filtered grid. Retain current-view refusal/not-opened feedback,
with explicit Retry/Dismiss. `OpenFileResult.opened:false` means only not opened, without guessing
cancel/failure or extra toast. Preserve snapshot failureReported handling. Filter changes retain
failure context; project/view departure prevents late terminal status under another project. Retry
rereads canonical project/ref and exact version/tile before starting an ordinary new Open. Removed or
changed targets produce unavailable guidance without native call. No automatic focus/filter change,
retry, Stop/cancellation promise, progress percentage or exact Go-to-tab action without a tab ID.

At most two pending store subscriptions; metadata only, no retained files/handles/pixels. No native
I/O/store/schema/Cloud/Restore changes. Preserve source markers and successful bookkeeping readers;
direct-detail Open fixtures need matching Hub/selected project setup at authorized end. UX246 restore
mock debt stays separate. Root updates existing Documents and Version Open manual paragraphs.

## D. Filtered History navigation and state correspondence

`historySummaryPayload` renumbers filtered rows despite live rows/snapshots retaining actual
State N. Duplicate labels then cannot be mapped back to a jump/snapshot. Search has no plain
ArrowDown bridge to the one roving result seat. IMP62 deliberately forbids focus-triggered preview.

Preserve canonical State N in filtered summary rows and current-state header. Show current State N
and label, and truthful hidden-by-filters feedback. Plain ArrowDown from the exact focused Search
input moves synchronously to the current roving result; modifiers, IME and no-results do nothing.
Put full State N/label/action in existing row tooltip. Preserve accessible row names, native jump,
bookmarks/anchors, Undo, captures, focus-only/no-preview, explicit Enter/Space and follow/clear policy.
Do not add held-preview behavior. Root corrects the manual's obsolete focus-preview statement.

Sole products: `src/ui/panels/HistoryPanel.tsx`, its existing `historyPanelCopy.ts`, and
`src/lib/history/historySummary.ts`. Confirm actual copy residency before editing. No shared
SearchInput API change. Handle the narrowly guarded input event at the existing panel root.
Deferred: `historySummary.test.ts` filtered numbering/header expectations plus existing History
search/focus/readout readers. Preserve UX241's twelve label migration debts separately.
Only bounded presentation computation; no new native state, pixels, timers or subscriptions expected.

## E. Terminal Run History retention feedback

`AgentRunWorkspace.tsx:12919` ordinary append and `:1043` Autopilot append discard resolved
failure outcomes. `agentRunHistoryStore.ts:694` permits unavailable/invalid/rejected-oversized;
an independent successful list can then silently omit this run. Observe both existing attempts.

Use a private hook and import-free copy leaf; render one polite notice above History even when
collapsed. Stored/duplicate stay quiet. Catch synchronous throws, rejected promises and resolved
refusals. Conservative copy: could not confirm this run's receipt was saved on this device;
applied edits unchanged. Preserve timing, receipt construction and exactly-one append admission.

Capture exact run/store/presentation/attempt ownership before ordinary scheduling AND before
Autopilot registers its delayed settlement publisher. Retire presentation on new-run admission,
Clear, document replacement, accepted hydration, store replacement and unmount. Admitted writes
continue; retired outcomes cannot adopt a newer lifetime, announce or clear newer state. Autopilot
settlement clears live run refs/increments execution epoch before its publication latch can call
back: neither late owner creation nor live-run/unchanged-epoch completion guards are sufficient.

Sole products: `src/ui/automation/agentRun/AgentRunWorkspace.tsx`, new private hook and copy under
`src/ui/automation/agentRun/run/` (exact names reported). No history-store/schema/provider/resource/
consent/Stop/Undo changes, retry, durable failure record or receipt reconstruction. Ownership holds
only identifiers and existing store ref, never receipt/document/grant. No timer/listener required;
satellite at most 12 closure ports or report price to root. Existing one-append/history/lazy readers
stay; deferred acceptance covers append-failure/list-success and every stale/delayed owner boundary.

## F. Crop preview completion and recovery

`CropActionStrip.tsx:163` Cancel is an ordinary button outside editable shortcut boundaries;
`useCanvasInteraction.ts:5243` window Enter commits and prevents its native activation. Focused-field
validation at strip `:93` misses unfinished siblings; Apply `:156` directly submits retained geometry.
Explicit completion removes its focused field/button without a Canvas handoff.

Sole products: `src/ui/canvas/overlay/CropActionStrip.tsx`, presentation-only CropGeometryInput in
`src/ui/canvas/geometry/rectTransform.tsx`, `src/ui/canvas/hooks/useCanvasInteraction.ts`, narrow wiring
in `src/ui/canvas/CanvasView.tsx`, and a small crop copy leaf. B must wait for F's CanvasView ownership
return and import before modifying that seam. No other owner may edit these products concurrently.

Preserve native Enter/Space activation of Apply/Cancel exactly once. Retain numeric composition,
modifier and already-handled rules. All crop-preview completion routes use one four-field completeness
rule; preserve unfinished text and last valid geometry, with calm finish-fields feedback. Preserve
rounding/clamping/ratio math. Raw commitCrop and `commitCropRef.current = commitCrop` remain intact:
Crop to Selection uses that independent native transaction and must not be blocked by strip fields.
Use a preview-only wrapper for strip/preview Enter. No new global listener, timer, dependency/resource
or optional loader. Name Crop preview and full X/Y/W/H fields. Synchronous Canvas focus return only
for a successful explicit exit initiated inside the connected strip, not rerenders or deferred work.

Record manual seam cost for ADR0068 protected Canvas/interaction files; add pure/small satellite
where appropriate without moving native transaction bodies. Deferred existing readers include
CanvasView.viewChrome.contract's exact onApply wiring and CropActionStrip abbreviated field labels.
Preserve manualDocumentGeometryHistory retirement order, coarse target floors and scroll marker.
Root updates transform-and-crop prose, including obsolete action-strip heading. Transform's pointer
release posture and native pixel algorithms remain unchanged.

## G. Color palette intake and recovery

`ColorPanel.tsx:355–361` awaits Paste then merges without palette/request/unmount ownership.
Clear or a newer save can be overwritten together with its single palette Undo. Contrast/generated/
Recent bulk additions are immediate despite native `savedColorsWithMany` already defining exact
normalization, incoming-first order, dedup and 24-color cap. Related callbacks inconsistently handle
mutation exceptions. Retained last-pick/pinned HEX rows cannot directly copy/save their sample.

1. Paste, Contrast Pair, Recent, Harmony and Tints & Shades open an explicit review of captured
   incoming colors. Show native final merge/order/cap and displaced existing colors before Apply.
   Open Paste reading state synchronously to preserve clipboard activation, with immediate Cancel.
2. Retire held reads on newer request, cancel, unmount or palette change. Keep resolved incoming
   batch on subsequent Saved change, mark stale and offer Recalculate. Apply rechecks exact reviewed
   palette immediately before one native mutation; no automatic apply/retry/rollback.
3. Use one outcome path for intake, Sort, Remove, Clear and palette Undo: changed/unchanged versus
   unconfirmed. Separate clipboard read from mutation/notification errors. Keep Clear confirmation
   open on unconfirmed mutation. Preserve UX217 active-color and UX213 rename/focus behavior.
4. Retained sample actions copy exact HEX or enter the same palette review; show captured last-pick
   context when available. No resampling, foreground/background change or added painting authority.
5. Preserve source-specific admissions: optional `actions?.showToast(mutation())` currently skips
   Paste/generated/Recent mutation without canvas actions; Contrast Pair differs. Do not broaden
   that behavior accidentally. Keep existing Saved header/grid/removal-focus geometry.

Sole products: `src/ui/panels/ColorPanel.tsx`, new bounded `src/ui/panels/color/` review controller,
dialog/model/readout/copy satellites. Do not change native helpers/store/sampler/math/canvas extraction.
Use native merge/actions and single `savedPaletteUndo`; its fallback is in-memory, not a durability
promise. Native palette changes elsewhere invalidate review. Named dialog, visible HEX, polite
status, mounted guarded seats, shared focus restoration, separately wrapped 44px coarse readout
actions. Durable review state contains capped color arrays/counts, no pixels/documents/commands.

Deferred readers: ColorPanel immediate-commit expectations at baseline 606–609, 629–630, 662–664,
805–806, 912–913, 936–946 need review/Apply while preserving exact palette/Undo assertions.
Inspect clipboard/saved-colors/workspace/sampler/accessibility readers; rowWidth only if header changes.
UX213 mocked-blur debt remains separate. Report counters, state, subscriptions, closure/import costs.

## Shared acceptance and final report

No commands below may run until owner authorizes qualification. On the frozen combined tree the
shared landing gate must include repository-required typecheck/build/Vitest/both Playwright suites,
automation checks/artifact checks, docs/UI/import/source/bundle gates and the recorded manual native
paths. Use the then-current repository gate commands and fixed caps; do not weaken readers to fit
the implementation. Source review now cannot certify runtime behavior, type correctness, emitted
fit, native focus/accessibility, GPU behavior or persistence durability.

Each writer returns: outcome and actual file/symbol evidence, files changed, manual production
costs and reader debt, factual deviations, remaining risks, commands run (source reads only), and
explicit whole-checkout ownership return. Root records actual review/import commits, manual changes
and all unrun acceptance; a local source-reviewed package is not a qualified or published release.

## Source receipts (2026-10-03)

- D: sole writer returned three products +76/-5. Independent UX/source review found one extra live
  announcer competing with AppShell's existing Undo/Redo speech policy. Root removed its status/live/
  atomic attributes exactly; remaining product reads were clear. Local `1139afee` imported as
  `bc2e18520`. No native state or new hook/subscription; two bounded scans and one gesture-time DOM
  query. Root aligns History, accessibility and transform History guidance. Three exact summary
  payload readers plus inherited UX241 debt await authorized qualification.
- F: independent actual source/UX review is clear for five products +189/-101; sole writer returned
  checkout and root committed `2f2f74c3`. Raw Crop to Selection remains independent. Manual seam
  prices are recorded in ADR0068 before import. Full field names, Boolean fixture results, completion
  handle and exact Canvas wiring/source-copy reader migrations are deferred. Native input/focus/
  speech/touch/layout, type/formal captures and emitted size remain unqualified.

- F imported as `c165d80bf`; root updated Crop manual and Unreleased after source clearance.
  B starts at `676e8f5c7` in isolated document-navigation checkout, after F and the root-owned C
  option contract. Native `useDocumentIO` remains A-owned; B preserves the C scalar option.

### Review correction: recovery inventory absence (2026-10-03)

B's discovery suggested pruning handled identities against each fresh inventory. Actual review
falsified that mechanism: the existing loader returns an empty list on a read failure and excludes
foreign-live records. Absence cannot prove deletion. The repair retains handled suppression across
unconfirmed absence in a declared bounded metadata cache; replacing an observed identity for the
same record key remains permissible. The cache's eventual eviction limit must be reported, with no
new persistence schema or deletion authority. This correction precedes repair and import.

### C, E and G source receipts (2026-10-03)

- C: four products +316/-31, local `151ecc4a` imported as `deca9b88a`. Independent actual
  source review cleared the request/refusal/retry and navigation lifetime. The native supplement
  remains in A until A's separate corrections clear; A's architect confirmed all five option
  forwards against the root shared type. Up to two subscriptions survive retained recovery, not
  only pending work. Same active search-reference repeats have no observable new navigation event.
  Existing two-argument Library call readers, production Hub/project fixture identity, refused
  files, stale metadata/weak handles and native forwarding remain deferred; UX246 debt is separate.
- E: three products +229/-10, local `3ffb37d8` imported as `541841df4` after ADR0068 pricing.
  Independent review corrected Stop ownership and the announcement host, then returned source
  clear. Explicit Autopilot Stop preserves an already admitted receipt owner through cleanup;
  actual Clear retires it. One status host remains mounted. Pending output uses the existing
  exact ownership proof; ambiguity retires presentation without repeating an append. No new
  subscription or resource. Delayed isolation/output/Stop/store/receipt outcomes and native speech
  remain unqualified; no mandatory reader migration was identified by source inspection.
- G: seven products +406/-26, local `be0605cc` imported as `edab98021`. Independent core and UX
  review corrected the clipboard guard against an earlier throwing subscriber, added ready-state
  speech in an existing status host, kept outcome status mounted and clarified session-only Undo.
  Both reviewers returned source clear. Controller retains five capped arrays plus one base array
  reference (at most 144 color entries across six refs); an unresolved Paste additionally owns its
  captured 24-color comparison and base reference. One native-store subscription and one local
  external-store subscription, one memo and one layout lifecycle; the dialog has one ref. Each
  mounted sample action has one state/ref/layout lifecycle, at most 25 instances. Manual controller
  import pricing is eleven runtime bindings, guard seven; no pixel/resource/schema change.
  Existing ColorPanel immediate-commit readers at baseline 606, 629, 662, 805, 912, 936 and 943 need
  explicit review/Apply while preserving palette and Undo assertions. Row-width behavior and
  UX213 mocked-blur debt are unchanged. Formal bounds, native speech/focus and emitted fit await
  end-round acceptance. Root aligned Color, accessibility, Library and Run History manuals.

### B source receipt (2026-10-03)

Nine products +516/-137, local `7f601cf4` imported as `c391fe57e` after ADR0068 pricing.
Actual architecture and UX reviews first held inventory-absence pruning, false dismissal promises,
missing inline completed outcomes and Clear losing its focus seat. The sole writer repaired these
in one package; targeted independent reviews returned source clear. Handled suppression keeps the
24 most recent record keys through omitted/failed inventories and retires an observed changed
same-key identity. Eviction can reoffer an older undeleted checkpoint; legacy identity is best effort.
The native callback's public optional name is `reviewRecoveryCheckpoints`; the gateway's existing
projection forwards it without a new gateway product or automation command. Native Store/I/O are
unchanged by B. Root aligned documents/files, privacy, Hub and overview manuals and Unreleased.

Recovery controller manual whole closure is eighteen runtime symbols, review ten, handled observer
three and runner ten. Dialog takes seven props; navigator five props, five state cells, four refs
and one layout effect. Offered payloads release on Close/unmount, with admitted native work retaining
its own batch until settlement. No new listener/subscription/timer/readback/schema. Deferred readers:
`recoverySessionDismissal.test.ts` removed anchors, partial copy/counts and revised dismissal;
`ProjectHub.continue.test.tsx` exact active identity/refusal/retired destination; `DocumentTabStrip.test.tsx`
TooltipProvider and native tab inventory; gateway busy/focus/proxy and cleanup/discard suites. Cache
omission/eviction, native modal focus/speech, touch/narrow/zoom layout, type/formal prices and emitted
fit remain unqualified. No test material changed.

### A actual review and refinements (2026-10-03)

Actual native publication wraps both the existing private/slice setter and the public store setter
so divergence is normalized before subscribers observe it. Earlier discovery expected direct public
fixture updates to be detected on the next action; this implementation additionally preserves public
partial-updater semantics and validates post-updater live state. No new generic patch action is exposed.
The private completed-command publisher receives the exact draft optionally and records actual History
reachability before disposal; it does not substitute an inferred success receipt.

Independent native, production-caller and UX reviews found and repaired nonpositive Keep revisions,
public restore and awaited Close admission, stale fallback after replacement or newer Begin, numeric
Curves text Undo losing its handle, explicit recovery focus retirement, revived/cross-document feedback,
announcement-host replacement and the incorrect Properties panel name. Caller and recovery UX now read
source clear. Native rereview found an additional Close consequence: a target conflict published before
a throwing subscriber could leave editor B paired with active tab A. Only useDocumentIO is reopened for
that bounded publication/correspondence correction; the other ten products remain frozen. Close must
prove target/tab correspondence before source disposal and must preserve the existing recovery fence
when correspondence cannot be established. No new schema, resource authority or automated retry.

### A final source receipt and combined freeze (2026-10-03)

A's final eleven products are +949/-458, local `2ed0867c` imported as `255cad061` after native,
production-caller and recovery UX clearance. The last Close correction changes only useDocumentIO:
it audits applied state after native/tab/Hub/rollback notification throws, publishes one captured
target session with source removal and disposes the source only after proven editor/tab
correspondence. An unprovable pair retains the existing native quarantine plus tab busy/fence state
and source resources. Existing recovery presentation handles that exceptional boundary; there is no
new Close-specific recovery or automatic retry. Native targeted rereview is source clear.

Final manual Close outer-binding price is approximately 34 (twenty dependency-list bindings plus
fourteen other runtime names). Small local helpers read one to six outer names; this does not make
Close a small seam. One shallow source-tab snapshot and bounded tab arrays/session wrappers are
short-lived; exceptional quarantine deliberately retains its existing rollback resources. Native
setter/command changes are priced in ADR0068. Recovery UI adds a draft selector, explicit mounted
subscription, metadata intent, token/weak-witness feedback, section ref and announcement state;
observer comparisons are constant-sized and gesture previews are silent. Optional effect ScrubValue
owns one capture key listener only during its gesture. No new pixel copies, GPU allocations,
persistence schema, providers or budgets. C's scalar option now composes with its five native open
routes in this imported tree; the default paths still close Hub normally.

Mandatory A deferred readers: `editorStore.test`, ownership-laundering and release-postcondition
readers; `editorStore.publicSurface.json` adding `keepEffectDraftCurrentState`; transition/isolation,
session/tab and original selection-billing/mint/lineage/disposal assertions; ParamControl and
ToneWidgets token factories/old foreign-draft and cached-Escape expectations; histogram preview
callers; opacity/effect stack/Levels/ScrubValue and editor canaries; history recipe recorder and
manual-demonstration span callers acquiring tokens; native IO Save refusal, Library/autopilot and
C option fixtures. Preserve inherited UX249 debt separately. End acceptance must exercise zero-
revision Keep, public restore refusal/private rollback, awaited close and throwing subscribers at
every publication, restored conflicts, begin-and-settle reentry, quarantine/resource retention,
text Undo followed by typing, explicit recovery blur/focus, context feedback retirement and native
speech. Existing test material remains untouched.

Combined product freeze: `255cad0619b9fcd1785204a49f7d5ca03e872443`, 41 products +2688/-769
against `da6c308e2ac541bae011d5080bb9aea56862afb1`. Seven packages are now imported serially.
Root aligned manuals, Unreleased and protected seam prices; a separate records review corrected
one overbroad palette accessibility sentence to name only the six reviewed panel source actions.
One combined architecture/source review and final records receipt remain before closing this local
checkpoint. Every executable/native/formal/emitted qualification and main publication stays deferred.

### Combined source correction: native button Enter (2026-10-03)

Combined architecture review of frozen `07fa322f` / products `255cad061` found one cross-package
issue. A Crop preview can coexist with B's Navigator/Hub recovery buttons, G's captured sample
Copy/Save buttons and A's recovery controls. The window Crop Enter handler claimed their native
activation before click. Root adds one native-button ancestor guard inside that Crop Enter branch,
after its composition/modifier guards and before preventDefault. Enter on a button keeps its native
action; bare Enter on the Canvas keeps preview completion. The existing Crop strip guard, repeat
rule, Escape, global keymap, transform and raw Crop to Selection are unchanged. No new listener,
import, state, ref or closure binding. Add these combined native-keyboard paths to deferred acceptance.
The other integrated A–G boundaries read source clear; only this changed guard needs targeted rereview.

### Final local checkpoint (2026-10-03)

Combined architecture/source review returns SOURCE CLEAR after the single Crop native-button guard
in `b67e822d6052b5a64e2b64515700860c362bd6b9`. Final product delta is 41 files +2689/-769
against `da6c308e2ac541bae011d5080bb9aea56862afb1`. No further product correction remains in this
source review. Independent records review cleared `07fa322f` after the palette-scope wording fix;
root then records the combined guard and aligns the Crop guide and Unreleased. These records never
claim executable qualification. All seven writer checkouts and integration were clean at the local
snapshot; primary main remained clean `b2ddd3c18cad99ff3353c9f11f2af382e8aff411`. The process
snapshot found no matching Photo Editor app server, test, build or browser job. Git mutations used
disabled hooks. No test/check/scanner/build/browser/install, new test material, landing, fetch or
publication ran. Only configured Fast/priority Astra and GPT-6.1 Sol agents worked this round.

All deferred reader migrations and native/runtime/type/formal/emitted/resource acceptance above,
plus inherited UX244–250 and earlier debt, remain open for the owner's authorized end gate. This is
a source-reviewed local checkpoint; the broader improvement heartbeat remains active.
