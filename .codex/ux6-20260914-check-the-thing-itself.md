# UI round 6 — check the thing itself, and never spend the user's work in silence

**Status:** specification. Committed before implementation, as the playbook requires.
**Date:** 2026-09-14. **Base:** `d70ba0c3` (UI round 5 closed).
**Programme:** the final UI round. Rounds 3, 4 and 5 are recorded in `.codex/ux3-20260913-editor-chrome.md`,
`.codex/ux4-20260914-name-the-thing.md` and `.codex/ux5-20260914-finish-what-you-start.md`.

## How this round was found

Ten read-only Opus reviewers surveyed the product across nine dimensions plus a re-screen of
everything rounds 4 and 5 carried forward. They returned 70 proposals. A designer-judge deduped,
screened them against the shipping tree, dropped seven, and bucketed the remaining 63 into nine
lanes with strict file ownership.

Before any reviewer saw the tree, the orchestrator ran a measurement tour in a real browser. That
tour killed four candidate defects outright — they are recorded below as negative ground truth, and
no lane may re-propose them. After the survey, the orchestrator independently re-verified the eight
claims that anchor the round, in source and in Chromium. Those eight are settled fact.

## The round's rule

Round 6 — "Check the thing itself, and never spend the user's work in silence."

Two defect families run through all seventy proposals, and the orchestrator's eight verified anchors sit at the head of each.

(1) THE RULE MUST MEET THE THING IT GOVERNS. This repo is unusually good at writing a rule down and then asserting something adjacent to it. `CARRIES_PROSE` measures token pairs and never asks a component which pair it renders — 7 live breaches (G1, h1/h7). The 44 px dialog-action floor is guarded by `importersOf(constant).length > 0` — nine CanvasView actions are still `h-8`. `trimUndoStack` computes `keptOversizedEntry` "so it can warn instead of silently evicting" and nothing reads it; the eviction that actually happens returns `null`. `hubModel.ts` claims the shell owns no unreflected branching while `ProjectHub.tsx` inlines two of its four predicates. `PlanModeToggle` ships a documented `disabledReason` its one production call site never passes. Twenty-six refusal sentences are computed and handed to a Radix tooltip on a `disabled` button that can receive neither pointer nor focus. `snapLayerOffsetToGuides` returns which guide caught the layer and the caller takes `.offset`. `contextualActionBarDisclosureMeta` publishes a `label` nothing renders. Flatten/Stamp/Merge retain a full-document buffer and declare zero bytes for it. The fix in every case is the same shape: make the guard read the rendered tree, the emitted string, the actual signal — and where a lane adds a guard, it must be falsifiable by mutation, not by import count.

(2) NEVER SPEND THE USER'S WORK IN SILENCE. The sharpest items this round are not chrome that lies about itself; they are surfaces that quietly risk or discard work. A permanent red strip whose only control reloads the page and takes the unsaved document with it (H6-1). Close Document offering no save route to every document that is not a `.gimpshop` opened through FSA — i.e. all of Firefox and Safari — and never saying why (H8-1). "Durable" printed over storage the app never asks the browser to persist (H8-3). A second window offered the first window's live checkpoints, with Discard deleting them (H8-2). A download reported as "Downloaded", the tab marked clean and its checkpoint cleared, when the browser may have saved nothing (H8-5). A failed restore taking the recovery prompt with it until relaunch (H6-2). Undo steps evicted for memory with no announcement at all (H9-1). Save Project As severing the file link with the decision point silent (H8-4). Where the product cannot keep the work, it must say so before the gesture, not after.

Three consequences bind every lane:
- A refusal, a truncation, a cap or an eviction is an answer. Name it where the user is, in the surface's own copy module, reusing the sentence that already exists rather than inventing a second one.
- A live region carries the transition, never the ambient figure (H5-1, H5-4). Mount it at rest and empty; a persistent statement belongs in non-live text beside it.
- Focus is state. A dialog that closes, a hub that unmounts, a lazy chunk that loads — each must leave focus somewhere a keyboard user chose, and say when it cannot (h4-1, h4-2, h2-run-history-dialogs).

Bytes: the round is dominated by copy selection, class swaps, attribute additions and deletions of dead literals. Two items are byte-negative by construction (h3-hub-predicates, cf-D9-6). No lane needs a new token, a new dependency or a new script.

## Ground truth

Measured in the running app on the merged round-5 tree at `d70ba0c3`, 2026-09-14, with Playwright.
Cite by number. Several are NEGATIVE results that killed a candidate defect.

**G1 — the rule the repo wrote and does not enforce.** `src/theme/tokens.contrast.test.ts` holds
`CARRIES_PROSE`, a two-sided table recording which text token may carry a sentence on which elevated
surface. In dark mode it records `text-muted` on `bg-panel-raised` at 4.27 and NOT admissible.
Measured in the running Pro editor at 1440×900: 94 nodes render in `--text-muted`, and exactly 7 of
them sit on `bg-panel-raised`. Verbatim: "Position" (11px, Move tool options), "No metadata · not
linked", "0, 0 · 1600×1000", "274 samples", "Off", "2 styles", "Digital layout" (10px, Inspector
cards). The other 87 sit on `bg-input`, `bg-panel` or `bg-app`, where the table says muted clears AA.
The table is a unit-level contract over token pairs; nothing compares it to the rendered tree.

**G2 — target size, measured against WCAG 2.2 SC 2.5.8 including its spacing exception.** 33
interactive controls render under 24 px on an axis; only 5 also fail the spacing exception: "Show
more tools" (36×20), the Background color swatch (22×22), "Swap foreground and background colors"
(20×20), "Reset foreground and background colors" (20×20), and the "Collapse <panel>" strip
(271×20). The other 28 are conformant. **A blanket 24 px sweep is not warranted.**

**G3 — disabled controls are mostly fixed.** 17 render disabled; 14 carry the reason in their own
accessible name, which is round 5's work. Exactly 3 do not, and have no title and no
`aria-describedby`: "Save These Steps as a Recipe…", "Clear pinned picker readouts", "Pin last
picker readout".

**G4 — the type scale is essentially clean.** Over the chrome's leaf text nodes: 12px (508), 11px
(185), 10px (65), 9px (2), 13px (1). The three outliers are the app title at 13px (deliberate) and
two 9px numerics. The carried-forward "8/9 px sweep" is **two rendered elements**, not a sweep.

**G5 — spacing and radius are coherent.** padding-left 8/4/12/6/10 px with 22px×4 and 2px×3 off the
rhythm; gap 8/4/6/12; radius 6px (274 uses), pills (10), 2px (4).

**G6 — NEGATIVE.** The tool rail is not clipped. At 1280×560, 133 buttons sit below the fold and all
133 have a scrollable ancestor that reaches them. Zero unreachable.

**G7 — NEGATIVE.** Layer thumbnails are not unnamed. Every `<img>` without an accessible name carries
`alt=""` inside a host whose own name is complete.

**G8 — NEGATIVE.** Nothing is explained only by a hover title: a sweep for `[title]` without
`aria-label` or `aria-describedby` returned zero elements.

**G9 — NEGATIVE.** Zero page errors in every context: the hub, Pro at 1280×720 and 1440×900, a
375×812 touch phone, and a 1280×560 short viewport.

**G10 — a lead, not a finding.** During round 5's geometry hunt the retained-memory readout climbed
84 MB → 590 MB across repeated whole-image rotations, flips and resizes in one session. Never
measured against a baseline. Measure before claiming.

## The eight verified anchors

Re-checked by the orchestrator after the survey, read-only, in source and in Chromium. A lane may
cite these without re-proving them; a lane that contradicts one must say so with evidence.

1. **The contrast table is unenforced** (G1): 7 live breaches of the repo's own `CARRIES_PROSE`.
2. **"Durable" is a promise nothing asks the browser to keep.** `PanelDock.tsx:696` calls Projects
   "durable, named collections of documents"; a repo-wide grep for `navigator.storage.persist` /
   `.persisted()` returns zero production call sites.
3. **Undo eviction is silent, and the code says it should not be.** `src/state/history.ts:663-666`
   comments "signal the store so it can warn instead of silently evicting" and returns
   `keptOversizedEntry`; that identifier appears nowhere else in the tree. `retiredCommands` reaches
   `editorStore.ts:1873` and `:3845` only to free resources.
4. **Focus drops to `<body>`**, measured in Chromium: after opening a document from the hub, and
   after closing Preferences, Open Recent and Canvas Size. The menu that opened each dialog never
   receives focus back.
5. **Two dialogs open on their header close button** — Preferences and Open Recent — while Canvas
   Size correctly opens on its first input.
6. **A permanent danger strip whose only exit destroys unsaved work.**
   `grep -n 'commandPaletteLoadFailed' src/ui/layout/MenuBar.tsx` returns exactly three lines: the
   `useState(false)`, one setter to `true`, and the render gate. Nothing resets it. The notice
   renders one control, **Reload App**, wired to `globalThis.location.reload()`, and the sentence
   names no alternative — while the menus and every shortcut still work.
7. **Close Document offers no way to save to most users.** `canSave` is
   `Boolean(saveDocument && saveHandle)` and exactly one line binds a handle, inside
   `openProjectInDocumentTab`. Every document that is not a `.gimpshop` opened through the File
   System Access API — including all of Firefox and Safari — gets Cancel and Close Without Saving,
   and no explanation.
8. **The most frequent thing the app says is a memory figure.** `DocumentTabStrip.tsx:318-323` holds
   two adjacent `sr-only` spans carrying the same string; the second is `role="status"`
   `aria-live="polite"`. Its rest-state content is the retained-memory label, recomputed on every
   document or history change.


## The slate

| Lane | Size | Items | e2e | Scope |
| --- | --- | --- | --- | --- |
| **R6-A** | L | 8 | yes | Save, close, crash safety and the menus that reach them |
| **R6-B** | L | 9 | yes | Canvas: crash prompt, retained bytes, guide and transform affordances |
| **R6-C** | L | 6 | no | Layers panel: salience, indentation, announcement and the consequences of a delete |
| **R6-D** | M | 3 | no | History eviction, the store's byte truth, and the History panel's render cost |
| **R6-E** | L | 7 | no | Tool Options, tool status copy and the keyboard's own vocabulary |
| **R6-F** | L | 9 | yes | Focus return, toggle identity and shell navigation |
| **R6-G** | L | 7 | no | Hub, projects and the storage promise |
| **R6-H** | L | 10 | no | Agent Run and Creative Studio: busy states, standing reasons and dead describedby |
| **R6-I** | L | 4 | yes | Contract gates: prose admission, dialog titles, refusal reasons — and the Inspector |

Sixty-three items across nine lanes. Seven proposals were dropped; each is recorded below with the judge's reason.

### Dropped

- **h7-raised-surface-prose** — Merged into h1-carries-prose-never-meets-the-tree. Same
  defect (text-muted on bg-panel-raised, the pair CARRIES_PROSE records at 4.27 and NOT
  admissible), same seven measured nodes, same two-half proposal (swap the sites, then
  bridge the table to the rendered tree). h1's version carries the wider resolved site list
  and the AST rule; h7's contribution that survives into the merged item: the SliderField
  label column at ToolOptionsBar.tsx:2214 reached from twelve call sites, the explicit
  icon/glyph exclusion at the 3:1 floor, the bg-input chip exclusion, and the Inspector's
  value-weaker-than-its-own-label observation at PropertiesPanel.tsx:209/:215. Lane R6-I.
- **cf-e3-5-e3-7-hub-never-says-what-it-is-not-showing** — Merged into h3-hub-search-states-
  its-cap-as-the-truth (the 20-result slice and its missing disclosure) and h3-hub-project-
  count-is-not-the-set-it-shows (the toolbar count vs the colour-filtered grid). Same two
  defects, same files, same evidence lines. The surviving contributions: the
  searchLibraryPage shape that scores once and returns {results,total} so the ranking cannot
  drift between two exports, the Agent review inbox's 'N more waiting beyond this list.' as
  the shipped precedent, and the warning that the overflow row must stay outside the
  orderedResults coordinate space. Lane R6-G.
- **H6-4** — Merged, split across the two lanes that own the files. Its four CanvasView
  actions (10408, 10416, 10520-10522, 10803, 10813) and the alertdialog/initialFocusRef
  treatment of 'Discard Unsaved Changes?' fold into h1-dialog-action-floor-unrendered, which
  already sweeps the same file and adds the AST guard the import-count assertion never was
  (R6-B). Its two boundary controls (AppErrorBoundary.tsx:113/:120, LazyBoundary.tsx:98)
  fold into H6-3, which already owns and rewrites those two files (R6-A). Keeping H6-4 whole
  would have put two lanes in CanvasView.tsx.
- **h4-4-no-traversal-between-the-nine-menus** — Dropped on risk in a final round. Moving
  nine Radix DropdownMenu.Roots from uncontrolled to controlled state is the largest
  regression surface in the seventy, and it lands on MenuBar.tsx — the single most contended
  file this round (R6-A already carries H6-1, H8-4's prop pass, H5-7 and cf-f1 there, under
  MenuBar.memoDeps.test.ts). An onOpenChange that fails to clear leaves a menu stuck open,
  and the failure mode is a top-level chrome regression with no anchor behind it. The defect
  is real (Left/Right has never worked) and rests on no verified anchor; it is a feature
  addition rather than a rule the repo wrote and failed to check, which is this round's
  shape.
- **H5-6** — Dropped on cross-lane fan-out. The item is a single chain through four hot
  single-writer files — a new transient field in src/state/editorStore.ts (R6-D), setters in
  src/lib/shell/keymap.ts (R6-E), the sr-only region in src/ui/layout/ToolOptionsBar.tsx
  (R6-E), and the zoom-pill half in src/ui/canvas/CanvasView.tsx (R6-B) — with no owner who
  can hold more than half. A partial landing is silent: the store field is written and
  nothing renders it, which TypeScript accepts, and that is exactly the shape that shipped
  three inert chains in round 5. The one piece worth salvaging cheaply is independent of the
  chain: aria-hidden="true" on the visible zoom pill at CanvasView.tsx:10531-10535, which
  R6-B may take opportunistically under H5-4's visit if it costs nothing.
- **cf-f2-type-floor-below-10px-repriced** — Dropped: it cannot be expressed under strict
  file ownership. The 29 declarations span 13 files owned by six different lanes this round
  (CanvasView, PropertiesPanel, HistoryPanel, AppShell, PanelDock, ExportDialog,
  ProjectDetail, ContextualActionBar…) plus scripts/check-ui-contract.ts, and the gate
  clause must land in the same change as every substitution or ui:contract:check fails on
  the shipping tree — a serialization this round cannot buy. The author's own re-pricing
  against G4 is the argument for dropping: the toured Pro editor renders exactly two 9 px
  nodes, both in the History dock, and AGENTS.md's declared 12-13 px scale means none of the
  29 breaches a written contract. userValue 4 against a six-lane collision.
- **cf-r5-coarse-floor-beyond-dialog-actions** — Dropped: the proposal itself concedes it
  buys consistency, not conformance — G2 measured every control it names at or above the 24
  px minimum with the spacing exception applied (theme toggle 28, accent swatches exactly
  24x24, Export selectors 28, name fields 32). Against that, it asks for a density prop on
  ToggleGroup, a primitive shared with Tool Options where compact density is deliberate and
  where R6-E is already rewriting the bar, and it touches ExportDialog (R6-I) and three leaf
  dialogs. userValue 3, a shared-primitive change, and a real risk of moving the Tool
  Options overflow paging for no measurable user gain.

## File ownership

Verified by walking every proposal's `files` list against the nine lanes' ownedFiles. No
file appears in two lanes' ownedFiles. HOT SINGLE-WRITER FILES — final assignment: -
src/ui/canvas/CanvasView.tsx → R6-B only. Five lanes' items reach into it (H6-4 merged,
h1-dialog-titles, h1-refusal-reason, H5-6 dropped, cf-E5-7, cf-F5-3). Resolved by merging
the canvas-interaction hook INTO R6-B (so cf-E5-7's CanvasView:3733 link and cf-F5-3's
overlay pair are same-lane, not cross-lane) and by routing the remaining two as explicit
crossFileNotes in both directions. - src/ui/layout/MenuBar.tsx → R6-A only. H8-4's prop pass
was the one genuine cross-lane edge; eliminated by giving R6-A useDocumentIO.ts and both
save dialogs as well, so H8-4's whole chain (facade member → dialog prop → MenuBar pass) has
one writer. - src/ui/canvas/hooks/useDocumentIO.ts → R6-A only (H8-1, H8-4, H8-5). -
src/state/editorStore.ts → R6-D only (H9-1, cf-f9-7). H9-2 (R6-B) reads its signature at
:965-974 but writes only positional arguments in CanvasView — noted both ways. -
src/ui/panels/LayersPanel.tsx → R6-C only. cf-f9-7's store half sits in R6-D and its menu-
label half here; h4-3's one-line pass at :1634 comes from R6-E's prop. Both noted. -
src/ui/panels/PropertiesPanel.tsx → R6-I only. Contested by four items (h1-carries-prose
swaps, h7-inspector-identity-eyebrow, h4-3 call site, h1-refusal-reason site); resolved by
giving the Inspector and src/ui/panels/properties/* to the contract lane, which collapses
three would-be cross-lane edges into same-lane edits. - src/ui/layout/AppShell.tsx → R6-F
only (h4-2, h4-5, H5-3). - src/theme/* → R6-I only. No lane retunes a token; tokens.css is
edited by nobody. - src/ui/primitives/*.tsx → split by file, never by lane-within-file:
Dialog.tsx / IconButton.tsx / TooltipIconButton.tsx / Panel.tsx → R6-F; ScrubValue.tsx →
R6-E (it is the only lane adding props to it, and it adds BOTH `display` and `pointerOnly`
in one pass); dialogLayout.tsx is edited by NOBODY (its test file dialogLayout.test.ts is
R6-B's, for the AST guard only) — lanes needing the floor import the existing constant. -
scripts/check-ui-contract.ts → R6-I only. Two proposals wanted to add "rule 12" to it
(h1-carries-prose and h1-refusal-reason); both are R6-I items, so the numbering is resolved
inside one writer. - src/ui/layout/ToolOptionsBar.tsx → R6-E only (five items reached for
it). - src/ui/layout/PanelDock.tsx → R6-F (h4-5's skip target). H8-3's :696 copy line is
R6-G's sentence applied by R6-F. - src/ui/dialogs/ExportDialog.tsx → R6-I. h4-1's mirror of
the Dialog fix (R6-F) is the one cross-lane edit into it. ORPHANS AND NEAR-MISSES CHECKED: -
src/lib/platform/autosaveStatus.ts → R6-B (H6-5). R6-F's DocumentTabStrip work does not
touch it; AutosaveProtectionIndicator.tsx stays byte-unchanged and is listed under R6-B's
test files only. - src/lib/shell/keymap.ts → R6-E (cf-f8-4, cf-f4). H5-6 was the only other
claimant and is dropped. - src/ui/projects/ProjectDetail.tsx and ProjectPanel.tsx → R6-G,
with R6-I's two class/name sweeps routed as cross-file notes rather than a second writer. -
src/ui/projects/SyncControls.tsx and src/ui/hosted/* → R6-I (dialog titles), not R6-G,
because the Title Case guard and its three call-site test updates must be one commit. -
src/lib/automation/agent/layer/agentLayerStack.ts → owned by NO lane; R6-D must report
rather than edit it if cf-f9-7's default would leak into the agent path. - CHANGELOG.md,
PLAN.md, docs/manual/agent-run.md, docs/manual/adjustments.md, AGENTS.md → orchestrator-
owned; listed in forbiddenFiles for every lane that would otherwise touch them. Two lanes
owe the orchestrator a manual line (R6-H: agent-run.md:831; R6-I: adjustments.md:83) and
every lane owes changelog lines. - tests/e2e/** → no lane owns it. Six lanes' items touch
e2e-visible names (H5-7, h1-dialog-titles, h4-1, h4-2, h4-5, h1-dialog-action-floor); each
reports the file:line rather than editing a spec, so two lanes cannot collide in one spec
file.

## Integration order and the contradiction hunt

SEQUENCING. Eight lanes are independent; R6-I is not. Every rule it adds (the prose-
admission AST rule, the Title Case contract test, the disabled-Tooltip rule) turns the
merged tree RED until the lanes that own the offending files have cleared their sites. Land
R6-A through R6-H in any order, then R6-I last, and require R6-I to publish each rule's
resolved site list to the other lanes on day one rather than at landing. The direction of
failure is safe — a missing swap fails the gate rather than shipping inert — but only if
R6-I does not land first. CROSS-LANE CONTRADICTIONS TO HUNT IN THE MERGED TREE (each is a
place two lanes could ship a coherent half and an incoherent whole): 1. The word "durable",
three sites, two lanes. R6-G rewrites ProjectsSection.tsx:518 and ProjectPanel.tsx:358
behind a browserStoragePersisted() gate; R6-F applies the same sentence to
PanelDock.tsx:696. Grep the merged tree for "durable" and confirm all three now say the same
thing under the same condition. Three sentences drifting apart is worse than the word they
replaced. 2. The 44 px floor, three lanes, one rule. R6-B converts nine CanvasView actions
and adds the AST guard to dialogLayout.test.ts; R6-A converts three boundary controls;
R6-G's ingest Stop imports the constant. After merge, run the new guard and then grep
`focus-ring h-8` across src/ — it should return only non-dialog-footer controls. Also grep
for the literal text `${DIALOG_ACTION_HEIGHT_CLASS}` appearing INSIDE a double-quoted
className: that ships as a class name and type-checks clean, and round 5 paid for it once
already. 3. "Restore Previous Tabs?" — R6-B renames the CanvasView dialog title; R6-I's
dialogTitles.contract.test.ts is the only thing that notices. Verify the rename landed
before accepting R6-I. 4. ScrubValue's two new props. R6-E adds `display` (h7-compact-
number) and `pointerOnly` (h4-3) in one file; R6-I passes pointerOnly at three Inspector
sites and R6-C at one Layers site. After merge, render ParameterSliderControls and assert no
two focusable controls share an accessible name, and separately confirm ToolOptionsBar's
CompactNumber did NOT get pointerOnly (it has no sibling Slider — passing it there would
delete a real keyboard route). 5. Contrast sweep completeness. R6-E (ToolOptionsBar), R6-G
(ProjectPanel/ProjectDetail), R6-H (three Agent Run cards) and R6-I (Inspector, Channels,
FontBrowser) each swap muted→secondary in their own files. Confirm in a real Chromium at
1440x900 that the seven nodes the orchestrator measured are gone AND that no card now
renders its eyebrow and its value in the same token — flattening is the failure mode of a
correct sweep. 6. Focus restoration, two lanes, one rule. R6-F rewrites the Dialog
primitive; R6-I mirrors it onto ExportDialog's hand-built Content. Re-run the orchestrator's
own measurement on the merged tree: open and close Preferences, Open Recent, Canvas Size and
Export for Web by their own close buttons and read document.activeElement after each. All
four must return to the control that opened them; none may be BODY. Then repeat the hub case
(open the sample document → activeElement must be #canvas-workspace, not BODY). 7. Live-
region rest states. R6-F empties DocumentTabStrip's region and adds an AppShell undo/redo
announcer; R6-B rewrites the guide region. Drive a short session with a screen reader or an
accessibility-tree dump: paint a stroke, undo, nudge a guide, switch a tab. Each gesture
must produce exactly one announcement, and no gesture may produce a memory figure. 8. H8-2's
fail-open direction. The only way this item can hurt a user is by hiding a real crashed
checkpoint. Before accepting R6-A, confirm the three fallback paths (no navigator.locks, a
throwing lock manager, a lock this module itself holds) all keep the record in the list, and
that a second window still sees nothing while the first is live. RECEIPTS THAT MUST PASS
BYTE-UNCHANGED: - src/lib/library/hubSearch.test.ts:98-103 and :136-140 — the two "caps
results at 20" pins. The cap is intended behaviour; only its disclosure is being added. If
either changes, R6-G changed searchLibrary and must be sent back. -
src/ui/canvas/hooks/useDocumentIO.test.tsx:799-820 — "detaches the old backing handle after
Save Project As so later Cmd+S cannot overwrite it". H8-4 is copy-only; this test proves the
detach is intentional and must not move. - src/ui/layout/MenuBar.test.tsx:526-536 — the
fail-closed focus-ring-danger class-set guard on the palette failure notice. H6-1 may add a
Dismiss button beside Reload but must not touch that class set, and the new button must not
carry bg-danger-*. - src/ui/creativeStudio/CreativeStudioRoot.test.tsx:241, :250-273,
:275-285 — R5-A's three shipped brief-blocker guards. R6-H hoists the paragraphs; all three
must stay green with no edit. -
src/ui/automation/agentRun/run/AgentRunHistoryRegion.test.tsx:96 — asserts through the
checkpoint copy CONSTANT, not the literal, which is what makes h2-locked-intake's
composition safe. If a lane changes it to a literal, the composition has drifted. -
src/theme/tokens.contrast.test.ts's measured ratios (11.45 / 5.59 / 4.27 / 3.91). R6-I moves
the table into a module and keeps the unit test importing it; the numbers themselves must
not change, because no lane retunes a token and src/theme/tokens.css is edited by nobody. -
src/ui/panels/LayersPanel.rowWidth.test.ts:55-66 — the 184 px name-width arithmetic. R6-C
must EXTEND it to include the new indent, never relax it; the 132 px figure in its header
comment is the defect it was written against. MUTATION AUDIT (new guards only, per the
landing rule): R6-B's dialog-footer AST rule (restore one h-8 → red naming the file:line),
R6-I's three rules (revert one class swap, one dialog title, one disabled-Tooltip → each red
naming its site), R6-C's active-row fill assertion (swap the two fills back → red), R6-F's
Dialog focus-restore test (remove the rAF → red) and its panel-header test (restore items-
center → red), R6-D's eviction signal (return evictedForMemory: 0 unconditionally → red),
R6-H's Autopilot invariant case (hide the composer in the terminal branch → only that case
red). Restore every mutant byte-identically and record the receipt in the lane report; do
not re-run a lane's own mutation for acceptance. BUDGET. Entry gates are install-precached
1102.24/1126 kB and non-Agent on-demand 346.08/351 kB gzip — 23.76 kB and 4.92 kB of
headroom. Two items can move bytes across a chunk boundary rather than merely adding them,
and both must be priced before landing, not after: H6-5 imports
src/lib/platform/autosaveStatus.ts into CanvasView (it currently reaches the editor-chrome
graph via StatusBar), and R6-I moves CARRIES_PROSE into src/theme/proseAdmission.ts, which
must remain a leaf no runtime code imports. Run the shape guard and check-bundle-budget on
the merged tree, not per lane. Expect a small net reduction overall: h3-hub-predicates and
cf-D9-6 delete code, the type items were dropped, and the rest is copy selection and class
swaps. ORCHESTRATOR-OWNED WRITES OWED BY LANES: R6-H reports docs/manual/agent-run.md:831
(the dead prepare reason listed as printed); R6-I reports docs/manual/adjustments.md:83 (the
Inspector card hierarchy). Both are read by the docs router gate, so they are required
edits, not optional ones — land them with the changelog. Every lane reports its CHANGELOG.md
and PLAN.md lines instead of writing them, and reports rather than edits any tests/e2e spec
its rename touches (six lanes have such a line; consolidate them into one e2e pass so two
lanes never collide in one spec). FINAL-ROUND NOTE: four proposals were dropped and three
merged. Of the drops, h4-4 (menu-bar traversal) and H5-6 (keyboard-adjustment announcements)
are real defects dropped for regression risk and four-lane fan-out respectively, not for
lack of evidence — they are the two items worth recording in PLAN as known-open with their
evidence intact, since this is the programme's last round and nothing else will pick them
up.

## Verification

On the integrated source run Node 24 `npm run verify`, `npx vitest run --no-file-parallelism`, then
the default and Agent Run Playwright suites sequentially, then
`vite-node scripts/check-bundle-budget.ts` against a Node 24 build. Retire every lane worktree before
the gate. Record exact totals, skips, exits, revisions, browser observations, scope exclusions and
remaining qualification limits. Evidence belongs under `/private/tmp/photo-ux6-evidence-20260914/`.

This is the final round of the programme, and the owner has asked for the result to be pushed to
`main` once it lands. The gate is therefore the last gate: it must be green in full, on a frozen
tree, before the push.

