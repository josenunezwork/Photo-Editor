# UX257 — Broader Editor Workflows

## Read first and current status

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX255/256 and relevant subsystem specs.
Starting integration commit is `437c32bbd65c98cd7770d79a0248f714e9beee71` on
`codex/agent-engine-ux`. Qualified published main remains `94eb32eaf2e58707d911c5d3901d878ed872cf7e`.
UX255 and UX256 are implemented and source-reviewed locally; all their deferred acceptance and
reader obligations remain. Preserve those workflows instead of counting them again.

The owner requests broad, substantial and tasteful improvement with normal/default-service
GPT-6.1 Sol and GPT-6 Astra only. Each app-bundled CLI leaf sets service_tier="default" and may
not delegate. No priority-only collaboration routes, Luna/Terra or global settings changes.

All tests, checks, scanners, type/lint/docs tooling, builds, browsers, smoke runs, installs,
new or edited test material and landing gates remain deferred until explicit owner authorization.
Ordinary Git metadata/diffs, source reads/searches and independent source review are allowed.
Source review cannot qualify runtime behavior or publication. Commits disable hooks for that
invocation. Keep main unchanged and all new work local.

## Ownership and selection

Eight read-only discovery lanes inspect independent portions of the combined baseline:

- A: document navigation and recovery beyond Finder and Navigator view memory.
- B: organizing and locating layers/groups beyond drag, move, ungroup and mask review.
- C: text editing and Properties workflows beyond effect enablement, presets and Curves.
- D: Project Hub/Library photo organization, groups, culling and discovery.
- E: native project save/copy and file-state recovery beyond recent raster/layered export work.
- F: selection and Color workflows beyond saved-selection safety and palette intake.
- G: Agent Run plan/proposal/repair and durable continuation, preserving grants and Stop.
- H: Ask regional directions, demonstrations, comparisons and retained preferences.

Discovery returns concrete source evidence, a coherent user workflow, exact candidate files,
native boundaries, retained resources/capture estimates and deferred acceptance. It may decline
when no worthwhile package fits. No automatic implementation grant follows discovery. Avoid
cosmetic churn, redundant investigation and generic lifecycle frameworks without a concrete need.

Root owns this spec, PLAN/index, manuals, CHANGELOG, ADR pricing, Git and serial integration.
Accepted writers own one returned isolated checkout and explicit file set. They preserve all other
work and return ownership before review/integration. Use independent source review scaled to risk,
consolidated documentation and one combined source review after serial integration. Corrections
receive bounded review without reopening unchanged packages.

Preserve exact pixels/algorithms, native Undo and resource accounting, user data, accessibility,
consent, Stop revocation, provider/Cloud boundaries and native mutation authority. Optional UI stays
within existing lazy/on-demand boundaries. Approved size budgets remain unchanged: installed
1220 kB, Agent standalone/hosted 675 kB, Agentic 710 kB, entry 340 kB, boot 700 kB and non-Agent
356/357 kB. Actual emitted costs and formal capture counts are unmeasured while testing is deferred.

## Accepted packages

### A — Retained Open Recent outcomes

RecentFilesDialog requests access, forwards File only and silently opens a generic picker on
failure; MenuBar closes before checking native availability/capacity and discards OpenFileResult.
Native openFileByMode already accepts an exact optional fourth FileSystemFileHandle and binds it
only after successful publication. UX240 explicitly excludes this separate dialog. Complete the
retained searchable-row journey with pending, access/read refusal, native refusal and deliberate
Retry Reopen/Pick Again; close only on owned opened:true. Void is not success. Portable project
routing false is not proof of failed Library import. Keep native error reporting authoritative.

Own RecentFilesDialog.tsx, new dialogs/useRecentFileReopenWorkflow.ts and recentFileReopenCopy.ts,
and MenuBar Open Recent adapter only. Root serially exposes the existing optional fourth handle
argument in CanvasActionsContext before A/E work, then E owns its separate presentation members.
Capture entry identity/timestamp and exact handle; never pair by filename. One synchronous attempt
reservation; keep its initiating control and Close mounted. Retire before each next async stage
after close/unmount. An admitted native open retains native lifetime; no claim of cancellation.
No native I/O, recent-capture/handle binding, Library, Hub Recents, Finder or recovery-storage edits.
Existing editor.file.open-recent remains manual-only, external and pinned; no manifest change.

Estimate one state/three refs/layout effect, one temporary entry/handle/File reference, no copied
bytes, capture, subscription, global listener, polling or persistence. Native file size/duration
uncapped; ordinary MRU load cap12 does not bound arbitrary props/names. Runner9–12, ownership5–8,
MenuBar adapter2–3 manual captures; report actual ADR0068 price. Estimate lazy2–4 kB/eager<0.5 kB
unmeasured. Deferred: permission/read/native false/throw, capacity/duplicates, retirement, handle
pairing, query/picker/focus/IME/speech/layout and exact native resources. Reader migrations include
dialog name/action readers, MenuBar/open-file/gateway/handle readers and UX7 recent canary. Root
manuals: documents/files, accessibility, architecture.

### B — Collect and inspect exact layer matches

filterLayerTreeTopDown already separates matchingLayerIds from contextual displayed ancestors and
descendants. Range selection intentionally includes displayed context, while native structural
normalization gives a selected ancestor authority over descendants. Add Select Matches/Add Matches
and an inspectable complete selection, then explicit Clear Filters to Organize before existing
Move/Group. Preserve current range and filtered-move refusal behavior.

Own LayersPanel selection/search mounting/callbacks only; new LayerSelectionWorkspace.tsx,
layerSelectionWorkspaceModel.ts and layerSelectionWorkspaceCopy.ts. Collect exact matches only;
zero matches refuses without clearing selection. Review numbered ancestry paths, active member,
outside-filter membership and native group scope. Remove from Selection preserves nonempty native
selection and deliberately nominates an active remaining member. No automatic group expansion,
move, grouping, reselection for old decisions, or changes to UX255 drag/UX256 mask review.

Use native setLayerSelection once, with exact rendered document/epoch/selection admission and
actual post-state correspondence after return/throw. Native active-layer change can replace the
Document without revision change and clear mask/effect/Solo targeting; preserve it. No false
unchanged claim, automatic retry, store/History/resource/algorithm or authority edits. Estimate two
states/one focus ref with layout reconciliation; O(layers/depth) metadata, worst-case quadratic path
work, no fixed layer/name byte cap or pixel/command retention. No subscription/observer/timer or
persistence. Parent6–10/dispatch8–12/focus7–11 captures; lazy3–6 kB unmeasured, not a protected parent.
Deferred: contextual rows, filters/nesting/ancestors, active removal, native refusal/reentry,
mask/Solo, focus/IME/speech and existing Move/Group Undo. Existing Layers/tree/rowwidth/store and
layer canaries retain assertions; scope new review selectors separately from treegrid rows. Root
manuals: layers, accessibility, architecture.

### C — Format a selected text range

CS3a ships run-aware rendering/import but leaves run authoring unfinished. Properties updates
layer defaults and has a native text-selection textarea, while editorStore has no range-style
action. Complete deliberate selection formatting for font, size, weight/bold, italic, width and
tracking using existing render/raster and command paths. Color/decorations are preserved, not edited.

**DEVIATION (design, 2026-10-03):** CS3a-2 proposed shared canvas selection and a dual-target Inspector
while keeping Properties content-only. This package instead captures a settled Properties textarea
range and opens explicit formatting review. No cross-surface selection registry or canvas editing
transaction change is introduced; inline selection/handoff work remains outside this scope.

Own PropertiesPanel TextEditorSection capture/launcher/default-scope labels only; new properties/
useSelectedTextFormatting.ts and selectedTextFormattingCopy.ts; new panels/text-format-lazy/ UI,
local model/copy; new lib/text/textRunFormatting.ts; editorStore declarations and one exact native
commitTextRunStyle action/checked command integration only. FontBrowser may receive a small scoped
label/result prop if necessary; permission/catalog behavior unchanged. Root owns chunk-policy
registration and all docs/Git. Do not change text model normalization/rendering, CanvasView,
automation manifest or native resource algorithms.

Capture exact document/epoch/text owner, nonempty grapheme-safe UTF-16 range/direction against
settled content. Composition, unfinished splice and retained refusal draft cannot be silently
consumed. Show phrase/owner; each field starts Leave unchanged with uniform/mixed effective values.
Patch only explicit fields; Use Layer Defaults removes only supported overrides. Preserve content,
paragraphs, geometry, box/overflow and all unrelated styles. Build disjoint spans/merge equals,
preflight the final <=256 run cap and refuse atomically instead of parser truncation. One accepted
native command uses checked text installation on Do/Undo; exact stale refusal, no-op and publication
uncertainty stay distinct. No automatic recapture/retry. Existing main controls say Layer Defaults;
Tool Options remains new-text configuration.

Estimate one review/selection, weak witnesses and small preview/patch metadata, two states/four
refs/scoped store listener; no UI pixels/commands/timers/registry. Native raster cost remains
source-sized; partition may transiently reach 2R+3 spans and grapheme work scales with content.
Family strings lack universal byte cap. Properties launch8–11, hook8–12, native5–8/build4–6/DoUndo2
captures estimated; actual protected Properties/editorStore ADR0068 prices required before landing.
Estimated eager1–3 kB/Properties1–2 kB/optional UI3–6 kB are unmeasured. Deferred: mixed/gaps/reset,
graphemes/IME/drafts, stale/locked/cap/no-op, checked install/publication exceptions, exact Undo/Redo,
round-trip/splice parity, focus/speech/layout and byte budgets. Public-store pin and text/Properties/
FontBrowser/RF2/resource/source-shape readers remain unchanged until authorized testing. Root manuals:
text, Properties, accessibility and architecture; this does not finish every CS3a-2 feature.

### E — Ordinary Save details and recovery

Menu/keyboard ordinary Save omit observers; destination and retained handles are private while
StatusBar describes the prior savepoint. Expose current native destination separately from a
historical attempt, retain pending/refusal/delivery/incomplete-publication evidence, and allow
deliberate Save again or existing Save Project As recovery. Save As unlink semantics remain visible.

Own useDocumentIO destination descriptor/returned binding only, CanvasActionsContext scalar
presentation types/members only (preserve root's optional open handle signature), CanvasView one
feedback satellite/Save adapter, StatusBar entry/lazy host, new canvas/hooks/useProjectSaveFeedback.ts,
lib/project/projectSavePresentation.ts, dialogs/ProjectSaveDetailsDialog.tsx and copy. Existing
SaveProjectAsDialog is a dependency; report a concrete need before editing it. No MenuBar/keymap,
native transaction/store/history, codec/fsAccess/Recents, command manifest or document navigation edit.

Descriptor reads current tab/handle-document/published-lineage correspondence without exposing a
handle, permission query, disk read or lineage mutation. Shared adapter invokes native Save
synchronously in the original gesture, forwards observers, preserves Boolean/rejection and Save-and-
Close authority. Preserve cleanup/receipt ordering and document/selection fences. Historical receipt
does not certify current revision or disk arrival; failed write/close cannot promise disk unchanged.
No async modal/focus opening, silent retry or compensated state. Document departure/replacement
retires presentation; late settlement cannot replace a newer attempt. Explicit recovery preserves
existing Save As drafts/terminal receipts/pending dismissal/unlink disclosure.

Estimate one metadata record/weak witness,2–4 refs/1–2 states; no new archive/Blob/File/handle/pixels,
commands/URL/timer/persistence. Text bytes and native duration remain inherited unless explicitly
capped. Descriptor6–8/feedback8–12/actions6–10 captures; CanvasView hook/adapter2–4 priced in ADR0068
before integration. Estimate total3–6 kB, eager0.5–1.5 kB unmeasured. Deferred: native permission/
write/close/publication/cleanup/observer failures, duplicate/order/retirement, unlink/recovery,
uncertain delivery, focus/IME/speech/Zen/narrow, exact archive/selection/save-and-close and budgets.
Existing I/O/refusal/SaveAs/Status/MenuBar/keymap/status/action readers remain for closeout. Root
manuals: saving/export, documents/files, accessibility, architecture.

### F — Compare captured colors without replacing working colors

ColorPanel contrast uses current foreground/background; retained samples expose Copy/Palette but
no direct comparison. Add Compare Captured Colors with two explicitly copied latest/pinned samples,
their context, text/background preview and existing contrast calculation. Opening/selecting does
no sampling. Captures stay frozen through later picks, pin updates/rename/deletion and document
changes; replace explicitly. Swap roles, clear, Copy Comparison and individual Use as Foreground/
Background complete the workflow. No atomic Use Pair, live-image/alpha/perceptual-distance claim.

Own ColorPanel import/launcher mount only; new color/CapturedColorComparisonLauncher.tsx and copy;
new panels/color-comparison-lazy/ surface/model/copy. Root owns narrow new-root registration in
vite.config.ts, scripts/chunk-policy.ts, sw-build.ts and check-bundle-budget.ts inventories, shared
with C; no cap or audit weakening. Native normalized setters retain admission/Recent semantics;
refusal or thrown publication is unconfirmed, never automatic retry. Existing palette consent,
pinned lifetimes/limits, selection/History/pixels, provider/Cloud and agent vocabulary unchanged.

Two scalar capture records with existing sampler field caps; max25 transient option descriptors.
Estimate <3 KiB string payload,4 states/2–3 refs/3 open selectors/clipboard generation; report actual.
No new timers/observers/polling/global listeners/images/Blob/URL/GPU allocation. Capture5–8/reuse6–9/
copy6–9/launcher4–7 captures; no protected parent. Estimated launcher0.4–0.8 kB/optional2–4 kB gzip
unmeasured; current non-Agent headroom is unknown and closeout must prove approved limits. Deferred:
frozen captures, exact reuse/refusal/reentry, copy failures/late completion, lifecycle/focus/IME/
speech/layout, lazy/offline first use and emitted routing. Existing ColorPanel/rowwidth/sampler/
palette/workspace and chunk readers retain their assertions. Root manuals: color, accessibility,
architecture. Radius-zero Border guidance is a separately recorded small copy issue, not this grant.

### D — Project photo discovery and review sets

Source evidence: ProjectDetail keeps one mutually exclusive DocumentCullFilter; its visible set is
filterDocumentsByCull followed by sort. Existing local capture metadata supports camera/date display
but no filtering; IMP17 records the date-filter omission. UX252 already owns Select Shown, retained
hidden selections, Cull Selected and exact selected actions. Complete a project-local discovery
workflow using those existing paths, without persistent subgroups or another batch coordinator.

Own ProjectDetail discovery/projection/visible-set/reveal regions and detailModel affected copy
helpers, plus new projectPhotoQueryModel.ts, useProjectPhotoQuery.ts, ProjectPhotoFilterBar.tsx and
projectPhotoQueryCopy.ts under ui/projects. Title query, independent flag/rating, camera and inclusive
local-day From/To criteria compose into one visible set. Keep compact disclosure and current sorting.
Missing camera choice remains an explicit empty scope; invalid/inverted dates do not broaden results.
Unknown capture facts stay explicit. Unrated/unflagged are metadata states, not proof of review.

The same projection drives grid, counts, Select Shown, ordinary Cull and Export Shown. Selected
actions still include retained hidden IDs. Reveal Hidden clears all criteria but retains sort;
Hub hits clear obstructing criteria only when needed. Empty results cannot call openCull with an
empty list (native interprets it as all). Remove Rejects remains visibly whole-project; narrowed
removal uses existing Select Shown then exact Remove Selected confirmation. No native selection,
Cull, Library store/DB, ingest/parser, save/export executor, sync, automation or canvas edits.

Estimated cost: one scalar query state/disclosure Boolean, optional focus ref; title capped at 512
UTF-16 units; transient O(N) references and K≤N camera choices, no pixel/file/handle/Blob copies.
Filtering O(N × text comparison), native sort O(N log N), facets O(K log K). No new subscriptions,
observers, timers or persistence. Hook/component estimates 6–10/8–12 captures; parent 4–8 added
bindings, not an ADR0068 protected file. Estimated 3–5 kB gzip remains unmeasured within lazy detail.
Deferred: compound/missing/stale criteria, local day/DST, project and Hub reveal, retained selection,
empty Cull, whole-project removal disclosure, IME/focus/speech/layout, readers/types and size.
Existing ProjectDetail interactions, detailModel, Hub/search and Library canary readers must be
reconciled only at authorized closeout. Root manuals: Project Hub, accessibility, architecture.

### G — Tailor ordinary Agent Run plans before approval

Source evidence: DecisionRegion mounts PlanReviewCard without its existing edit bindings; pending
review resolves only approve/decline and Workspace accepts original admission. UX27 explicitly
records AX26 controls as inert pending integration. Existing prefix/posture algebra validates
tightening, while card allowance/staging and the current OR-composed deferral need consistent
integration. Complete ordinary reviewed local/provider plans only; Instant and Autopilot unchanged.

Own AgentRunWorkspace pending review/admission/composed timing/reset bindings only; workspace/types;
run/AgentRunDecisionRegion; plan/PlanReviewCard, PlanStepBoard, planPostureFilter and relevant plan
copy functions; new plan/agentPlanReviewCandidate.ts, useAgentPlanReviewCandidate.ts and
agentPlanReviewCandidateCopy.ts as needed. One candidate uses existing edit algebra and native
admission, retained prefix and aligned preset resolutions, preserving original context/timestamp.
Candidate allowance, exact-review choices, staging and both approval surfaces describe and consume
that candidate once. Failed edits remain inspectable and refuse; never silently approve the whole
proposal. Controls say Approve through this step without promising the entire run ends there.

Selected exact review vetoes every ordinary mutation-deferral relief path, including a session
allowlist, bound to the accepted run/action using the pre-advance cursor. Preserve Block/Ask,
preset pins, drift teardown, checkpoint/proof/budget accounting. Scope edits retire old Canvas Reply
and strength release before staging the admitted prefix through the existing owner. Consent stays
explicit for the final reviewed candidate. No new preview resource or pixel-processing path.

Retain immutable postures only for that plan and exact proven repair-cursor restoration in the
same run. Clear, Stop, fresh preparation/run/continuation retire ownership. No grant/edit record
enters persistence, history/receipt recovery, provider payloads or Jobs. Do not modify native plan
algebra, execution engine, store, provider, repair ledger or persistence without returning a concrete
blocking discovery to root. This exposes existing tightening semantics, not broader authority;
Instant plan editing remains outside the package under ADR0070.

Estimated metadata is O(8) under the existing plan limit: one candidate/original pair and approved
posture record, at most one added ref beside existing pending ownership. No new global listener,
polling/timer, images, Blobs, URLs, checkpoints or retained History commands. Satellite estimates
6–10 edit/resolve and 4–7 retirement captures; protected Workspace run closure gains roughly 2–4
bindings and bridge 4–8. Report actual manual seam pricing for ADR0068 before integration; no scanner.
Estimated Agent-on-demand bytes 2–5 kB gzip are unmeasured, not budget headroom. Deferred: prefix and
allowance, exact-review despite allowlist, both one-use approvals, preview/strength retirement,
Stop/drift, repair/refund/cursor, fresh continuation, unchanged Instant/Autopilot, native resources/
Undo/pixels, accessibility and size. Existing plan/step/posture/workspace/repair/train/preset/staging/
region/consent/source-shape readers stay unchanged until testing is authorized. Root manuals: Agent
Run, architecture, accessibility; record AX26 integration scope without rewriting historical claims.

### H — Choose the property for Ask comparison

The start-taste event contains context only and runTaste prefers eligible warmth over exposure,
so mixed drafts cannot explicitly compare exposure. Existing experiment/refinement already binds
one exact instance coordinate. Add a small chooser: one property retains direct named comparison;
two offer Exposure/Warmth and current values. Merely opening/dismissing does no native work.

Own taste/tasteExperiment.ts small shared eligibility projection, assignmentEvents.ts optional
start-taste instanceId, assignmentValidation.ts exact field validation, assignmentLifecycle.ts
eligibility expression, assignmentCoordinator.ts startTaste/runTaste/dispatch selection regions;
new UI taste/TasteComparisonLauncher.tsx, tasteCopy.ts and CreativePartnerWorkspaceHost comparison
launcher region only. Exclude UX255 context, UX256 Activity/Series, region/demonstration/provider/
Library/native proof/capture/publication/resource paths. Reuse existing comparison renderer and
Keep/Stop, with no new pixel algorithm or allocation.

Validate an explicit selector against the exact retained whole-photo exposure or zero-tint warmth
base with no protection graph before interruption.begin/status/native work. Invalid/missing/regional/
unsupported explicit selector refuses; never fallback to the default. Omitted selector preserves
existing callers. Bind UI context/session/branch to what was shown, never substitute newer context.
Share eligibility across UI/lifecycle/runtime. Existing A/B/Neither/Too Similar/Done/Stop semantics
and partial-clause accounting remain. A second property requires another explicit activity; Keep
stays separate. This narrows human choice within already admitted comparison, not new authority.

Estimate chooser state/optional focus ref and at most two scalar descriptors under existing unique
kind/scope parser constraints; no new subscription/timer/observer/pixels/History/persistence. Native
favorite/two probes, three-iteration bound and 3 MP/caller-byte/scratch accounting unchanged. Launcher
4–7/host3–5/startTaste12–15 captures estimated; runTaste adds selected parameter/helper only, no broad
lifecycle extraction. Existing Agent on-demand graph; emitted growth unmeasured. Deferred: mixed and
single property, invalid/stale/region/protection, Stop/context/source change, clause/Keep/Undo/native
RGBA16F/RGBA8, refusal/capacity/Neither/Done, chooser focus/speech/layout, zero work on opening, exact
resource/byte limits. Event/coordinator/experiment/refinement/host/decision/CP continuity readers stay
unchanged until authorized testing. Root manuals: Ask, architecture, accessibility.

## Implementation and source-review receipts

This round remains local and unqualified. All leaves use the explicit default-service Sol/Astra
CLI route and return a frozen checkout. Shared connection timeouts caused retries in the same
processes; assignments were not duplicated. No executable checks or test-material edits occurred.

| Package | Local product integration | Source review and correction |
|---|---|---|
| A — Open Recent | `0454d19a0` | Sol found a shared Dialog composition-Escape gap; root adds the capture-phase IME guard. Four package files otherwise had no source blockers. |
| B — Layer selection | `119925855` | Astra found review copy implied a mask target had already changed. Copy now describes only the explicit collection/removal actions. |
| C — Selected text | `fb21179ed` | Sol found four native/capability/disclosure issues. Astra corrected them; bounded Sol readback reported all resolved with no additional source blocker. |
| D — Library filters | `3b7c8a8c8` | Sol found additive Select Shown could include hidden selections; guidance now explicitly clears selection first. |
| E — Save details | `9fd38b3f6` | Sol found lost opener ownership and incomplete unlink disclosure. The writer corrected both and bounded the new savepoint display; combined Sol UX review confirms the corrected flow. |
| F — Captured colors | `a613674a2` | Sol source review reported no blockers. Root owns first-use registration. |
| G — Plan tailoring | `55f4d314b` | Astra found indistinguishable step controls and an overbroad post-drift review promise. Controls now reference step headings/targets; copy respects independent run permissions. |
| H — Ask comparison | `dfd5dae11` | Astra found Escape missing when focus stayed on the trigger; the enclosing chooser section now handles dismissal. |
| Native file continuity | `799e09806` | Combined review exposed missing native ancestry after edits and active-layer selection. A Sol correction and independent Astra source readback resolve the finding without changing Save's correspondence guard. |

All eight packages have returned ownership and are serially integrated. E's Sol review found dialog replacement
lost the original status opener and SaveAs unlink disclosure omitted incomplete completion. Root
returned E for visit-wide focus restoration, honest unlink copy and bounded savepoint-label display.
C's review found replay could advance without a checked renderer, synchronous bridge
reentry could invalidate ownership, the model's code-point fallback was insufficient for new
grapheme-safe authoring, and Width had no raster effect. Root returned C for bounded corrections:
invocation-specific install fences, fail-closed genuine segmentation, and adjacent CSS/SVG-only
Width disclosure. No renderer algorithm expansion is granted.

C's correction writer returned frozen ownership with a per-invocation checked-install fence for
Apply and both replay directions. Initial UI admission is retired in finally; replay uses its
current native boundary and the command's expected sidecar. The guard checks document/revision,
epoch, layer/text, History, active/edit target, selected array, bridge and checked-method identities
before and after rendering. Genuine segmentation absence/throw refuses authoring; model import
fallback stays unchanged. Width now says CSS/SVG handoff only with adjacent, associated explanation.
Bounded independent source readback reported all four findings resolved, with no new source blocker.
E now retains opener ownership at the stable Save Details host across both dialog replacements,
honors other valid focus claimants, and discloses unlinking even after incomplete editor completion.

### Actual source costs and material decisions

- A: one state, three refs, one layout lifecycle and one projection memo. The exact handle remains
  retained through refusal until dismissal/replacement; a File remains transient through native
  settlement. Retired attempts can overlap newer visits until settlement. Projection is O(N) and
  may display N+1 rows. Manual row renderer19/runner8/ownership4; protected MenuBar adapter2.
- B: two states/one attempt-focus ref/one expanded-only metadata memo/two layouts/three local
  capture handlers. Weak document outcome evidence and copied IDs remain; synchronous settlement
  temporarily copies O(History) Undo/Redo reference arrays. Ancestry walks are cycle-bounded;
  invalid ancestry avoids native structural normalization. That inherited normalizer can reach
  O(M × N × D), worst-case cubic, for deep fully selected stacks. Manual parent binding5/mount10/
  selection14/organize9/reconcile7/focus4/retire1/projection4/intent2/settlement7/queued update3.
- C: three state cells/five refs, one review-scoped store listener and at most one drawer
  MutationObserver. It drains records before load completion/Apply because hidden Inspector content
  can remain mounted. Four weak native witnesses, seven summary values and a161-unit excerpt remain;
  family/name strings have inherited limits. Launch15/Apply10/load8/5/observer4; native7/build7/
  initial Do4/Undo3 manual reads. The correction reduces Do/Undo to1/1, adds install6/assert11
  and four additional linear layer searches per invocation. No added UI state or pixel allocation.
  Text rendering remains source-sized. The new public action's pin/reader
  reconciliation is explicitly deferred. No FontBrowser or text-renderer algorithm change.
- D: one scoped state object/title ref, memoized shown references and at most N+1 camera choices,
  retaining a vanished selected camera. Two native date-validity flags keep partial input restrictive;
  a reset version remounts advanced fields on Clear while preserving the title focus target.
  Manual hook10/component15/12 props; parent adds8 and removes6 runtime import reads.
- E: after correction, five refs/five React states/one load-boundary class state/five layouts/
  one passive effect/one memoized callback/one memo. One latest
  scalar observation and weak document witness, a details visit and acknowledgement remain.
  Filenames cap at1,024 UTF-16 units and reasons2,048; native duration and SaveAs draft limits
  are inherited. Descriptor7/adapter8/ownership4/settlement4/details Save10/recovery4/SaveAs3/
  status launch3/retirement3/factory3; Canvas invocation5. Stable-host focus ownership adds one
  opener element/open Boolean and an existing deferred frame on dismissal or unmount. No new
  subscription, listener or timer; clearing a remembered menu opener can cancel its existing timer.
  The new savepoint paragraph is capped at1,024 units; the legacy status aria label remains uncapped.
- F: launcher1 state/2 refs/2 layouts; body4 states/3 refs/2 layouts. One subscription exists only
  while open to retire hidden-but-mounted Color visits. Two copied records cap strings at3,548 UTF-16
  bytes; up to25 chooser records add44,350 bytes, with transient overlap during refresh. These exceed
  the initial estimate and remain metadata only. Open3/close2/reconcile3/show6/choose10/reuse4/copy7/
  focus3 manual reads. Clipboard uses one native write instead of the shared asynchronous DOM
  fallback, preventing retired focus movement; an admitted write can still settle after close.
- G: native state transitions clone steps, so exact current state owns postures; only proven repair
  restoration transfers them. A step marked exact review retains its preset preview but leaves
  strength adjustment to the later proposal review. Hook await8/executor12/edit10/settle8/
  resolver1/sharing3; Workspace run gains4 reads and reset sites one ref. O(8) metadata only.
- H: one state/ref/useId, at most two scalar choices; context adds exact view revision as a
  conservative fence. Launcher start9/click7/property5/close2/host3/startTaste13 manual reads.
  Existing favorite plus two probes, three iterations,3 MP and4 MiB scratch limits remain.

These counts are manual inventories, not measurements. No new product pixel snapshots, URL
ownership, provider transport, persistent grants or budget increases are introduced. C retains
the existing native rendering allocation; F's clipboard async context lasts until settlement.

### First-use registration

The root maps exact `text-format` and `color-comparison` names to their own non-Agent output
roots. Six exact private-module pins exclude shared font, contrast, native text and launcher code.
Both roots are enumerated into the precache builder, explicitly excluded and counted against the
existing non-Agent aggregate. An independent Sol policy review found the preload guard reads
basenames; root corrects the new bans to `text-format-` and `color-comparison-`. Existing guards,
budget constants, Agent attribution and service-worker behavior remain unchanged.
Registration commit is `fe3a2688`; the shared Dialog correction is `26678ba8`.

Runtime import inspection found both families start at explicit launch, with no private runtime
imports from their callers. Emitted routing, first-use/offline behavior and byte fit are unmeasured.
Exact-inventory readers in check-bundle-budget, vite.config.chunk-policy, chunk-policy and sw-build
tests remain unchanged for owner-authorized reconciliation.

### Combined source review

Product integration ends at `9fd38b3f6`. Root consolidated manuals, ADR prices, this receipt and PLAN
and froze `be2eca46caacea18e727a9ffe7223a428ce276db` for independent Astra correctness and Sol UX
source review. Both returned ownership. UX review confirms the corrected Save focus flow but finds
two remaining manual promises of universal exact review after plan drift; root corrects those and
the adjacent unconditional-review wording to describe current permissions and remaining limits.

The correctness review finds an inherited native file-lineage omission exposed by the combined
Open Recent, selection, formatting and Save journey. `runDocumentCommand` publications and native
active-layer wrappers can lose the exact predecessor relationship required by opened-file Save.
The file-I/O guard correctly refuses an unproven same-ID/revision replacement; it must stay strict.

Root authorizes one isolated native-store correction: own only the exact publication and replay
lineage bookkeeping in `src/state/editorStore.ts`, including legitimate active-layer wrappers.
Record ancestry at the checked native publication boundary, before subscribers can erase ownership;
never infer it from IDs, revisions, names or arbitrary store substitutions. Preserve History
checkpoint identity as its separate narrower proof, command/resource ownership, replay failure
fences and existing save correspondence checks. No public action, pixel algorithm, new persistence,
provider authority or test material is added. Report actual weak-reference/capture costs and
remaining reader obligations. Root owns documentation, Git and serial integration, followed by a
bounded independent source readback of the native correction and manual wording.

The Sol correction writer returned frozen ownership of the native store. Ordinary publication now
records ancestry only with the active command's exact source document and History. Completed
publication records it alongside the initial postimage before notification. Replay requires its
exact command, phase and source History plus the previously established file label on the current
document. Active-layer wrappers receive a separate file edge without widening their History
checkpoint proof. Existing command-ownership registration and resource failure/replay semantics
remain unchanged. Save's correspondence guard remains intact; an already deleted handle is not
recreated by this correction.

Cost: one private weak command map with an opaque label per registered command; existing weak
document associations retain no document graph, handles or pixels. Added bookkeeping is O(1).
Manual helper captures7; ordinary updater7 (previously6); completed publication and each of two
active-layer updaters gain one helper binding. No new subscription, listener, timer, Blob, URL,
backup or persistent record. Independent Astra correction readback reports no actionable source
blockers and resolves the native finding and manual wording. Root integrated the reviewed native
diff from `9b79f7bf` as `799e09806`; no further product edits follow that readback.

Existing reader obligations include editorStore lineage and agent-publication readers, resource
replay/quarantine and saved-selection History, useDocumentIO, selected text, layer selection and
Save correspondence. Native opened-file Save after edits and Undo/Redo, immediate subscriber reads,
throw/replacement, failed resource preparation, replay loss/quarantine, restored sessions, clone
rejection and fresh-canvas wrappers remain unrun. No reader or test material has been changed.

Both combined reviews and the bounded correction review have returned ownership. All accepted
packages and source-review corrections are committed locally, with manuals and cost accounting
consolidated here. No executable landing gate, browser or runtime qualification has run; main
remains untouched at `94eb32eaf`. Future heartbeats should preserve these workflows and choose new
evidence-backed packages instead of repeating this work. UX255 through UX257 share the next
owner-authorized qualification boundary.

## Deferred closeout

### Adjacent root-owned correction — zero-radius Border guide

F discovery identified a documented mismatch: selectionAdjustSummary said unchanged for every
zero radius, while native Border subtracts equal grow/shrink clones and returns an empty mask.
Root changes only that summary branch and its manual statement. The existing algorithm, command,
History and resource path remain untouched. No added state/import/dependency/capture. The existing
selection-adjust summary reader requires a changed Border expectation at authorized closeout;
no test material or executable validation runs now. Combined source review included this edit and
reported no source blocker.

### Adjacent root-owned correction — composition Escape

A's reviewer traced the installed Radix capture-phase Escape callback to shared Dialog. A composing
search could dismiss the retained Open Recent workflow before a field's bubble handler ran. Root
prevents dismissal for native isComposing or keyCode229 at that callback, retaining ordinary Escape
and active numeric-draft handling. No new state/listener or product authority. Existing Dialog/IME
readers and actual native composition acceptance remain deferred; combined review included the seam
and reported no source blocker.

When the owner authorizes testing, reconcile the specifically identified existing readers without
weakening assertions, freeze the combined UX255 onward tree and run the shared repository gate and
required native/artifact acceptance. Keep typing, source contracts, unit/browser results, real
focus/IME/speech, persistence/reentry/failure behavior, native pixel/Undo/resource correctness,
bundle limits and publication evidence distinct. No source-only receipt substitutes for that gate.
