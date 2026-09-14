# UI round 4 — say what you are acting on, and open on what matters (2026-09-14)

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, and
`docs/agents/e2e-discipline.md`. The three preceding rounds are
`ux-20260912-editor-experience.md`, `ux2-20260912-workflow-clarity.md` and
`ux3-20260913-editor-chrome.md`; read round 3's Outcome before assuming any premise about
the menus, the launcher seat, the viewport rule, the dialogs, the dock or the tokens still
holds. ADR 0068 governs the seven large files: edits inside them are fine, decomposition is
never a goal.

## Baseline and request

The owner asked to keep improving the interface in a loop. The checkout starts clean on
`main` at `dc2f3685`, with round 3 landed and its gate green. Delivery is local; no push or
deployment is requested.

## Ground truth from the orchestrator's tour

Measured on 2026-09-14 against the dev server with a fresh profile and the bundled layered
sample, Pro at 1280 × 720 unless stated.

1. **Export for Web** renders the Width field as `160(` and Height as `100(` — a four-digit
   document dimension does not fit, so the user cannot read the size being exported. The
   dialog is 696 px tall in a 720 px viewport and its right column scrolls, with the
   Responsive Size Queue header at the fold.
2. **The same dialog opens on a picker of nothing**: SAVED PRESET with "No saved presets
   yet" and a disabled Save sit above OUTPUT (file name, format, matte).
3. **The Inspector opens on a feature the session is not using**: "DIGITAL LAYOUT / No
   layout frame / Add frame" precedes a truncated "Adjustments & …" header over
   "CINEMATIC GRADE…", followed by a permanent two-line Solo explainer.
4. **Pro dock panel heights** at 1280 × 720: Color 1295 px and scrolling, Layers 587,
   History 397, Navigator 391, Scopes 344, Channels 316.
5. The Pro dock's groups are named "STACK, HISTORY & COLOR" and "INSPECTOR & PRECISION".
6. **The Project Hub's rendered body text begins with the editor's rulers-and-guides
   sentence**, before any of the product's own content.
7. **Zero page errors** across the hub, the editor, the Inspector, five dock panels, the
   Export dialog and a text layer.

Ten read-only Opus reviewers then surveyed the Inspector, the precision panels, the Project
Hub in depth, saving and interchange, canvas feedback, text and vector authoring, painting,
empty and error states, the scheduled accessibility sweep, and a re-screen of round 3's
fifteen carry-forward candidates. They returned 69 proposals; a designer-judge deduped,
screened them against the merged tree and bucketed the survivors.

## Design brief (binding on every lane)


Round 3's rule was "the chrome must not lie, and it must not stand on the picture." Six
days on, the chrome no longer lies about ITSELF. What this survey found is that it still
mis-states the OBJECT — and it still opens on the wrong thing.  Round 4 enforces three
principles.  1. NAME THE THING YOU ARE ACTING ON. Ten reviewers independently found the
same shape: a control that is correct in the abstract and wrong about its target. A live
text layer's row tooltip says "Raster layer". Five effect rows offer five identical
"Delete node" buttons. Heal's guide pill advertises Aligned/Flow/Spacing — three options
the Heal bar does not render and the heal code never reads. Delete Project promises "The
original files stay on your device" for a project whose snapshot tiles are the only copy
of those pixels. Solo is greyed out and says "Select an effect" about the effect the
panel is visibly showing as selected. Cull opens the whole project in storage order
after the user narrowed the grid. In every case the fix is to derive the string from the
thing rather than from its category — and in almost every case the truthful helper
already ships one function away (layerTypeLabel, vectorLayerKindLabel, selectedNode, the
per-document Remove branch, the manual's own heal sentence). Invent no copy this round;
reach for the sibling that is already right.  2. THE FIRST SCREEN BELONGS TO WHAT THE
USER BROUGHT. G1, G2 and G3 are one finding measured three times. The Inspector opens on
"DIGITAL LAYOUT / No layout frame" for a feature this session is not using. Export for
Web opens its right column on a picker of presets the user has never made, while the
Width field renders "160(" because a four-digit document dimension does not fit.
Precedence is a design decision, and today it is accidental — sections sit where they
were written. Order by the decision the user is actually making, and give the fields
that state the result enough room to state it.  3. ONE GESTURE, ONE UNDO ENTRY. Dragging
a Drop Shadow Distance slider mints ~35 History commands; the Angle range mints
hundreds; typing "2.5" into any of 143 effect parameters mints two and clearing the
field snaps the value to its minimum. Round 3 settled this for dialogs and round 2 for
property sliders; the Inspector's own two hot paths were left behind, next to
BlendIfWidget and DraftNumberInput, which are the shipped answers. Undo must be able to
reach the pre-drag look.  Underneath all three: G7 recorded zero page errors across
every surface toured. Nothing here is a crash. Every item is a sentence that is false, a
control that cannot be reached or read, or a state the user cannot get out of — and per
G8, taste alone did not qualify this round.


## Coordination and constraints

Each lane runs in its own isolated worktree with cloned dependencies and the file ownership
below. Root owns this spec, its index, `CHANGELOG.md`, `docs/manual/*`, `PLAN.md`, serial
integration, the landing gate, and browser verification.

1. Preserve what rounds 1-3 shipped unless a verified problem requires a bounded correction.
2. Retain theme tokens, the Essentials/Pro distinction, and every copy convention in
   `AGENTS.md`. No lane needs a token this round; a lane that thinks it does has a defect in
   its plan and must stop and report.
3. Keep document, history and resource semantics, command ids, consent and execution gates
   unchanged. Presentation grants no file, provider or agent authority.
4. Do not alter image algorithms, dependency versions, npm scripts, lazy routing or bundle
   limits. Headroom at the round's base: install-precache 1096.60/1126 kB gzip, boot
   524.48/700, entry 203.43/340, non-Agent on-demand 346.05/351.
5. One writer per checkout. `CanvasView.tsx` has exactly one writer this round — lane J —
   and every other lane carries it in `forbiddenFiles`.
6. Lanes run scoped Vitest, scoped ESLint and `npm run typecheck`; they do not run
   Playwright. New browser specs are listed with `--list` and executed by root.
7. Root integrates serially, hunts cross-lane contradictions in the browser, then freezes
   executable source for the shared final checks.

## Selected implementation


### Lane A — Inspector: one meaning of "selected", one undo entry per drag (L)

PropertiesPanel.tsx is a single-writer file and four independent high-value defects live
inside it, all about the panel disagreeing with itself: the header shows an effect as
selected that Solo calls unselected, a style drag floods History, the row actions do not
name their effect, and the panel opens on a feature the session is not using.
editorStore.ts and layerStyleMeta.ts are pulled in only by the coalescing change and
belong with it.

- e1-solo-dead-on-layer-select: Solo is dead on every freshly selected layer while the
panel shows that layer's first effect as selected.
- e1-style-slider-history: A layer-style slider drag mints one History command per step;
Undo cannot reach the pre-drag look.
- e1-row-action-labels: Duplicate and Delete on an effect row never say which effect
they act on.
- E8-1+e1-layout-frame-owns-the-top: A digital layout frame is the first thing the
Inspector shows for every layer, and for no layer at all.
- e1-effect-card-permanent-copy: The effects card stacks two permanent copy blocks,
including a second empty state under the first.

Owns: `src/ui/panels/PropertiesPanel.tsx`, `src/state/editorStore.ts`,
`src/lib/layer/layerStyleMeta.ts`.

### Lane B — Inspector parameter fields, and the label that calls live text “Raster” (M)

The two Inspector parameter controls and the primitive they share are a closed set of
three files, disjoint from lane A's PropertiesPanel. Keeping the shared NumberInput edit
here rather than in lane C means exactly one lane reasons about the primitive's width
behaviour, while lane C independently fixes the export layout — see the cross-lane note
about G1.

- e1-param-numeric-draft: Every Inspector parameter number field commits on each
keystroke, and clearing one snaps the value to its minimum.
- e1-numeric-cell-empty-label+D6-4: An empty label span and a missing min-w-0 clip the
Inspector's two most-used numeric cells.
- E6-1: Live text and shape layers stop being called “Raster layer”.

Owns: `src/ui/primitives/NumberInput.tsx`,
`src/ui/panels/properties/ParameterSliderControls.tsx`,
`src/ui/panels/properties/ParamControl.tsx`, `src/lib/layer/layerMeta.ts`,
`src/lib/layer/layerMeta.test.ts`, `src/lib/layer/layerStackSummary.ts` and 1 more.

### Lane C — Export for Web and the shell: state the result, offer the exit (L)

ExportDialog.tsx carries three of the round's measured defects (G1 and G2) and is a
single file; MenuBar.tsx and AppShell.tsx are single-writer files whose remaining items
are one- and two-line edits, so they ride here rather than opening two more worktrees
for six lines.

- E4-1+E4-5: The Width and Height fields cut off a four-digit dimension, and a failed
export's reason is a single truncated line.
- E4-2+E8-5: The export panel asks for a saved preset before it asks what you are
exporting.
- E4-3: The size queue advertises eight slots and ships only four ways to fill them.
- E8-2: Creative Studio's cold-open loading state is a full-screen dead end with no
cancel.
- D3-6: The service-worker update banner cannot be put away, and sits on the status bar.
- D9-4+E9-1-menubar: Two MenuBar one-liners: the workspace toggle never says what Pro
adds, and a dead aria-label sits beside a working sr-only sibling.
- E4-6: A PSD or OpenRaster export says what the warning said, not how many there were.

Owns: `src/ui/dialogs/ExportDialog.tsx`, `src/lib/export/workspace.ts`,
`src/ui/layout/MenuBar.tsx`, `src/lib/shell/experienceMode.ts`,
`src/ui/layout/AppShell.tsx`, `src/lib/platform/swUpdate.ts` and 2 more.

### Lane D — Project Hub: say what you are deleting, walk what you were looking at (L)

All four items are truthfulness or reachability defects on the surface a user meets
before the editor, and they share ProjectDetail.tsx and libraryStore.ts. Keeping
libraryStore.ts to one lane is what forced E8-4 (library hydration failure causes) out
of this round — see dropped.

- e3-1: Delete Project promises originals that snapshot documents never had.
- e3-2: Cull walks the whole project in storage order, not the grid you were looking at.
- e3-3: A search jump into an already-open project can land on a tile the active filter
hides.
- e3-4: "Add folder…" and "Import folder" promise every image and silently stop at 200.
- E8-4: The Library says which storage failure it hit, and stops offering a retry that
cannot work.

Owns: `src/ui/projects/ProjectDetail.tsx`, `src/ui/projects/projectDeleteCopy.ts`,
`src/ui/projects/CullMode.tsx`, `src/ui/projects/browserModel.ts`,
`src/ui/projects/detailModel.ts`, `src/ui/panels/ProjectPanel.tsx` and 9 more.

### Lane F — Accessible naming: finish the sweep and add the rule that ends the class (L)

ARIA 1.2 maps a roleless div/span/p/pre to role=generic, where aria-label is PROHIBITED
— Chromium discards the name. jsdom does not implement the prohibition and Playwright's
getByLabel matches the attribute, so every existing assertion passes on markup the
browser drops. Round 3 fixed two files and recorded the rest as follow-up. This lane
finishes its own files, adds the AST contract rule, and fixes the sticky-header scroll
padding that round 3's own sticky headers introduced.

- E9-1: 48 curated sentences ride on hosts that cannot carry them; add contract rule 11
so the class cannot come back.
- E9-2: The sticky-header scroll viewports have no scroll-padding, so focus lands under
a header.
- E2-7: The History surface uses the product's curly quotes, in copy constants tests can
import.

Owns: `scripts/check-ui-contract.ts`, `src/ui/panels/ColorPanel.tsx`,
`src/ui/panels/HistoryPanel.tsx`, `src/ui/panels/LayersPanel.tsx`,
`src/ui/panels/FontBrowser.tsx`, `src/ui/panels/properties/GradientRampWidget.tsx` and
17 more.

### Lane G — Precision panels: the eyeball, the minimap and the empty state (M)

Channels and Navigator are a small, self-contained pair with one genuine state-
corruption bug (the composite eyeball silently clearing a paint restriction the panel's
own doc comment promises to preserve), one out-of-bounds pan, and three cheap
corrections. Taking NavigatorPanel.tsx and ScopesPanel.tsx out of lane F's sweep keeps
both lanes single-writer.

- E2-1: The Channels composite eyeball silently clears the paint restriction the panel
promises to preserve.
- E2-2: Clicking the Navigator minimap can pan past the document edge, and the rectangle
then stops matching the view.
- E2-5: The Navigator minimap is a fixed 240 px canvas in a dock the user can drag to
240 px.
- E2-4: The Navigator readout is a live region that announces on every pan and zoom
frame.
- E8-6: Channels is the only dock panel that goes silent when no document is open.

Owns: `src/ui/panels/ChannelsPanel.tsx`, `src/state/slices/channelsSlice.ts`,
`src/ui/panels/NavigatorPanel.tsx`, `src/lib/shell/navigator.ts`,
`src/ui/panels/ScopesPanel.tsx`.

### Lane H — Tool readouts: describe the gesture the tool actually has (L)

Every item here is one defect class measured on four tools: the status-bar Hint, the
Tool Options guide pill and the paint status chip describe a gesture, an option set or a
footprint the code does not have. They share the two pure copy modules and the three
bars that build the ToolHintContext, so they cannot be split without two writers on
ToolOptionsBar.tsx.

- e7-heal-readouts-lie: Every Heal readout describes a drag stroke with
Aligned/Flow/Spacing the tool has neither.
- e7-heal-ring-overstates-footprint: The Heal ring draws the full Size while the repair
is capped at a 96 px radius.
- E5-2: In Quick Mask the one sentence about the current tool says you are painting
pixels while every stroke writes the selection mask.
- E6-3: Direct Selection — the tool whose only job is path editing — shows "Ready" and
never states its precondition.
- e7-brush-size-clamp-split: ] runs the brush to 512 px while the only slider stops at
256, and one ArrowDown then halves it.

Owns: `src/lib/shell/toolHints.ts`, `src/lib/shell/toolStatus.ts`,
`src/lib/shell/brushCursor.ts`, `src/lib/shell/keymap.ts`,
`src/ui/layout/ToolOptionsBar.tsx`, `src/ui/layout/StatusBar.tsx` and 1 more.

### Lane I — Canvas gesture refusals: say it again when the situation is new (M)

useCanvasInteraction.ts is the single busiest shared file in the canvas and three
refusal defects live in it, all the same shape: the code knows exactly why it refused
and the user is told once, or not at all. Isolating it to one worktree is what lets
lanes A, D and H run in parallel.

- E6-2: The one sentence that explains live text and shape content is shown once per
session, then the tool goes silent forever.
- E6-4: Clicking a locked text layer with the Text tool does nothing and says nothing.
- e7-clone-refusal-toast: Clone's refusal toast tells the user to Alt-click the tool,
not the canvas.

Owns: `src/ui/canvas/hooks/useCanvasInteraction.ts`, `src/ui/canvas/textEditCopy.ts`.

### Lane J — CanvasView: the ring, the hub description, and the states with no way out (L)

Nine verified defects were dropped by the judge for one reason only: this round gave
CanvasView.tsx no writer. ADR 0068 forbids DECOMPOSING that file, not editing it, and a
single dedicated lane has no conflict to avoid — every other lane lists CanvasView in
forbiddenFiles. Six of the nine land here; E4-4 and E5-7 stay deferred because they span
another lane's file, and E6-6's one CanvasView line is applied by root after lane I
ships its constant.

- e7-effect-brush-ring: Give the four effect brushes the size ring their registry family
declares.
- E5-3: The Project Hub stops being described by the editor's ruler-and-guide
instructions.
- E5-4: The canvas Actual size control stops wearing the glyph that means Fit selection
in view.
- E5-6: A focused or snapped guide is visible: double the stroke, and give the hit strip
a focus ring.
- E8-3: A browser without WebGL2 is told what actually fixes it, and a transient wait
stops looking like a verdict.
- E8-7: A failed or dismissed restore says the checkpoints are kept.

Owns: `src/ui/canvas/CanvasView.tsx`, `src/ui/canvas/engineErrorCopy.ts`,
`src/ui/canvas/overlay/overlayPainters.tsx`,
`src/ui/canvas/overlay/overlayPainters.test.tsx`,
`src/ui/canvas/recoverySessionCopy.ts`, `src/lib/shell/guides.ts` and 4 more.

### Integration order and the contradiction hunt


Merge serially into `main` in the order A, B, G, I, H, J, D, C, then F last — lane F's
new contract rule asserts the whole shipping tree is clean and its population spans
files owned by A, C, D, G and H, so it cannot pass until they have landed. Lane H merges
before lane I: H exports the quick-mask refusal sentence that I repoints at. Run `npm
run typecheck` and the merged lanes' focused tests between merges. After lane I lands,
root applies E6-6's one CanvasView line (the inline text strip's ⌘/Ctrl+Enter constant).

Then hunt, in a browser on the merged tree: (1) the export Width/Height fields and every
NumberInput in Tool Options and the Inspector at 375 px and 1280 px, since lanes B and C
fix the same symptom by two different causes; (2) two History entries, not one, after a
layer-style drag followed by an effect-parameter edit; (3) the Inspector and Channels
together after a layer change with a paint restriction active; (4) lane F's rule run
against the fully merged tree, never against F alone; (5) the export column's queue row
after its move; (6) the brush ring following the pointer for Dodge/Burn, Sponge,
Blur/Sharpen and Smudge, and clearing on pointer-leave.

Receipts that must pass byte-unchanged:
`transientDocumentPreviewWiring.contract.test.ts`'s five-aria-live-channel slice,
`protectedLayerGesture.test.ts`'s token-order pin, the nine `getByLabel('Current
proposal review')` assertions, `ProjectPanel.test.tsx`'s zero-document delete sentence,
the cull 'N of M' counter text, `toolStatus.test.ts`'s CROWDED_THE_HINT ordering, the
three MenuBar pins, `vectorToolWiring.test.ts`'s no-generic-hint assertion, and the
exact string 'Switch to Pro workspace. Current workspace: Essentials.'


## Verification

On the integrated source run Node 24 `npm run verify`,
`npx vitest run --no-file-parallelism`, then the default and Agent Run Playwright suites
sequentially with `--workers=2`, then `vite-node scripts/check-bundle-budget.ts` against a
Node 24 build. Record exact totals, skips, exits, revisions, browser observations, scope
exclusions and remaining qualification limits. Evidence logs belong under
`/private/tmp/photo-ux4-evidence-20260914/`.

## Outcome

All nine lanes shipped the items they were briefed, with 37 dated deviations recorded
below. Root merged them serially with zero conflicts, applied the cross-lane edits, ran
the browser contradiction hunt, fixed what the gate found, and landed the round on
`main`.

### Verification evidence

Final executable source `6597505f` on Node 24.20.0: `npm run verify` exit 0; full serial
Vitest **18,234 passed, 32 skipped across 1,454 files** in 554.47 s; Agent Run
Playwright **253 passed** in 10.4 minutes and default Playwright **165 passed** in 5.6
minutes, run sequentially with two workers; bundle gate on the Node 24 build: entry
205.05/340, boot 534.02/700, install-precached 1099.55/1126, Agent on demand 628.76/642,
non-Agent on demand 346.02/351 kB gzip, shape guard, WASM allowlist and install-precache
inspection all clean. Logs: `/private/tmp/photo-ux4-evidence-20260914/`.

Root browser checks on the merged tree at 1280 × 720, each one a thing no harness in
this repo can settle: Direct Selection's new guide pill renders without pushing the Tool
Options overflow chevrons (zero chevrons, no overflow); the Tool Options pill sentences
appear in Chromium's own accessibility tree over CDP, which is the only authority on the
question, because jsdom does not implement the ARIA 1.2 naming prohibition and
Playwright's locator engine matches the attribute rather than the computed name; all
four effect brushes draw the on-canvas ring; and the Project Hub's canvas guide
description is empty on first load and after navigating back from the editor, while a
document still gets it. Zero page errors throughout.

One reading corrected during that pass: a first probe that set `hubOpen` by importing
the store from a long-running dev server reported the hub description still populated.
That is the documented HMR store-split — the imported module is a different singleton
from the mounted app — and the real navigation path shows the fix working. Drive the
product, not the store, when the dev server has been up across edits.

### What the gate found, and what it cost

Three failures, none of them a lane doing its work badly.

**A second per-tool set.** `src/model/toolRegistry.contract.test.ts` went red: lane H
declared `QUICK_MASK_REFUSED_TOOL_IDS` in `toolHints.ts`, and this repo requires per-
tool facts to live in the model layer and be read through
`toolsInFamily`/`toolHasFamily`. The contract's own message prescribes the fix, and
taking its ALLOWED escape hatch would have been wrong — the set is a plain behavioural
membership, which is exactly what a family is for. Declaring `quick-mask-paused` also
removed a duplicate that predates this round: `useCanvasInteraction.ts` has carried the
same nine ids typed through `EditorState['activeTool']` rather than `ToolId`, so the
scanner's ToolId-shaped pattern had always walked past it. Both consumers now read the
family, and lane H's text-parsing parity guard — which existed only to keep two copies
in sync — is replaced by one that fails if a hand-written list reappears, mutation-
proven and restored byte-identically.

**A gate defect older than this round.** `npm run verify` runs plain `eslint .`, and
this project's own session hygiene puts one git worktree per parallel lane under
`.claude/worktrees/`, inside the repo. A lane still on disk made the gate lint 1,054,950
problems in files that are not this checkout and exit 1 on code no commit touched — it
had already done the same to round 3's first gate run. The ignore list covered every
other generated directory; it now covers the worktrees.

**One contention failure.** A theme canary reported that the WebGL canvas never settled
into a stable presented frame, under two workers in a 165-case suite. It passes alone
and passed on the rerun; it is recorded rather than filed, since a settle timeout under
load is either a real race or a spec waiting on the wrong signal and deserves its own
investigation.

### Limits

Native VoiceOver, Safari, physical touch, OS-level 200% zoom, coverage floors, the
shipped-artifact and agentic browser suites, and live provider or hosted services were
not newly qualified. `docs/screenshots/export-for-web.jpg` is stale — the export column
reordered — and needs `npm run docs:screenshots` regenerating with the round's other
captures. Two e2e handovers were deliberately skipped as not deterministically reachable
from a spec: a real export refusal needs a device without float compositing, and holding
the Creative Studio chunk pending needs a timing-dependent route mock. Lane A's Layer
Styles browser case is unbuilt; its contract is pinned by that lane's own unit coverage.
Delivery is local on `main`; no push or deployment was requested or performed.

## Implementation DEVIATION records (2026-09-14)

Each lane recorded its dated deviations in its report; they are reproduced verbatim so
the spec stays the historical record the playbook requires. Lane H's are included from
its recovery report: its original agent was killed by a transient API 500 and the lane
was resumed in place.

### Lane A — worktree-wf_db1865f8-10a-1 @ abb7d791

> **DEVIATION (implementation, 2026-09-14): e1-solo-dead-on-layer-select is dropped — its
> premise is false on the shipping tree.** The brief's five evidence lines are all correct as
> code citations but the survey missed `PropertiesPanel.tsx:541-545`, an unconditional effect
> that selects `effects[0]` forward whenever `selectedEffectId` is null. Probed on the real path
> (add two effects, add a second layer, `setActiveLayer` back, render): `selectedEffectId` is
> null before render and equals `effects[0].id` after, and the Solo control reads `Solo preview
> Brightness-Contrast effect`, not `Select an effect to use Solo preview`. Switching layers
> again with the panel mounted keeps it correct. The refusal copy appears only for a stale non-
> null id, which no store writer produces. Worse, the prescribed fix would have broken Solo:
> `src/state/slices/workspaceSlice.ts:177` refuses a solo target whose `nodeId !==
> state.selectedEffectId`, and `CanvasView.tsx:2211` and `:2852` gate the preview identically —
> posting `selectedNode.id` while `selectedEffectId` was null would have produced an enabled
> button that does nothing, and neither file is in this lane. No source change made; two guards
> added in `PropertiesPanel.effectStack.test.tsx` pinning the reconciliation, with a mutation
> receipt.

> **DEVIATION (implementation, 2026-09-14): `setLayerStyleParam` takes the narrow options type,
> not `DocumentMutationOptions`.** The brief said `options?: DocumentMutationOptions`; the
> implementation only forwards `coalesceKey` and `undoDocument`, so the signature is
> `Pick<DocumentMutationOptions, 'coalesceKey' | 'undoDocument'>` — the shape
> `updateVectorContent` (editorStore.ts:1112-1116) already uses. The wider type would have
> advertised `isolationToken` and `recipeMintWitness` support that the body does not honour.

> **DEVIATION (implementation, 2026-09-14): the layer-style gesture has one `endGesture`
> callback, not separate `begin`/`commit` bodies.** The brief prescribed a `begin` that
> snapshots the document and mints the key and a `commit` that clears the ref. Minting lazily
> inside `write()` is what `BlendIfWidget` actually ships (it has no `begin` at all), and with
> lazy minting `begin` and `commit` both reduce to clearing the ref. Two identical function
> bodies produced an *equivalent* mutant (rewriting `begin` to a no-op left every test green),
> which is not a receipt. They are now one `useCallback`, and the honest mutant — a callback
> that never clears — goes red.

> **DEVIATION (implementation, 2026-09-14): the second empty state was removed, not re-
> conditioned.** The brief asked for `activeLayer.text || activeLayer.effects.length === 0 ?
> null : (…)` with fallback wording if the box survived. It cannot survive: `selectedNode` is
> `effects.find(...) ?? effects[0] ?? null`, so for a non-null `activeLayer` it is null
> **exactly** when `effects.length === 0`. The prescribed condition therefore makes the whole
> branch unreachable. The fallback is now `) : null}` — same behaviour, no dead branch, no
> invented copy.

> **DEVIATION (evidence, 2026-09-14): the brief's grep for `Duplicate node|Delete node` was
> wrong.** It claimed "only these four lines; no copy constant, test pin or e2e selector depends
> on them". Four other sites cite the strings:
> `src/ui/panels/PropertiesPanel.effectStack.test.tsx:204` (`getAllByRole('button', { name:
> 'Delete node' })`), `src/ui/panels/PropertiesPanel.admission.test.tsx:36`
> (`getByRole('button', { name: 'Delete node' })`), and `docs/manual/adjustments.md:464-465`
> (both strings, in the effect-row control table). Both tests were updated to the new names as
> part of the item; the manual lines are root-owned and are reported under manualUpdates, as the
> brief asked.

> **DEVIATION (test infrastructure, 2026-09-14): driving a `ScrubValue` drag in jsdom needs a
> local `PointerEvent` polyfill.** jsdom defines no `PointerEvent`, so Testing Library falls
> back to bare `Event` (`@testing-library/dom/dist/events.js:56`) and silently drops `clientX`
> and `button` — a scrub fired without one reads as a click that never moved, and the first
> draft of the drag test failed with the value unchanged.
> `PropertiesPanel.layerStyleHistory.test.tsx` stubs a `MouseEvent`-derived `PointerEvent`,
> which carries both. Noting it because the existing `ParamControl.test.tsx` /
> `ToneWidgets.test.tsx` pointer tests drive the Radix slider root rather than a `ScrubValue`,
> so the trap is unrecorded elsewhere.

> **DEVIATION (evidence, 2026-09-14): one cited line number was off by one.** The brief listed
> the roleless `aria-label` sites as `:1385, :1403, :2061, :2095, :2745`; on the spec commit
> they are `:1385, :1404, :2062, :2095, :2746`. All five are real and all five are fixed.


### Lane B — worktree-wf_db1865f8-10a-2 @ b938bd74

> **DEVIATION (implementation, 2026-09-14): the cleared-field failure mode is real but lands on
> 0, not on the minimum, for a symmetric range.** The brief states that `clampFinite` maps a
> non-finite input to `min`, so clearing an Inspector parameter field 'jumps the parameter to
> its minimum', and that typing a leading `-` gives `Number('-') = NaN`, which 'snaps Exposure
> to −8 and repaints the image black'. Verified against the shipped code: an `<input
> type="number">` reports an unparseable entry as the empty string, not as the raw text, so the
> handler received `Number('') === 0` — which is finite and never reaches clampFinite's non-
> finite branch. Measured with the new guard run against the pre-change source: clearing
> Exposure (range −8…8) moved it to **0**, not −8 (`AssertionError: expected +0 to be 0.25`).
> The defect is unchanged in kind and severity — an intermediate keystroke moves the committed
> value and spends a History entry — and for the many registry parameters whose minimum is above
> zero (radius, size, amount) the landing value genuinely IS the minimum, because
> `clampFinite(0, min, max) === min` there. Only the Exposure figure in the brief is wrong. Item
> built as specified; the new test asserts the parameter does not move at all rather than
> asserting a particular wrong landing value.

> **DEVIATION (implementation, 2026-09-14): the array field's prescribed aria-label would have
> duplicated its own slider's accessible name.** The brief prescribes `aria-label={spec.label +
> ' ' + label}` for the ArraySliderControl number field. That string is byte-identical to the
> accessible name the adjacent `EffectDraftSlider` already carries on the same row
> (ParamControl.tsx:156, `label={spec.label + ' ' + label}`), so the row would ship two controls
> with one name — the exact accessible-naming class lane F is closing this round. Used
> `spec.label + ' ' + label + ' value'` instead: the `' value'` suffix is what the sibling that
> is already right (ScalarSliderControl, ParameterSliderControls.tsx:105) uses to distinguish
> its field from its slider, so this reaches for the shipped pattern rather than inventing copy.
> The field previously had no accessible name at all, so this is strictly additive;
> `screen.getAllByRole('slider')` and the `input[type="number"]` DOM walks that existing tests
> use are both unaffected.

> **DEVIATION (implementation, 2026-09-14): the DraftNumberInput swap is not confined to the
> lane's three files — it invalidates three assertions outside my ownership, not one.** The
> brief's risk note says 'The DraftNumberInput swap rewrites one existing assertion — update it,
> do not delete it.' `ScalarSliderControl` has a second consumer the brief does not mention:
> `ToneWidgets.tsx:62` renders it for the Levels **Gamma** row. Two unit assertions and one
> browser assertion therefore drive a now-drafting field with `change`/`fill` and expect an
> immediate commit: `src/ui/panels/properties/ToneWidgets.test.tsx:117` ('settles an active
> Gamma slider before its direct numeric command'),
> `src/ui/panels/PropertiesPanel.effectStack.test.tsx:192` ('edits the selected node parameter
> through the numeric control', which reaches the field by walking up from a slider to
> `input[type="number"]`), and `tests/e2e/levels-slider.editor-canary.spec.ts:255` ('Gamma blur
> commits its slider before the direct numeric command'). All three are one-line mechanical
> additions of a blur/Enter; none is a behavioural regression. None of the three files is in my
> positive ownership list, so I did not edit them — the exact edits are in handoverAssertions
> and blockers. **This lane's merge leaves those two unit tests red until they are applied.**

> **DEVIATION (documentation, 2026-09-14): two cited line numbers drifted by one in the ux3
> landing.** The numeric cell is at ParameterSliderControls.tsx:105-113 (brief: :104-113) and
> the bare array input at ParamControl.tsx:157-165 (brief: :156-165). Every other cite verified
> exactly as stated: NumberInput.tsx:61/:70 unconditional span, NumberInput.tsx:39/57/69 no
> min-w-0, layerMeta.ts:29 LayerMeta without text/vector, layerMeta.ts:570 the literal 'Raster
> layer' return, layerMeta.ts:498-516 layerTypeLabel, layerStackSummary.ts:176-190 the missing
> vector branch, statusBar.ts:40-57 the helper that already handles both, mathUtils.ts:9-11
> clampFinite, exactly two `label=""` call sites in src, and no DraftNumberInput anywhere under
> src/ui/panels/properties. No behavioural consequence.


### Lane C — worktree-wf_db1865f8-10a-3 @ 9c8d9f5b

> **DEVIATION (implementation, 2026-09-14): the OpenRaster summary does not prefix `path`.** The
> brief (item 7) said "Do the same in `openRasterWarningSummary` using `path` in place of
> `layerName`." That is wrong about what `path` holds. On the EXPORT side `addWarning`'s fifth
> argument is `layer.id` (openRaster.ts:761, :765 → :1182-1190), so `path` is an internal id
> such as `warped` or `shape` (asserted as such at openRaster.test.ts:275 and :1069) — and those
> same export messages already quote the layer by name (`Layer "Sky" has 2 layer style(s)…`). On
> the IMPORT side `path` is an XML coordinate built as `${path}/${childName}[${index+1}]`
> (openRaster.ts:856), e.g. `stack/layer[1]`. Neither is a name the user recognises, so
> prefixing would name the thing twice — once with something that names nothing — which is the
> exact failure principle 1 of this round bans. Built instead: the OpenRaster summary leads with
> the warning's own message and keeps the `· +N more` tail and the 160-character cap. The PSD
> half of the item is unaffected: `PhotoshopWarning.layerName` really is the discarded, user-
> facing half of the record (photoshop.ts:2632) and its messages never name the layer, so it is
> prefixed as specified.

> **DEVIATION (implementation, 2026-09-14): there is one strict `toEqual` block for
> `experienceModeToggleMeta`, not two.** The brief (item 6) said "update the two strict
> `toEqual` blocks for the new field." A repo-wide grep for `experienceModeToggleMeta` finds
> exactly five references (MenuBar.tsx:84 and :3582, experienceMode.ts:191,
> experienceMode.test.ts:11 and :159) and exactly one `toEqual` assertion, at
> experienceMode.test.ts:159. That single block was updated with `nextDescription`, and the
> additional cross-surface assertion the brief asked for was added alongside it in both
> directions (essentials→pro and pro→essentials).

> **DEVIATION (implementation, 2026-09-14): the Creative Studio cancel control takes focus on
> mount.** The brief specified the header, `aria-busy`, the spinner class, the IconButton and
> the Escape handler, but not focus. An `onKeyDown` on the surface only fires while focus is
> inside it, and unlike the Agent surface — whose focus comes from `AgentWorkspaceModalFrame`'s
> focus scope (AppShell.test.tsx:293-313) — the Studio fallback has no such frame, so the
> specified Escape handler would have been unreachable by keyboard. `autoFocus` on the
> IconButton makes the specified exit actually work; the test asserts it.

> **DEVIATION (implementation, 2026-09-14): the Add size tooltip adapts when the control is
> disabled.** The brief specified the single sentence 'Queue another export size'. That sentence
> is what ships in the ordinary case, but a disabled native button never shows a Radix tooltip,
> and the immediately neighbouring Remove control in the same section already ships the adaptive
> form (ExportDialog.tsx:1060: '16-bit TIFF locks the size queue' / 'Keep at least one export
> size' / 'Remove this export size'). Add size follows that shipped sibling: '16-bit TIFF locks
> the size queue' when deep colour, 'The export queue is full' at eight targets, 'Queue another
> export size' otherwise. All sentence case, no trailing period, no new token.


### Lane D — worktree-wf_db1865f8-10a-4 @ b4e7233b

> **DEVIATION (implementation, 2026-09-14): E8-4's "classify it by exact match against those
> constants" cannot classify the commonest case.** The brief assumes every hydration rejection
> carries one of libraryDb's four envelope messages. It does not. `hydrateLibrary` awaits
> `loadProjectsStrict`, `loadRecentAssetsStrict` and `loadPendingProjectSeriesCleanupV1`; the
> first two guard BEFORE the envelope and throw their own per-operation sentences — `'IndexedDB
> is unavailable; Library projects cannot be loaded.'` (libraryDb.ts:1240) and `'IndexedDB is
> unavailable; recent Library assets cannot be loaded.'` (:1728), with `requireIdb` (:439) a
> third shape — and `loadProjectsStrict` is first in the `Promise.all`, so on a browser with no
> IndexedDB the rejection NEVER equals `LIBRARY_DB_MESSAGES.unavailable`. Verified by probe: the
> caught error is `Error(IndexedDB is unavailable; Library projects cannot be loaded.)`. Exact-
> matching the envelope constant would have classified the one permanent, retry-proof cause as
> `unknown` and kept the dead Try Again button — the exact defect the item exists to remove.
> Built: libraryDb now also exports `LIBRARY_DB_UNAVAILABLE_PREFIX` and
> `isLibraryStorageUnavailableError()`, and the four guard sites build their (byte-identical)
> messages through one private factory so the prefix is generated rather than retyped. `blocked`
> genuinely does come from the open path and is still matched exactly. `openFailed`,
> `transactionAborted` and `transactionFailed` are deliberately NOT matched: the envelope emits
> them only as fallbacks behind the request's or transaction's own DOMException, so matching
> them would claim a precision the envelope does not have.

> **DEVIATION (implementation, 2026-09-14): e3-4 names three directory-scan sites; there are
> four.** The brief cites ProjectDetail.tsx:778-781, ProjectsSection.tsx:242-245 and
> useDocumentIO.ts:2645. A fourth lives in `resolveDropSources` (ProjectDetail.tsx:1925 at spec
> time), the dropped-folder ingest path, with the same hard cap and the same silence. Leaving it
> out would have made "drop a 250-shot folder on a project" the one import that still stops at
> 200 without saying so. Built: `resolveDropSources` now returns `{ sources, truncated }` — one
> caller, one call site — and the drop handler raises the same info toast. Its ingest and
> decoding behaviour is otherwise unchanged. The brief's line numbers were also stale by ~25
> lines throughout (the real sites are :803, :1925 and :242), which did not affect the work.

> **DEVIATION (implementation, 2026-09-14): lane D's file-ownership list contradicts itself on
> `src/lib/library/libraryDb.ts`.** The file appears in both the MAY-edit list (added by E8-4's
> own ORCHESTRATOR NOTE: "libraryDb.ts and projectsSectionCopy.ts join your list") and,
> unchanged from an earlier draft, in the MUST-NOT list. Resolved in favour of the orchestrator
> note, which is dated later and states the reason. Edits to that file are confined to E8-4:
> exporting `LIBRARY_DB_MESSAGES`, adding `LIBRARY_DB_UNAVAILABLE_PREFIX` /
> `isLibraryStorageUnavailableError`, and routing four existing throws through one factory with
> byte-identical messages. No store, schema, version, mutation or transaction behaviour was
> touched, and libraryDb.test.ts (87 tests) passes unedited. Flagged so root can correct the
> list rather than discover the overlap at integration.


### Lane F — worktree-wf_db1865f8-10a-5 @ f67a70cc

> **DEVIATION (implementation, 2026-09-14): ColorPanel.tsx:1183 takes decision-table branch (b)
> `role="group"`, not branch (c) the brief assigned it.** The brief lists 1183 with
> 751/1322/1432 under the StatusBar sr-only pattern, but 1183 is a different shape from its
> three siblings: it is a container wrapping four keyboard-reachable `TooltipIconButton`s (copy
> summary, copy CSS tokens, save pair, readable foreground), not a numeric badge. More
> decisively, docs/manual/accessibility.md:302-304 states "Its accessible name is a full
> sentence — *Foreground #RRGGBB on background #RRGGBB contrast 4.6:1, AA*", and the brief's own
> docs line says that claim "becomes TRUE with this fix; do not rewrite it, verify it." The sr-
> only pattern leaves the element with NO accessible name at all — the sentence becomes content
> — which would falsify the very sentence root is being asked to verify. `role="group"` restores
> the name literally and gives the four buttons a named container to be entered from.
> ColorPanel.test.tsx asserts `getByRole('group', { name: /^Foreground #777777 on background
> #FFFFFF contrast/ })`.

> **DEVIATION (implementation, 2026-09-14): AutomationWorkspaceHost.tsx:306 takes `role="img"`,
> a branch the decision table does not enumerate.** This site is not listed under any letter in
> the brief. It is a `<span aria-label="Loading automation jobs">` whose only child is an `aria-
> hidden` `<Loader2>` spinner, standing in the Jobs launcher's seat while hydration runs. It is
> not (b) — there is no visible content for the label to name; it is not (c) — there is no
> abbreviated readout; and it is not (d), whose three exemplars (ColorPanel:788/873,
> GradientRampWidget:21) are all cases where the same information is visible immediately beside
> the element, which is not true here. Deleting the label would remove a state announcement
> outright. `role="status"` would restore it but adds a live region — a behaviour change the
> round's constraint 3 and the five-aria-live-channel receipt both argue against. `role="img"`
> permits the name, describes what the element actually is, and adds no live region.

> **DEVIATION (implementation, 2026-09-14): AiTreatmentRunOverlay.tsx:46 takes branch (e) — the
> attribute is deleted — rather than branch (c).** The host is `<div aria-
> label={`${previewLabel} preview unavailable`}>Preview unavailable</div>`, and it sits inside a
> `<figure>` whose `<figcaption>` already renders `{previewLabel}` as visible text one line
> above. Assistive technology therefore already reads "Before · <target name>" followed by
> "Preview unavailable": every word of the dropped label is already spoken. An sr-only copy
> would add a duplicate announcement, not a restored one, so the attribute is deleted and
> nothing else changes.

> **DEVIATION (implementation, 2026-09-14): the E9-2 header heights are derived, not measured.**
> The brief says "MEASURE the rendered header rather than trusting h-9 arithmetic." This lane
> may not run Playwright or `npm run dev`, and jsdom performs no layout, so both values were
> derived from the rendered class stack instead: `Panel.tsx:93` is `h-9` = 2.25rem = 36px with
> `border-b` inside it under Preflight's `box-sizing: border-box`, so `scroll-pt-9` is an exact
> match; FontBrowser's group header is `py-1` (8px) around a 10px line box at the inherited 1.5
> line-height = 23px, and `scroll-pt-7` (28px) clears it with 5px of daylight so a rounded line
> box or a slightly taller face cannot re-occlude. Confirming both numbers in a browser is
> listed in browserChecksForRoot.

> **DEVIATION (implementation, 2026-09-14): the CommandPalette structural assertion went into
> `CommandPalette.availability.test.tsx`, not `CommandPalette.focus.test.tsx` as the brief
> named.** The focus harness renders a single command with empty `localStorage`, so the
> favourites row, the recents row and the suggested-searches row never mount there and three of
> the four swept groups would go unasserted — a vacuous pin.
> `CommandPalette.availability.test.tsx` already seeds `FAVORITE_COMMANDS_STORAGE_KEY` and
> `RECENT_COMMANDS_STORAGE_KEY` and renders all three groups plus the result rail, so the
> assertion is load-bearing there. Both files belong to `CommandPalette.tsx`, which this lane
> owns; no sibling owns either.

> **DEVIATION (implementation, 2026-09-14): the LayersPanel render-level assertion is scoped to
> the stack-status cluster, not the whole rendered panel.** A body-wide `div,span,p,pre[aria-
> label]:not([role])` sweep fires on Radix's Slider: `SliderPrimitive.Root` renders a roleless
> `<span>` and copies our `aria-label` ("Opacity for layer Hero Glow") onto it as well as onto
> the `role="slider"` thumb. The NAME does reach the user through the thumb, so the root's copy
> is a harmless duplicate, not a dropped sentence — and it originates in `src/ui/primitives/`,
> which this lane does not own. Round 3's ToolOptionsBar assertion was scoped for exactly this
> reason and recorded it as follow-up; the scoping is unchanged here. Rule 11 does not see it
> either, because the source writes a capitalised component tag.

> **DEVIATION (premise correction, 2026-09-14): the "shipped precedent" the brief cites for
> scroll padding is scroll-MARGIN, not scroll-padding.** `PlanReviewCard.tsx:146` is `scroll-
> mt-2` on one focus target (its `<h3>`), pinned at `PlanReviewCard.test.tsx:701`. That is the
> only prior art in `src/`. The plan is unchanged — `scroll-padding` on the scroll container is
> the right tool when one sticky header must clear every target inside it, where per-target
> `scroll-margin` would have to be repeated on all of them — but root should not expect a
> matching precedent to compare against.


### Lane G — worktree-wf_db1865f8-10a-6 @ f0ea8eba

> **DEVIATION (implementation, 2026-09-14): E8-6 required one edit outside this lane's
> enumerated positive ownership — `src/ui/panels/memoizedPanels.test.tsx`.** That file renders
> `<ChannelsPanel />` with no document open and asserts the composite row button, so swapping
> the row list for the empty state makes it red. No lane brief lists it (checked lane F's
> ownership and grepped every lane-*.md: it appears only in lane G's own brief and the slates),
> so no sibling can collide. The edit is setup-only and two lines: import `createBlankDocument`
> and `useEditorStore.setState({ document: createBlankDocument(8, 8, 'Channels') })` before the
> render, plus a comment saying why. Every assertion, the memo pin, and the `resetChannels()`
> call in `afterEach` at :22 are unchanged, so the test still proves exactly what it was written
> to prove — that memo does not swallow the panel's own subscription update. Flagging it rather
> than making it silently; the alternative was to ship E8-6 with a red test.

> **DEVIATION (implementation, 2026-09-14): E8-6 also gates the stroke-summary paragraph on
> `hasDocument`, not only the row list.** The item says the sentence goes 'in place of the row
> list'. Left alone, the paragraph would sit under the new empty state asserting 'Strokes write
> every colour channel.' and explaining layer-mask and Quick Mask behaviour for a document that
> is not open — a sentence that is false about nothing, which is the class this round exists to
> remove. ScopesPanel, the named precedent, gates its caption the same way (`{hasDocument ? <p
> …> : null}` at ScopesPanel.tsx:154). Net effect: with no document the panel renders exactly
> one sentence.

> **DEVIATION (implementation, 2026-09-14): E8-6 also deletes the `disabled` plumbing from
> `ChannelRowItem`.** With the row list rendering only when a document is open,
> `disabled={!hasDocument}` can never be true, and `disabled:cursor-not-allowed
> disabled:opacity-40` on both buttons became classes that can never apply. Removed the prop,
> its type member and the four dead utility classes rather than leaving a control that claims a
> state it cannot reach. No test asserted the disabled state of a channel row (grepped `src`,
> `tests`, `scripts`).

> **DEVIATION (evidence, 2026-09-14): every substantive premise in the brief verified, but
> several line citations drift by one to four lines against the spec commit.**
> `channelsSlice.ts:34` is the field, not the doc comment (`:35`); `ChannelsPanel.tsx:38` is the
> handler's opening line, the branch is `:39`; `ChannelsPanel.tsx:35` not `:26,35` for the first
> `disabled`; `navigator.ts:~196` is `:205`; `navigator.ts:106` is `:114-115`;
> `NavigatorPanel.tsx:334` is `:332`, and the sibling `w-full max-w-[240px]` blocks cited as
> `:381,400,443,457` are `:363,378,436,457`. Only `NavigatorPanel.tsx:360` (the inline style),
> `:457` (role="status"), `:389` (the roleless span) and `ScopesPanel.tsx:133` were exact.
> Nothing was built on a false premise; recording the drift so a reviewer re-reading the brief
> against the merged tree is not misled.

> **DEVIATION (evidence, 2026-09-14): E2-1's premise is stronger than the brief states — the
> shipped manual already documented the corrected behaviour.** `docs/manual/color-
> management.md:425-428` reads 'Turn the RGB row's eye back on and the canvas returns to full
> colour while your stroke still writes only the channel you selected — which is how you paint a
> channel while watching the result.' The code contradicted the manual, not merely a doc
> comment. Consequence for root: the manual needs NO correction for E2-1; the fix makes the
> shipped sentence true.


### Lane H — worktree-wf_db1865f8-10a-7 @ 0e825af4

> **DEVIATION (implementation, 2026-09-14): the brief said Quick Mask makes SEVEN other raster
> tools refuse; the set at useCanvasInteraction.ts has NINE** (bucket, gradient, clone, heal,
> dodgeBurn, sponge, blurSharpen, smudge, liquify). Built against nine and pinned:
> toolHints.test.ts asserts QUICK_MASK_REFUSED_TOOL_IDS.size === 9.

> **DEVIATION (implementation, 2026-09-14): neither prescribed route for the heal limits was
> taken.** Importing SPOT_HEAL_MAX_RADIUS would pull the tool module into the chrome chunk; a
> brushCursor-local constant would duplicate the two numbers item 1 also needs in toolStatus.ts.
> Shipped one small module, src/lib/shell/healReadout.ts, mirroring both constants with
> healReadout.test.ts importing both sides and asserting them equal — the pinned-local route in
> spirit, with the measurement question answered by not incurring the cost.

> **DEVIATION (implementation, 2026-09-14): item 4 listed five ToolHintContext edit sites; there
> are three object literals.** Toolbar.tsx builds one shared hintContext that its three
> toolTooltipMeta calls consume, so one edit covers all three; ToolOptionsBar's literal is at
> :166, not :160.

> **DEVIATION (recovery, 2026-09-14): item 4 was left half-wired by the agent that died.**
> ToolHintLayer.vector was added and filled in at ToolOptionsBar only; with StatusBar and
> Toolbar leaving it undefined, Direct Selection announced its precondition on the very shape
> layer whose anchors it can drag, everywhere except the options bar — worse than before the
> item. 12eb6cc4 passes Boolean(activeLayer.vector) at both remaining sites and pins both.


### Lane I — worktree-wf_db1865f8-10a-8 @ d353d1f2

> **DEVIATION (implementation, 2026-09-14): E6-4's premise is false — the press is not silent,
> it stacks a second text layer.** The brief and the spec say a Text-tool press on a locked text
> layer 'does nothing and says nothing' because two call sites discard `beginInlineTextEdit`'s
> boolean. Verified at source: `textLayerAtDocumentPoint`
> (src/ui/canvas/hooks/useCanvasInteraction.ts:1777-1779) already filters `layer.text &&
> !layer.locked`, so a locked text layer is never returned and `beginInlineTextEdit`'s
> `layer.locked` early return (CanvasView.tsx:4734) is UNREACHABLE from both cited call sites.
> The Text-tool press therefore falls through to `addTextLayer` and creates a NEW text layer
> over the locked one, announcing 'Text layer added · type on canvas, then commit' with tone
> 'success'. Proven by mutation: with the new branch removed, the regression test reports
> Expected '“Poster title” is locked. Unlock the text layer first.'/'info', Received 'Text layer
> added · type on canvas, then commit'/'success'. Built what the code needs instead of what the
> brief described: a `lockedTextLayerAtDocumentPoint` mirror consulted only when the editable
> lookup finds nothing, which consumes the press (the shipped comment's reason — no accidental
> second layer — now covers the locked case too), mints nothing, and names the lock. The brief's
> binding constraint is honoured exactly: the gate is `layer.locked`, and
> `beginInlineTextEdit`'s return value is still ignored. The double-click call site's premise IS
> true (it silently opens nothing) and is fixed as described.

> **DEVIATION (implementation, 2026-09-14): one re-arm effect, not one per ref.** The brief
> asked for 'one `useEffect` beside each ref that resets it when `document?.id` or
> `document?.activeLayerId` changes'. An effect whose dependency array carries `document?.id` /
> `document?.activeLayerId` without referencing them in its body is an `react-hooks/exhaustive-
> deps` error ('unnecessary dependency'), and that rule is `'error'` at eslint.config.js:160.
> Implemented as ONE effect beside the live-content ref, depending on `document`, that derives
> `${document?.id}:${document?.activeLayerId}` into `protectedHintTargetRef` and re-arms both
> flags only when that key actually changes. Same semantics, lint-clean, and it does not re-arm
> on an unrelated document revision (a preview publish mid-stroke).

> **DEVIATION (implementation, 2026-09-14): new co-located spec instead of the two named test
> files.** The reviewer named `protectedLayerGesture.test.ts` for the re-arm cases and
> `useCanvasInteraction.brushFlush.test.tsx` for the clone sentence.
> `protectedLayerGesture.test.ts` is a pure source-text pin with no jsdom environment and no
> React render; adding `renderHook` cases would have required changing its `@vitest-environment`
> and its character, and it is on the spec's byte-unchanged receipts list. `brushFlush.test.tsx`
> is about compositor upload rectangles. All nine new cases live in one new co-located jsdom
> spec, `src/ui/canvas/hooks/useCanvasInteraction.refusalHints.test.tsx`, whose subject is
> exactly this lane's — canvas gesture refusals. `protectedLayerGesture.test.ts` was run
> unedited after every change and its token-order pin passes.

> **DEVIATION (implementation, 2026-09-14): the double-click refusal does not call
> preventDefault.** The pointer-down refusal keeps the press consumed as instructed. On
> `onCanvasDoubleClick` the existing false path returned without `preventDefault`, and a canvas
> double-click has no default to suppress, so the refusal only shows the toast — the smallest
> change that removes the silence.


### Lane J — worktree-wf_db1865f8-10a-9 @ 66bd40d7

> **DEVIATION (implementation, 2026-09-14): item 5's "four existing call sites" is wrong — there
> are seven, and a second `useState` set at only four would strand a stale kind.** The brief
> names CanvasView.tsx:3024, :3027, :3069 and :3137. Verified against the tree: `setEngineError`
> is called with a message at :2536 (`errorMessage(error, 'Rendering failed.')`), :3024 (lost),
> :3028 (validating — not :3027), :3068 (degraded — not :3069), :3137 (init), :3330 (a second
> `'Rendering failed.'`) and :3352 (`'Releasing idle GPU memory failed.'`), plus
> `setEngineError(null)` at :3066. Adding a parallel kind state set at four of those seven would
> have left the other three carrying whichever kind was set last — a render failure after a
> context loss would then have rendered as a spinner with no danger frame, which is exactly the
> class of defect this item exists to remove. Built instead as a single `EngineErrorState |
> null` (`{ body, kind }`) set at every site, and the kind union carries a fifth member
> `'failed'` for the init/render/GPU-release failures the brief's four kinds do not cover;
> `'failed'` keeps today's wording, danger frame and primary Reload verbatim, so nothing the
> brief specified changed. `engineErrorCopy.test.ts` regex-scans every `setEngineError(...)`
> argument in CanvasView and fails if any one of them is not `null` or a kind-carrying
> constructor.

> **DEVIATION (implementation, 2026-09-14): item 4's "two lines, inside the existing loop"
> needed a third line outside it, or a focused guide would have thickened every layout frame.**
> `context.lineWidth = 1` is set once at CanvasView.tsx:3717, before the guide loop, and the
> `for (const frame of document.layoutFrames)` loop that follows at :3741 sets its own
> `setLineDash` and `strokeStyle` on every stroke but never a width. Setting `lineWidth = 2` for
> an active guide inside the loop therefore leaked a doubled stroke into the frame outline, the
> safe-area rectangle and every column guide painted in the same frame, until the
> `context.restore()` after the frames. Added one line — `context.lineWidth = 1;` with a comment
> — between the two loops, so the layout frames paint byte-identically to before.
> `CanvasView.viewChrome.contract.test.ts` asserts the reset appears after the helper assignment
> and before the frames loop.

> **DEVIATION (implementation, 2026-09-14): item 2's "alongside `guideAccessibleLabel`'s sibling
> copy" misplaces that function.** `guideAccessibleLabel` is defined at
> `src/ui/canvas/overlay/overlayPainters.tsx:232`, not in `src/lib/shell/guides.ts`. The
> constant was still added to `guides.ts` as the brief directs — it is in this lane's ownership,
> `CanvasView.tsx:161-165` already imports from it, and putting a canvas-only sentence in the
> painter module would pull copy into the overlay graph — with a doc comment that points readers
> at the real location of the per-guide sibling. No behavioural consequence; recorded so the
> next reader does not go looking for the pair in one file.

