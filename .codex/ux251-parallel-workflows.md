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
   current revision is transient negative, atomically publish a content-identical positive-revision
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

## B. Document navigation and recovery — discovery only

Reserve no native store/effect or `useDocumentIO.ts` edits. Concrete non-overlapping ownership
and implementation admission follow the specialist's completed source design.

## C. Project Library open/recovery ownership — discovery only

Reserve Project Detail workflow; UX246 restore semantics remain intact. Concrete ownership and
admission follow the complete design.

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

## F. Crop completion — discovery only

The discovered Enter-on-Cancel route to global commit requires a complete bounded contract.
No native pixel/transform policy change is implied. Concrete ownership follows final design.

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
