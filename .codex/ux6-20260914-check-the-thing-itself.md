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
the LayersPanel row-width test (removed 2026-12-22) — the 184 px name-width arithmetic. R6-C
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


### Verification evidence

Final executable source `fcf04738` on Node 24.20.0, run on the frozen merged tree with every
lane worktree retired and no competing jobs.

| Gate step | Result |
| --- | --- |
| `npm run verify` | exit 0 |
| `npx vitest run --no-file-parallelism` | 18,626 passed, 32 skipped, 1,474 files |
| `npm run test:e2e` | 166 passed, 3.6 min |
| `npm run test:e2e:agent-run` | 253 passed, 6.9 min |
| `vite-node scripts/check-bundle-budget.ts` | exit 0 |

Bundle, against budget: entry 209.09/340, boot 539.59/700, install-precached 1107.43/1126,
Agent Run on demand 629.03/642, non-Agent on demand 346.15/351 kB gzip. Shape guard, WASM
path/hash allowlist and install-precache inspection all clean.

The two browser suites were run sequentially, never concurrently. Logs, lane reports, the
orchestrator's verification notes and the hunt transcripts:
`/private/tmp/photo-ux6-evidence-20260914/`.

### What the gate cost, and what it caught

Four gate runs, and the record is worth keeping because three of the four were stopped by
something other than the product.

1. **Stopped on lint.** The tree was frozen on a clean `tsc --noEmit`, which does not flag an
   unused import. `eslint .` does. Moving Export for Web's footer into one derivation left four
   copy constants read only inside it.
2. **Stopped by itself.** The gate wrapper recorded each step's exit code and carried on
   regardless, so the failed run launched the browser suites anyway — and a relaunch ran beside
   it. Two Playwright runs fought over the same ports and produced eight failures that were
   entirely environmental. The wrapper now exits at the first red step.
3. **Stopped on eight real locator failures**, every one addressing a control that no longer
   publishes the identity it asked for. Seven were the second slider identity h4-3 deliberately
   removed; one was the refusal name rule 12 deliberately added. Fixing them found a ninth
   defect the hunt had missed: the Layers opacity scrubber still needed `pointerOnly`, which I
   had wrongly excluded on a check that looked only below it when the Slider sharing its label
   sits above. The live accessibility tree settled it.
4. **Green.**

## Outcome

All nine lanes shipped the items they were briefed, with 72 dated deviations recorded below.
Root merged them in the order this spec set — R6-A through R6-H, then R6-I last, because every
rule it adds turns the merged tree red until the lanes owning the offending files have cleared
their sites — with zero conflicts, cleared what the new rules found, completed four cross-lane
chains, ran the browser contradiction hunt, fixed what the hunt found, and landed the round.

### What R6-I's new rules found on the merged tree

The sequencing worked exactly as the judge predicted, and the direction of failure was safe:
a missing swap failed the gate rather than shipping inert.

- **Twelve `<Tooltip>`-over-`disabled` breaches** in files no lane owned — five in the Projects
  panel, six in a project's detail pane, one in Export for Web. Eleven now carry their reason in
  the accessible name from one shared module. Rule 12's exemption compares identifier SETS
  rather than prose, which is why there is one constant per reason read by both the tooltip and
  the name: a separate "sentence form" and "clause form" would keep the rule firing, and rightly,
  because two strings drift. The twelfth, Export for Web's footer, is three controls in one seat
  and now derives label, name, tooltip and disabled state from a single function.
- **Four backlog-ratchet entries** that had to come down, because siblings cleared sites R6-I
  measured on its isolated tree. That is the ratchet doing its job.
- **Its own summary line was untrue.** `check-ui-contract` announced "the three AST rules" while
  five ran. The count is now derived and a mismatch throws.

### The cross-lane chains root completed

- **The third "durable".** R6-G rewrote two sites behind a real persistence check and shipped a
  dock fragment for the third, in R6-F's file. All three now say the same thing under the same
  condition, and the JSDoc that seeded the word is gone — it was where the next contributor
  writing UI copy would have reached.
- **The download that claimed an arrival.** R6-A stopped the toast asserting a save the app
  cannot observe; the status readout and the performance harness followed.
- **The third locked control.** The run-source fieldset was the one `goalLocked` disables with
  nothing to describe it. It takes the reason's id as a prop from the caller, where the constant
  already lives.
- **Export for Web's focus restore.** It builds its own content for a legitimately different
  surface, so R6-F's restore never reached it. Rather than a second copy of the shape — which
  R6-I explicitly warned against — the restore became a shared hook both dialogs call.

### Browser findings

The spec named contradictions to hunt on the merged tree. Two of them found live defects that
no lane's tests could see, and both were in the work of the lane that had just fixed the same
class — which is the argument for the hunt.

1. **The skip-link row swallowed every click at the top-left corner.** R6-F replaced one skip
   link with three, which needs a row to hold them. The single link had been the absolutely
   positioned element itself, so `-translate-y-16` carried its hit box off-screen with it. A
   transform on the CHILDREN does not move the PARENT's box: the row stayed at (12, 8) at its
   children's untranslated size. Measured at **331 × 30 px, intercepting 42 of 42 sampled
   points**, over the home button and the File menu — the app's way back to the Project Hub
   could not be clicked. Fixed with `pointer-events-none` on the row and `pointer-events-auto`
   on each link; verified in both directions.
2. **The focus restore never fired.** Every one of R6-F's unit tests passed and all four
   measured dialogs still left focus on `<body>` — the defect the lane exists to fix. Radix
   keeps a closing dialog mounted and focused, marked `data-state="closed"`, for the whole exit
   animation (fourteen frames for Preferences), so the guard that yields to a deliberate claim
   could not tell a claim from a dialog on its way out. And a dialog opened from a menu captured
   the menu's own `<div role="menu">`, which unmounts with the menu. After both fixes: Open
   Recent returns to **File**, Canvas Size to **Image**, and the two lazy dialogs to the canvas
   workspace, whose fallback is announced. None lands on `<body>`.
3. **The contrast sweep is complete.** Zero nodes render `--text-muted` on `bg-panel-raised` at
   1440 × 900, against the seven the orchestrator measured before the round.
4. **The interpolation trap did not recur.** Zero elements carry a class name containing a
   literal `${`, the mistake round 5 paid for once.
5. **The hub hand-off works.** Opening a document from the Project Hub leaves focus on
   `#canvas-workspace`, not `<body>`.
6. **Duplicate accessible names** among focusables are down to cross-panel pairs that are
   legitimately two controls for one thing (the foreground and background swatches appear in
   both the tool rail and the Color panel). The one-parameter-two-sliders pair h4-3 names is gone.

Zero page errors in every hunt context.

### Carried forward

This is the final round of the programme, so this list is a handover rather than a queue.

- **Seven proposals the judge dropped**, each with its reason recorded above: menu-to-menu
  arrow traversal (moving nine Radix roots from uncontrolled to controlled state is the largest
  regression surface in the product, and a final round is the wrong place for it); the canvas
  value-change announcement (a single chain through four hot single-writer files); the 8/9 px
  type floor (29 declarations across 13 files owned by six lanes, and ground truth G4 measured
  only two of them actually rendering); and the coarse-pointer floor beyond dialog actions
  (ground truth G2 measured every control it names at or above the 24 px minimum with spacing).
- **Two dialogs still open on their header close button** — Preferences and Open Recent — while
  Canvas Size correctly opens on its first input. Round 3's "dialogs focus their first real
  field" has at least these two holes; round 5 fixed the same class in Save Selection.
- **Focus restore lands on the canvas workspace for lazily mounted dialogs.** Preferences and
  Export for Web do not return to their opener, because the opener node does not survive their
  lazy mount. The fallback is announced and is a large improvement on `<body>`, but it is not
  the opener.
- **Selector controls below the dialog-action family** remain at 24–28 px on a coarse pointer
  (the Preferences theme toggle, its accent swatches, Export for Web's scope and format
  toggles). These are `ToggleGroup` and swatch families whose primitives also carry Tool
  Options, where the compact density is deliberate, so raising them is a control-family
  decision rather than an integration edit.
- **The retained-memory lead from ground truth G10** was not taken. R6-D measured and fixed the
  History panel's render cost and the undeclared Flatten/Stamp/Merge buffers, which is the part
  that had a proven code path; the 84 MB → 590 MB session growth itself was never measured
  against a baseline and remains a lead, not a finding.
- **Nine e2e spec files still hard-code `name: 'Restore previous tabs?'`** — eleven occurrences,
  against the one spec that uses the Title Case form the product now emits. They pass, because
  Playwright's `name` option is a case-insensitive substring without `exact: true`, so this is not a
  gate risk; but the suites assert a literal the product does not produce, and
  `docs/agents/e2e-discipline.md` now teaches the other spelling. Renaming them would cost a full
  gate cycle for no user-visible gain, so it is recorded rather than done.
- **Two Layers labels print in Title Case in the manual and sentence case in the product** —
  "Hide 3 Selected Layers" and "Lock 3 Selected Layers" against `'Hide ' + n + ' selected layers'`.
  Pre-existing, not caused by this round, and no entry covered it.
- **R6-H recorded a live one-way door** it found while writing its own invariant guard: an
  Autopilot terminal outcome of `uncertain` with no output renders no enabled control. The guard
  now covers every terminal outcome and records this one as a known gap rather than hiding it.

## Implementation DEVIATION records (2026-09-14)

Each lane recorded its dated deviations in its report; they are reproduced verbatim so the
spec stays the historical record the playbook requires. Root's own deviations from the
spec's integration instructions are recorded last.


### Lane R6-A — worktree-wf_3fc6e719-59c-1 @ a448491f

> **DEVIATION (implementation, 2026-09-14): the lane brief's section 8 drops cf-f1's body
> and asserts no change is required; the round slate assigns it to R6-A.** The brief's item
> 8 is headed `src/ui/canvas/geometryEditCopy.ts` and says "No item in this lane requires a
> change to it." But `/private/tmp/photo-ux6-evidence-20260914/slate.json`
> `/lanes/0/itemIds/7` is `cf-f1-flip-rotate-can-do-nothing`, the orchestrator's task
> message lists it as item 8, and the spec at `.codex/ux6-20260914-check-the-thing-
> itself.md:163` says "R6-A already carries H6-1, H8-4's prop pass, H5-7 and cf-f1 there"
> (i.e. in MenuBar.tsx). I recovered the item's full text from `judge-args.json`
> `/surveysJson/9/proposals/13`, re-verified its evidence (editorStore.ts:4972-4981 are
> still bare `geometryHost?.(…)` calls; MenuBar.tsx:2559-2562 still gate on `!hasDocument`
> only; geometryEditCopy.ts:3 holds the constant) and built it. All three files it needs —
> MenuBar.tsx, geometryEditCopy.ts, MenuBar.test.tsx — are in this lane's owned list, so
> nothing crossed a boundary.

> **DEVIATION (implementation, 2026-09-14): H6-1's "exactly three lines" grep is case-
> sensitive-false.** `grep -rn "commandPaletteLoadFailed" src --include="*.ts"
> --include="*.tsx"` returns TWO lines, not three: `:594` (useState) and `:3790` (render
> gate). The setter at `:791` reads `setCommandPaletteLoadFailed(true)` — capital C — so it
> is only matched case-insensitively or when scoped to the file as the round spec's anchor 6
> does it. The substance is unaffected and confirmed: one setter to true, no path back to
> false.

> **DEVIATION (implementation, 2026-09-14): H8-5's export-toast correction confirmed.**
> `grep -n "Downloaded" src/ui/canvas/hooks/useDocumentIO.ts` returns only `:2291`, `:2294`,
> `:2297` (pre-edit numbering). The OpenRaster/Photoshop/flattened export toasts at `:2370`,
> `:2401`, `:2433` all read `Exported ${fileName}` with an optional ` · ${warningSummary}`
> suffix and carry no "Downloaded" assertion. Every export toast was left untouched, as the
> brief's own correction directs.

> **DEVIATION (implementation, 2026-09-14): H5-7's AutomationPanel line numbers are :2706
> and :2719, as the brief's own correction states — confirmed.** The visible spans are at
> :2714 (`Copy Report`) and :2727 (`Download Report`). `grep -rn "Copy AI edit
> report\|Download AI edit report" src tests docs` returned ONLY those two source lines: no
> test, spec or doc selected by them.

> **DEVIATION (implementation, 2026-09-14): CloseDocumentDialog.test.tsx's footer case pins
> two halves, not three.** The brief says `it('keeps every action available in source order
> when its footer wraps')` pins "`min-h-11`, `md:min-h-8`, and the absence of `h-8`". It
> actually asserts `min-h-11`, `md:min-h-8` and `whitespace-nowrap`
> (CloseDocumentDialog.test.tsx:30-32); there is no absence-of-`h-8` assertion. Immaterial
> here — the case was kept byte-identical — but the orchestrator should not rely on that
> third half existing.

> **DEVIATION (implementation, 2026-09-14): H8-2's fail-open mutation is three mutants, not
> one.** The brief expects a single "no lock manager" mutation to turn all four fail-open
> cases red. It cannot: the fail-open behaviour lives in three distinct branches. Mutating
> `if (!locks) return merged` → `return []` reddens ONLY `offers every checkpoint when no
> lock manager exists`; the throwing/rejecting cases fail open through
> `recoverySessionHeldElsewhere`'s `catch { return false; }`, and the self-held case through
> its `if (ownerLockReleases.has(tabId)) return false` early return. I therefore ran three
> separate fail-open mutants (plus two more for acquisition timing and release), and every
> one of the seven ownership cases is covered by a non-equivalent mutant. Receipts below.

> **DEVIATION (implementation, 2026-09-14): the unit-test environment has a live ambient
> `navigator.locks`, which changed H8-2's test harness.** In the vitest worker `'locks' in
> navigator` is TRUE and `scopedResourceName` is already scoped (e.g.
> `…-v1:vitest:42217:1`), so `saveTiledRecoverySession` self-acquires and a naive "held by
> another context" case passes vacuously through the self-held early return. The
> `describe('recovery session ownership')` block therefore stubs `navigator` to a locks-free
> object by default — modelling a record another window left behind — and stubs a controlled
> double only in the two cases that must exercise self-ownership. An `afterEach` clears
> every tabId it used, because `ownerLockReleases` is module state shared across cases in
> the file.

> **DEVIATION (implementation, 2026-09-14): the `canSave` branch is selected through a local
> `const`, not inline in the JSX attribute list.** The brief's snippet puts the ternary and
> its explanatory comment directly on the `description={…}` prop. A `//` comment inside a
> JSX opening tag is fragile, so the selection and its comment sit on a `const description`
> immediately above the `return`. Behaviour and the `=== false` semantics are exactly as
> specified.


### Lane R6-B — worktree-wf_3fc6e719-59c-2 @ 1007b4f8

> **DEVIATION (implementation, 2026-09-14): the round rationale's "nine CanvasView h-8
> sites" is wrong; the brief's "eight" is right.** `grep -c 'h-8'
> src/ui/canvas/CanvasView.tsx` → 12. Exactly 8 are dialog-footer buttons and were fixed.
> The other four are not dialog actions and were deliberately left: `:10170` an `aria-
> hidden` guide-handle `<span>`, `:10459` the busy-overlay Cancel, and `:10527`/`:10528` the
> two arms of the engine-panel Reload ternary (a braced ternary, not a double-quoted
> attribute). After the fix those four are the only `h-8` hits left in the file.

> **DEVIATION (implementation, 2026-09-14): "six of the eight are byte-for-byte the canon
> Cancel/primary pattern" is wrong; only three are.** Diffed against
> `DIALOG_CANCEL_BUTTON_CLASS`: the Open Empty Project, Discard (crash checkpoints) and
> Cancel (Discard Unsaved Changes?) actions are byte-for-byte canon modulo `h-8` and now
> render identically. Two more diverge and were handled as the brief prescribed: the Remove
> Background Cancel was MISSING `transition-colors duration-150 ease-pro` and now gains it
> by adopting the constant (no layout change, hover now matches every other dialog Cancel —
> reported as instructed); the Add Layer Mask submit is missing that transition plus
> `hover:ring-1 hover:ring-inset hover:ring-action-border` and the `disabled:` pair, so it
> kept its shipped look in a backtick template rather than adopting
> `DIALOG_SUBMIT_BUTTON_CLASS`.

> **DEVIATION (implementation, 2026-09-14): the interpolation-trap guard must be scoped to
> `PRODUCT_SOURCES`, not "anywhere in `src/`", and the brief is right about why.** Re-
> verified: over all of `src` the regex `className="[^"]*\$\{` has exactly one hit,
> `src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts` (a regex fixture at
> :1033, not a rendered attribute). `PRODUCT_SOURCES` already excludes
> `.test.ts`/`.test.tsx`, so scoped to it the count is zero today and the guard lands clean.
> Scoped to all of `src/` it would land red on a test fixture.

> **DEVIATION (implementation, 2026-09-14): H5-4's `onFocus` citation is off by one, exactly
> as the brief said.** Confirmed against the base tree (`git show
> 92f3939c:src/ui/canvas/CanvasView.tsx`): line 10032 is `onBlur={() =>
> setSelectedGuideId((current) => (current === guide.id ? null : current))}` and
> `onFocus={() => setSelectedGuideId(guide.id)}` is line 10033. The mechanism the item
> describes is real.

> **DEVIATION (implementation, 2026-09-14): `guideAccessibleLabel` has THREE call sites, not
> two.** In the shipped tree they are the live region, the button's `aria-label`, and a
> `title=` attribute on the same button (now CanvasView.tsx:9849, :10062, :10077). The
> `title` was left on `guideAccessibleLabel` as instructed — changing it would alter the
> hover tooltip and is out of this item's scope — but it means the twenty-five-word sentence
> still reaches a mouse user as a tooltip. A later round should decide whether `title`
> should carry the short form.

> **DEVIATION (implementation, 2026-09-14): there is no repeat-announcement idiom in this
> repo, so none was invented.** The brief asked me to copy a zero-width-space / trailing-
> space toggle if `transientDocumentPreviewAnnouncement` used one. It does not: that state
> is set from plain strings at four call sites with no de-duplication marker, and a search
> for `​`/`zero-width`/`nonce` in CanvasView.tsx returns nothing. The guide announcement
> therefore uses the plain string. Consequence to accept knowingly: two nudges that land on
> the same ROUNDED pixel produce an identical string, which a polite region may collapse —
> the effect already suppresses that case by comparing rounded positions, so the only lost
> announcement is one that would have said nothing new.

> **DEVIATION (implementation, 2026-09-14): H6-5's prescribed mutation does NOT go red,
> because the transition guarantee is defence-in-depth across two independent guards.** The
> brief told me to delete the `previous === code` early return at
> `autosaveStatus.ts:121-123` and require the new transition case red. I ran it: the case
> stayed GREEN. Reason — `publish()` at `autosaveStatus.ts:80-88` independently compares the
> computed snapshot against the current one and returns without notifying when `code` and
> `tabCount` are unchanged. I then mutated `publish()`'s comparison alone: also GREEN,
> because `reportAutosaveOutcome`'s early return means `publish()` is never called on a
> repeat. `previous === code` governs `recordDiagnostic` (the error log); `publish()`'s
> comparison is what protects a `useSyncExternalStore` consumer. The receipt below therefore
> removes BOTH guards in one mutation, which is the actual regression a future refactor
> would introduce ("publish already dedupes, so this return is redundant" — and vice versa),
> and the case goes red with the exact flood it exists to prevent.

> **DEVIATION (implementation, 2026-09-14): the `quota` ariaLabel introduces a second remedy
> clause rather than reusing its own tooltip.** The round's rule is to reuse the sentence
> that already exists. The quota tooltip's remedy is 'check the storage meter, export
> projects you need to keep, then free space and edit again to retry' — not 'save the
> project to keep your work' — so the brief's prescribed `… — free space or save the project
> to keep your work` is a new, shorter clause. I landed it as specified because the four-
> code assertion the brief also prescribes (`ariaLabel` contains 'save the project to keep
> your work') requires it, and because an accessible name cannot carry the full storage-
> meter instruction without becoming unusable. Flagging it so the copy owner can decide.

> **DEVIATION (implementation, 2026-09-14): `autosaveStatus.test.ts` already had a store-
> half transition case.** `'notifies subscribers only on a real transition'` counts
> notifications; the new `'publishes one transition per real change…'` case adds the ORDERED
> sequence including the round-trip back to quota, which the existing count-based case does
> not pin. Both were left in place; the new one is what goes red on the two-guard mutation
> with `['quota','quota','protected','quota']`.

> **DEVIATION (implementation, 2026-09-14): the h1 `refusal-reason-in-a-dead-tooltip`
> citation for `src/ui/canvas/CanvasView.tsx` does not hold. Verified zero breaches; no edit
> made.** There are 11 `disabled=` sites in the file and every one already carries its
> refusal reason in its accessible name: `:10664`/`:10709`/`:10713` zoom out/in/fit take
> `label={…Meta.label}` → `viewportZoomActionLabel` (`src/lib/shell/viewportZoom.ts:74-82`
> returns `'Open a document to ' + meta.disabledVerb`); `:10759`/`:10762` rulers and pixel
> grid → `canvasHudToggleLabel` (`src/lib/shell/canvasHud.ts:33-40` returns
> `DISABLED_TOGGLE_LABELS[toggle]`); `:10726` the `100%` actual-size button takes `aria-
> label={actualSizeMeta.label}` on the same disabled-verb path; `:10667-10679` the zoom
> input's wrapper `<div>` takes `aria-label={zoomInputMeta.ariaLabel}` with
> `role="spinbutton"` and `tabIndex={0}` set ONLY while disabled, so it is deliberately
> focusable and the tooltip has a host; `:10742` Compare Effects takes
> `label={comparisonMeta.hudLabel}` and `src/lib/effect/effectComparison.ts:346` is
> literally `hudLabel: disabledReason ?? action`; `:10490`/`:10498` the recovery
> Discard/Restore pair are not wrapped in a `<Tooltip>` at all. If R6-I's AST rule flags a
> CanvasView line on the merged tree, that is a false positive in the rule, not a defect
> here.

> **DEVIATION (implementation, 2026-09-14): the brief's stated bundle baseline does not
> match what this tree builds.** The brief gives 1102.24 kB install-precached and 346.08 kB
> non-Agent on-demand. I built the spec commit `92f3939c` itself in this worktree and the
> gate reports 1100.55 kB and 345.91 kB. All deltas below are measured against that real
> baseline, not the stated one.


### Lane R6-C — worktree-wf_3fc6e719-59c-3 @ 1b70cfc7

> **DEVIATION (implementation, 2026-09-14): item 3's specified repeat-toggle test is inert
> as written, and I replaced it with a falsifiable one.** The brief asks for `it('re-
> announces an identical repeat toggle')` — "hide, show, hide again and assert the region's
> content changed on the third press (this is what the sequence value buys; without it the
> case is red)". It is not red without the sequence value. The three presses render 'X
> hidden.' → 'X shown.' → 'X hidden.', and press 3's string differs from press 2's, so React
> changes the DOM text on every press and the assertion passes on the unguarded
> implementation. Because the eye's verb alternates with the state, a single layer can never
> produce two consecutive identical sentences at all. I wrote the genuinely reachable repeat
> instead: select a visible pair and hide it ('2 selected layers hidden.'), then select a
> different visible pair and hide that ('2 selected layers hidden.') — the same sentence
> twice, which is an ordinary retouching sequence. Mutation-proved: with the marker removed
> the case fails with "expected '2 selected layers hidden.' not to be '2 selected layers
> hidden.'".

> **DEVIATION (implementation, 2026-09-14): item 3's first mutation does NOT turn the batch
> case red, so the batch case is not the guard the brief believes it is.** The brief pairs
> mutation 1 (move the announcement into a `useEffect` keyed on the layer's `visible`) with
> the batch case. I built that mutation faithfully — a `pointerOnly`-free
> `useRef`/`useEffect` pair inside `LayerRow` calling an `onAnnounceVisibility` prop — and
> the batch case stayed GREEN. The reason is that every row in a multi-selection computes
> `selectedLayerCount: selectionCount`, so all three effects produce the identical string '3
> selected layers hidden.' and the last write leaves the region holding exactly what the
> press-driven implementation would have written. The guard as specified checks something
> adjacent to the rule. I added `it('says nothing for an Option-click solo, which changes
> rows the user never pressed')`, which IS red under that mutation and fails with 'Group
> Child hidden.' — a sentence about a row the user never touched, which is precisely the
> defect the brief describes. Both the batch case and the solo case are kept; the solo case
> is the falsifying one.

> **DEVIATION (implementation, 2026-09-14): the `:2418` name-cell line is `:2419`, confirmed
> as drift and not a correction.** At my base (92f3939c) `<div className="min-w-0"
> role="gridcell">` sits at :2419, as the brief predicted. Two smaller drifts worth
> recording so the integration owner is not surprised: the `aria-pressed` sites the brief
> cites as `:1688` (clipping) and `:1809` (filter chips) are at `:1687` and `:1809`; the
> row's `paddingLeft` style, cited at `:2350`, was at `:2350` before my item-1 comment
> addition shifted it to `:2354`. All cited semantics were confirmed verbatim in every case.

> **DEVIATION (implementation, 2026-09-14): item 1's third-state check resolved as 'leave
> `:2336` byte-identical', with the reason.** The brief asks whether an active row can ever
> sit outside `selectedLayerIds`, and to extend `matchedSearch && !selected` to `&& !active`
> if it can. It cannot. `normalizeSelectedLayerIds` (src/state/layerStateHelpers.ts:322-345)
> unconditionally adds the resolved active id to the requested set, and `setLayerSelection`
> (src/state/editorStore.ts:3446) routes every production selection write through it. The
> search wash can therefore never paint over the command target, and `:2336` is unchanged.

> **DEVIATION (implementation, 2026-09-14): item-id offset between my packet and the
> brief.** My lane assignment names the last three items `cf-f9-4`, `cf-f9-5`, `cf-f9-6`;
> the brief's sections carry `cf-f9-5` (arrange buttons), `cf-f9-6` (delete consequences)
> and `cf-f9-7` (Labels menu). The brief's own id note anticipates this. I have implemented
> the brief's CONTENT in order and reported each under both ids, so the judge can reconcile
> either numbering. No item was skipped or duplicated by the offset.

> **DEVIATION (implementation, 2026-09-14): the h4-3 `pointerOnly` pass is not landed,
> because R6-E has not landed.** `grep -n pointerOnly src/ui/primitives/ScrubValue.tsx`
> returns nothing at 92f3939c. Per the brief's ordering rule I did not add the prop blind,
> did not widen the prop type from my side, and did not land a TODO. This is the one
> obligation in my packet that is invisible to TypeScript when missed, so it is repeated in
> manualUpdates as an explicit integration step.


### Lane R6-D — worktree-wf_3fc6e719-59c-4 @ b42ac790

> **DEVIATION (implementation, 2026-09-14): the brief's claim that `HistoryTrimSignal` is
> already named in `editorStore.ts` is false.** The brief (item H9-1) says
> *"`HistoryTrimSignal` is already importable from `./history` in this file (it is named at
> :1729, :1951, :2064 today)"*. Those three lines name the local function
> `buildHistoryTrimSignalHandler`, not the type. `grep -rn "HistoryTrimSignal" src` at
> 92f3939c returns only `history.ts:139,158,230` plus those three
> `buildHistoryTrimSignalHandler` occurrences — the type had zero references in
> `editorStore.ts`. I added `type HistoryTrimSignal` to the existing `from './history'` type
> import. No other consequence.

> **DEVIATION (implementation, 2026-09-14): H9-1 calls the depth trim a "loop"; it is an
> `if` block.** `src/state/history.ts:654-658` is `if (trimmed.length > maxDepth) { … }`, a
> single slice, not a `while`. The instruction's intent (the depth drop must not contribute
> to `evictedForMemory`) is implemented exactly; only the brief's wording is off. No
> behaviour difference.

> **DEVIATION (implementation, 2026-09-14): H9-3 mutation receipt 1 cannot be applied
> literally.** The brief says *"Restore `:182` to `useEditorStore((state) =>
> state.document)` (leaving everything else)"*, which does not typecheck once `documentId`
> is used as a string everywhere below. I applied the semantically identical mutation `const
> documentId = useEditorStore((state) => state.document)?.id ?? null;` — the selector again
> returns the whole document object, so the panel again re-renders on a revision bump, and
> nothing else changed. Required red observed: `does not re-render the timeline when only
> the document revision changes`.

> **DEVIATION (implementation, 2026-09-14): h1 says "the two disabled-state classes the file
> already uses at :1004"; that line carries four.** `HistoryActionButton`'s disabled branch
> is `disabled && 'cursor-not-allowed opacity-40 hover:bg-input hover:text-secondary'`. I
> used all four, so the refused recipe control does not light up on hover — matching the
> file's own established pattern rather than the brief's count.

> **DEVIATION (scope, 2026-09-14): my task message lists three items; the lane brief assigns
> four, and I implemented all four.** The orchestrator message named H9-1, H9-3 and cf-f9-7;
> `/private/tmp/photo-ux6-evidence-20260914/lane-R6-D.md` opens with *"You own four items"*
> and its §4 (h1) states *"R6-I ships the general rule; this lane owns the file, so the fix
> lands here."* `HistoryPanel.tsx` is forbidden to every other lane, so h1 would otherwise
> have had no owner — and its `disabled={!document || …}` had to change anyway for H9-3.
> Implemented, tested and receipted like the rest. Flagging the discrepancy so the
> integration owner can confirm the intent.

> **DEVIATION (evidence, 2026-09-14): cf-f9-7's grep expectation says "six production lines"
> but lists seven.** `grep -rn "setLayerColorLabel" src` returns exactly the set the brief
> names — `MenuBar.tsx:498,:2092,:3459`, `LayersPanel.tsx:848,:1560`,
> `editorStore.ts:1019,:4245`, plus `editorStore.test.ts:3720` — which is seven production
> lines, not six. Set matches; count in the brief is off by one. No consequence.

> **DEVIATION (implementation, 2026-09-14): the eslint-disable reasoning at
> `HistoryPanel.tsx:347` was updated, as the brief permits.** The comment is NOT deleted.
> Old text: *"Document id is the capture boundary; the full document object changes on every
> revision and would duplicate thumbnail requests."* New text: *"Document id is the capture
> boundary; the panel no longer subscribes to the full document object, which changed on
> every revision and would duplicate thumbnail requests."* The present tense had become
> inaccurate the moment the subscription changed. The disable at `:374` is untouched.


### Lane R6-E — worktree-wf_3fc6e719-59c-5 @ 5e8cec40

> **DEVIATION (implementation, 2026-09-14): item 2 step 4 is dropped — `geometryControlMeta`
> needs no Smart Object widening, and the item's stated defect for it is false.** The item
> says "The three numeric controls beside the pill say the same thing in their accessible
> names, so a screen-reader user hears it too." Read end to end at `92f3939c`,
> `geometryControlMeta` has four branches. `!layer` → 'Select a raster layer to edit X
> position' (the brief correctly says leave it: with no layer there is nothing to name).
> `layer.type !== 'raster'` → 'Select a raster layer to edit X position' — **a Smart Object
> can never reach this branch, because a Smart Object IS `type: 'raster'` carrying a
> marker.** `layer.locked` → 'Unlock Placed shot to edit X position'. Unlocked → 'Set X
> position for Placed shot'. The last two name the layer and never its kind. So a user with
> a Smart Object selected hears the word 'raster' from these controls in exactly zero
> reachable states, and the brief's proposed sentences ('Select an unlocked Smart Object
> layer to edit …') would be new copy for a state that does not exist. I built the pill half
> only, and added a falsifiable guard — `it('never tells a Smart Object user to select a
> raster layer')` — that pins both reachable Smart Object branches as kind-free.

> **DEVIATION (implementation, 2026-09-14): `docs/manual/painting.md:586` DOES pin the
> Liquify pill verbatim; the brief's verification that it does not is wrong.** The brief
> states: "verified: `grep -rn 'Liquify · ' docs/` and `grep -rn '· midtones ·' docs/` both
> return nothing at `d70ba0c3`". The second is correct (zero hits, re-confirmed). The first
> returns one hit: `docs/manual/painting.md:586` — "The guide pill reads, for example,
> `Liquify · push · size 120 · force 50%`, and its tooltip states the rule that matters".
> That line is now false. `docs/manual/text-and-vector.md:122` also carries `Inter, system-
> ui, sans-serif`, but as the Font **option value**, which is still accurate and needs no
> change. Exact replacement in manualUpdates. `npm run docs:check` passes either way — no
> script pins that line against source, so it is a truthfulness debt, not a gate failure.

> **DEVIATION (implementation, 2026-09-14): item 4's specified duplicate-name guard is not
> falsifiable in this file, so a different (and actually biting) guard was built.** The
> brief specifies: "Build it from `screen.getAllByRole('slider')` plus
> `getAllByRole('spinbutton')` and compare `new Set(names).size` to `names.length`." That
> construction passes both before and after the change. The byte-identical duplication the
> item describes is in the **Inspector** (`ParamControl`'s ScrubValue beside
> `DraftNumberInput`, both `spec.label + ' value'`), which is R6-I's. In the Tool Options
> bar the pair is `'Brush size'` (Radix thumb) and `'Brush size value'` (readout) — two
> adjacent tab stops for one value carrying the same `aria-valuenow`, but **distinct
> strings**, so a Set-size comparison never fires. Worse, including spinbuttons would make
> the guard fire falsely on `CompactNumber`, whose `'Brush spacing'` input and `'Brush
> spacing value'` grip are a deliberate, kept pair. The guard I shipped is scoped to
> `role="slider"` only and asserts that no published slider name has another published
> slider name plus `' value'`. Proven falsifiable by mutation (receipt 3).

> **DEVIATION (implementation, 2026-09-14): `SliderField`'s Slider needs no `valueText`, so
> none was passed.** The brief asks me to read `sliderMeta.ts`, report what
> `sliderValueText` emits, and pass `valueText={Math.round(value).toString()}` where it does
> not match the readout. `sliderValueText(value)` (`src/ui/primitives/sliderMeta.ts:11-15`)
> returns `value.toString()` for an integer and `(Math.round(value * 100) / 100).toString()`
> otherwise. **Every `SliderField` call site uses the default `step = 1`** — verified by
> reading all sixteen sites; not one passes `step`. For every integer value the Slider can
> hold, `sliderValueText` is byte-identical to the readout's `Math.round(next).toString()`.
> For a non-integer store value (only reachable programmatically, e.g. from a recipe)
> `sliderValueText` is strictly MORE precise than the readout's rounding, so nothing is lost
> from the announcement; forcing `Math.round` there would make the Slider announce 49 while
> its own `aria-valuenow` said 48.5. Passed nothing.

> **DEVIATION (implementation, 2026-09-14): `COMMAND_PALETTE_SHORTCUT_HINTS` carries a third
> field, `footer`.** The brief specifies `ReadonlyArray<{ action: string; shortcut: string
> }>` and a footer built as `shortcutDisplayLabel(hint.shortcut) + ' ' +
> hint.action.toLowerCase()`. I measured that: the five full phrases render as `↑ ↓ move
> through results · Enter run the active result · Alt+S pin or unpin the active result ·
> Cmd+Home / Cmd+End jump to first or last result · Esc close the palette` — about 150
> characters against the shipped literal's 48, inside a 640 px dialog whose footer row
> already carries the run hint on the left and an optional Pin button. It wraps. The brief
> permits "an abbreviated footer built from the same constant's `shortcut` values plus short
> verbs"; deriving the verb from the action's first word would be a rule that stops meeting
> the thing the moment an action is rephrased, so the row carries its own compact rendering
> instead. Shipped footer: `↑↓ move · Enter run · Alt+S pin · Cmd+Home/End jump · Esc close`
> (62 chars — longer than the old literal, but it now includes Enter, which the old strip
> omitted entirely). Both non-negotiables hold: no hard-coded `⌥` or `⌘` survives anywhere,
> and both surfaces read their chords from the one constant, so an edit to it moves both.

> **DEVIATION (implementation, 2026-09-14): the spec's quoted install-precached entry figure
> does not reproduce in this tree.** The round spec states "Entry gates are install-
> precached 1102.24/1126 kB and non-Agent on-demand 346.08/351 kB gzip — 23.76 kB and 4.92
> kB of headroom". I measured the baseline myself rather than trusting it: a clean build of
> `92f3939c`'s `src/` in this worktree reports **install-precached 1100.58 kB** and **non-
> Agent on-demand 345.91 kB**. The install-precached entry is 1.66 kB lower than the spec's
> number; non-Agent on-demand matches to within rounding. Real headroom at entry is
> therefore ~25.4 kB, not 23.76 kB. Both deltas below are measured against my own baseline,
> not the quoted one.

> **DEVIATION (implementation, 2026-09-14, method note): Radix Tooltip content IS assertable
> in jsdom, so the magnetic-lasso tooltip guard reads the rendered tree rather than the
> source text.** `ToolOptionsBar.test.tsx` had no live tooltip-content assertion and the
> sentence is an inline literal in a `Tooltip content` prop, which Radix portals only while
> open. Rather than fall back to a `readFileSync` source-text pin — the exact "rule that
> never meets the thing it governs" shape this round exists to remove — I verified that
> `userEvent.hover(pill)` followed by `await screen.findByRole('tooltip')` resolves the
> portalled content under this repo's jsdom setup. The guard asserts the full rendered
> sentence and that it ends `'Esc cancels.'`. Incidental confirmation: my first attempt
> targeted `getByText(/^Magnetic/)`, which is the tool-identity block, and its tooltip
> returned the *toolHints* sentence already carrying the new `Esc cancels` clause —
> independent evidence that item 5's hint change reaches the UI.

> **DEVIATION (implementation, 2026-09-14): `:1432` (now `:1433`) qualifies and was swapped,
> making ten lines, not nine.** The brief asks me to check `<span className="text-
> muted">Text</span>` against R6-I's rule and not to guess. R6-I's rule does not exist in my
> tree, so I judged it against the criterion the rule encodes and the nine named lines
> share: it is a visible text label, not `aria-hidden`, not an icon, not inside a `bg-input`
> chip or a `bg-panel` popover, and it sits on the bar root (`bg-panel-raised`) inside a
> `text-secondary` `<label>`. That is byte-for-byte the situation of `:1441` ("Font"), which
> the judge did name. Swapped and reported. Conversely I re-checked the leave-alone list and
> confirm it: `:1990` (`PickerIntentSegment`) is inside `bg-input` **and** inside an `aria-
> hidden` span; `:1280` and `:1908` are inside `Popover.Content` on `bg-panel`, which
> `CARRIES_PROSE` does not list as an elevated surface at all (G1 records that muted clears
> AA there).

> **DEVIATION (implementation, 2026-09-14):** **CONFIRMATIONS of the brief's own stated
> corrections, each re-checked at `92f3939c` before building on it:**
> `src/ui/primitives/ScrubValue.test.ts` did not exist — created. `toolStatus.ts:1351`, not
> `:1352`, is `options.textFontFamily` (the function opens at `:1350`).
> `ToolOptionsBar.tsx:2261`, not `:2262`, is the `w-[118px]` wrapper. The selection status-
> bar field is `{ minWidth: 1536, rank: 7 }`, so the brief is right that a 1280 px check is
> vacuous — at 1280 the readout does not render at all; the real cell is a 220 px truncating
> one at 1536+, and I added a pin so a later widening of the label cannot silently change
> that gate. The Smart Object ordering hazard is the `locked` branch, not the `!== 'raster'`
> return — both widened. The footer strip omitted Enter entirely and carried TWO Mac glyphs
> (`⌥` and `⌘`), not one. Item 3's optional Position/Angle suggestion is not executable as
> written.


### Lane R6-F — worktree-wf_3fc6e719-59c-6 @ 54dd625b

> **DEVIATION (implementation, 2026-09-14): the lane brief's item list does not match the
> round spec's.** The brief at /private/tmp/photo-ux6-evidence-20260914/lane-R6-F.md
> documents nine items but OMITS H5-3 and substitutes H8-3 as item 9. The spec assigns H5-3
> to this lane twice — `src/ui/layout/AppShell.tsx → R6-F only (h4-2, h4-5, H5-3)` (line
> 216) and `R6-F empties DocumentTabStrip's region and adds an AppShell undo/redo announcer`
> (line 283) — and slate.json's R6-F itemIds lists H5-3 and not H8-3. My task prompt also
> lists H5-3. I built H5-3 from the slate's item record (title 'Undo and Redo say nothing at
> all', userValue 8) and ALSO did H8-3's half as far as R6-G's dependency allowed. H5-3 has
> no brief-supplied exact change, so its shape is mine; it is falsifiable by the four cases
> and the mutation receipt below.

> **DEVIATION (implementation, 2026-09-14): H5-3's proposed guard is wrong and would make
> the announcer lie.** The slate proposes announcing on 'the exact mirrored move: undo
> length −1 with redo length +1 → Undid…; redo −1 with undo +1 → Redid…'. Built that first;
> my own negative case went red with 'Redid Crop.'. A divergent edit made after exactly ONE
> undo pushes onto the undo stack and clears a one-entry redo stack, which is arithmetically
> identical to a redo — so the app would state that a command the user never redid had been
> redone. That is worse than the silence the item is fixing. The shipped guard reads the
> thing itself: command IDENTITY. `undoCommand` (history.ts:281-300) and `redoCommand`
> (:310-341) MOVE the same object between stacks, and a push always puts a brand-new object
> on top, so the entry that appeared on one stack must be `===` the entry that left the
> other. Every other transition — push-clearing-redo, depth/memory trim, tombstone sanitize,
> branch detach, and a redo that trimmed the far end of the undo stack — fails the test and
> stays silent.

> **DEVIATION (implementation, 2026-09-14): h4-5's skip-link gating in the brief is
> incomplete and would ship dangling links.** The brief gates 'Skip to tools' on `zenMode ||
> hubOpen` and 'Skip to panels' on `showPanels || agentManualPanelsActive`. Measured against
> the branches that actually mount the landmarks: the Toolbar is ALSO unmounted while
> Creative Studio owns the stage (`creativeStudioOpen ? null : zenMode || hubOpen ? null :
> <Toolbar/>`, AppShell.tsx:813), and `#editor-panel-dock` belongs to the Pro/Essentials
> <aside> only — NOT to the narrow sheet's open button, the PanelDockRestoreButton, or the
> agent column that replaces the dock (`agentWorkspaceActive && !agentManualPanelsActive`).
> The brief's gates would publish a link to a missing id in all three states. Shipped two
> derived booleans (`toolRailMounted`, `panelDockMounted`) written against the real mount
> branches; the brief's own test case 4 ('renders no dangling link when its target is
> unmounted') is the reason.

> **DEVIATION (implementation, 2026-09-14): cf-r5-remove-badge — the brief's three-width
> browser measurement is not the binding measurement.** The brief asks for cell width and
> clearance at 240 / 288 / 375 px. Re-derived: badge-to-neighbour clearance is `gap −
> overhang` = 8 px (`gap-2`) − 4 px (`-right-1` / `-top-1`) = **4 px on both axes,
> independent of dock width**, because the overhang is a fixed pixel offset and the gap is a
> fixed pixel gap. Cell width scales (240 px dock → content 240 − 24 (`p-3`) − 2 (section
> border) − 16 (`p-2`) = 198, so (198 − 3×8)/4 ≈ 43.5 px; 288 → ~55.5; 375 → ~77.3) but the
> collision risk does not. Note the content width is 198, not the brief's 200 — the brief's
> chain omits the saved-palette section's own 1 px border on each side. I also confirm the
> brief's correction to the item: the swatch HEIGHT had to grow too (`h-6` = 24 px would be
> entirely covered by a 24 px badge at `-top-1`), which is why the coarse path also carries
> `[@media(pointer:coarse)]:h-11`.

> **DEVIATION (implementation, 2026-09-14): h4-1's host count in the item text is wrong; the
> brief's correction is right.** `grep -rln '<Dialog\b' src --include='*.tsx' | grep -v
> '\.test\.'` → **46**; `grep -rln '<ConfirmDialog' src --include='*.tsx' | grep -v
> '\.test\.'` → **18**. Not 56. The mechanism is exactly as described: `grep -rn
> 'DialogPrimitive.Trigger|Dialog.Trigger' src` returns exactly one hit and it is the prose
> comment at AgentRunShortcutsDialog.tsx:83, so `triggerRef.current` is null for every
> dialog in the product. ConfirmDialog.tsx:3 imports Dialog from ./Dialog, so both families
> inherit the primitive's fix — pinned by case 3 of the new test.

> **DEVIATION (implementation, 2026-09-14): H5-3's 'two identical consecutive undos' trap
> needs the opposite of the repo's other precedent.** CanvasView.tsx:1739-1745 documents
> 'setting the same sentence twice renders the same text, which is the required
> deduplication' — correct for an admit/clear pair, wrong for undo, where two consecutive
> undos of same-labelled commands are two real events the user must hear. Shipped the
> slate's 'invisible sequence suffix': an alternating U+200B
> (`HISTORY_ANNOUNCEMENT_REPEAT_MARK`), which changes the DOM text without changing a spoken
> word. No key-based remount, because a live region created together with its text is
> announced by nothing.

> **DEVIATION (implementation, 2026-09-14): every line-number correction in the brief
> verified as stated; no further corrections.** At the spec commit's parent tree: Toolbar's
> tool-rail `<aside>` opens at :274 (not the item's :268) with the duplicate `aria-
> label="Editor tools"` on the inner `role="toolbar"` at :297/:302 — id went on the outer
> landmark. PanelDock Pro `<aside>` at :538 (not :533), Essentials `<aside>` at :802.
> PanelDock.tsx:696 is the 'durable' literal. DocumentTabStrip.test.tsx:191 is the rest-
> state assertion that goes red (not :169); :168/:169 are the busy case and stayed green.
> ColorPanel.test.tsx's coarse-pointer case did contain the two size assertions the brief
> predicted would break, and both were re-pointed in the same commit.


### Lane R6-G — worktree-wf_3fc6e719-59c-7 @ b280cc08

> **DEVIATION (implementation, 2026-09-14): the brief's jsdom harness note for
> ProjectsSection.test.tsx is wrong — `useCanvasActions()` THROWS without a provider, it
> does not return `null`.** The brief states: "`useCanvasActions()` returns `null` without a
> provider (`CanvasActionsContext.tsx:698-700`) — no mock needed." The actual code at
> `src/ui/canvas/CanvasActionsContext.tsx:697-699` is `export function useCanvasActions():
> CanvasActions | null { return useCanvasActionsRegistry().actions; }`, and
> `useCanvasActionsRegistry` at `:719-727` throws `new Error('CanvasActionsProvider is
> missing.')` when the context is absent. Only `useOptionalCanvasActions` (`:715-717`)
> degrades to `null`, and its own comment says `useCanvasActions` is "for the editor shell,
> where a missing provider is a wiring bug worth a loud throw." All four new tests crashed
> on first run. Built what the code needs: the new jsdom file wraps in
> `<CanvasActionsProvider>` (the shape `ProjectCard.test.tsx:17-19` already ships), with the
> reason recorded in the file. No source change was made to accommodate this.

> **DEVIATION (implementation, 2026-09-14): the brief's own proposed test for item 6's
> rename revert is NOT falsifiable, and I proved it.** The brief specifies slicing from
> `'const commitTitle = ()'` for 600 chars and asserting
> `toContain('setTitleDraft(project.name);')`. But `commitTitle`'s empty/unchanged-name
> early return at `ProjectDetail.tsx:487` ALREADY contains that exact statement, inside the
> same slice. I ran the mutant (rename revert deleted) and measured all three spellings:
> whole-file `toContain` => **GREEN** (would not catch it), the brief's 900-char
> `commitTitle` slice => **GREEN** (would not catch it), refusal-anchored slice => **RED**.
> Shipped instead: anchor on `"'Could not rename the project.', 'error');"` and assert the
> revert within the following 500 chars. Measured margins on the real source: the revert
> sits 264 chars after the anchor; the next unrelated `setTitleDraft(project.name);` (the
> Escape branch) is 21,286 chars away. The brief correctly warned about the whole-file
> spelling but its own replacement had the same defect one level down.

> **DEVIATION (implementation, 2026-09-14): pinning the string
> `'${DIALOG_ACTION_HEIGHT_CLASS}'` does not catch the double-quoted-className trap the
> brief names — the BACKTICK is the assertion.** The brief specifies
> `expect(PROJECT_DETAIL_SOURCE).toContain('${DIALOG_ACTION_HEIGHT_CLASS}')`. I wrote that,
> then applied mutation (c) — replacing the template literal with a double-quoted `"…
> ${DIALOG_ACTION_HEIGHT_CLASS} …"` — and the assertion stayed **GREEN**, because those
> literal characters are still present in the source. That is precisely the mutant the pin
> exists to catch. Shipped instead: `toContain('className={`focus-ring inline-flex
> ${DIALOG_ACTION_HEIGHT_CLASS}')`, which includes the opening backtick, and the mutant goes
> RED (receipt below). I also confirmed the mutant still `tsc --noEmit`s clean — the trap
> the judge named is real. For the ProjectCard Stop I went further and guarded it from the
> RENDERED tree instead of the source (`classList.contains('min-h-11')` plus `className` not
> containing `'${'`), which is the only spelling that can tell a real class from the literal
> characters, and is this round's whole point.

> **DEVIATION (implementation, 2026-09-14): item 7's `IngestSummary` widening breaks a file
> no lane owns — `src/lib/project/projectArchive.test.ts:466`.** Adding `total`/`stopped` to
> the interface made that file's `ingestFiles` test double fail `tsc` with TS2739. The file
> is NOT on this lane's Forbidden list (which names PanelDock.tsx, AppShell.tsx,
> useDocumentIO.ts, SyncControls.tsx, hosted/*, theme/*, check-ui-contract.ts, CullMode.tsx,
> CHANGELOG.md, PLAN.md) and no sibling is listed as its owner, but it is also not on my
> positive list. I made the minimum mechanical fix — two fields on one returned object
> literal, with a one-line comment — because the alternative was landing a tree that fails
> `npm run typecheck`, which the brief requires me to pass before every commit. Flagged here
> and in blockers so root can confirm no sibling also touched it. The 20 tests in that file
> pass unchanged.

> **DEVIATION (implementation, 2026-09-14): one owned test file cited the replaced H8-3
> sentence and had to change — `src/ui/panels/ProjectPanel.test.tsx:293`.** It asserted
> `screen.getByText('Durable, named collections of documents. Metadata is saved on this
> device.')`. The item replaces exactly that sentence, so the assertion now reads
> `screen.getByText(LIBRARY_STORAGE_COPY.bestEffort)` — importing the constant rather than
> quoting a sentence, per the round's copy rule. The file is on this lane's owned list. No
> other assertion in it changed; all 9 tests pass.


### Lane R6-H — worktree-wf_3fc6e719-59c-8 @ c986f506

> **DEVIATION (implementation, 2026-09-14): item 2's second mutation receipt is not
> producible, and I proved it rather than working around it.** The brief asks: hard-code
> `'Connect Gemini …'` back at `AgentRunWorkspace.tsx:9740` → the recipient assertion must
> go RED. It does not. `prepareReason` is a PROP of `AgentRunIntakeRegion`, so
> `AgentRunIntakeRegion.test.tsx` supplies the sentence itself and never touches the
> workspace's derivation. I applied the mutation and ran the file: **11 passed, 0 failed**.
> No test file in this lane's ownership renders `AgentRunWorkspace`, and no
> `AgentRunWorkspace.*.test.tsx` is in the owned list. I did not invent a workspace-level
> harness for one string: reaching `activeRunSource === 'openai-browser'` there needs a
> stored BYO-key provider, which is the same state I am not permitted to create. The
> recipient half is instead pinned by (a) `runDerivedState.test.ts:70`, which already
> asserts `providerRecipientLabel === 'OpenAI'` for a BYO-key active source — cited rather
> than duplicated, as the brief allows; (b) `tsc`, since the template interpolates the
> derived value; and (c) a new rendered-tree case asserting the printed paragraph contains
> 'OpenAI' and not 'Gemini'. The FIRST receipt for item 2 (restoring `{reason &&
> runSourceReady ? (`) works exactly as specified and is recorded.

> **DEVIATION (implementation, 2026-09-14): item 3's `describedById` could not be assigned —
> it is already occupied.** The brief says "On `<GoalComposer>`, add
> `describedById={goalLocked ? 'agent-run-goal-locked-reason' : undefined}`". That call site
> already passes `describedById={spatialGoal ? 'agent-run-local-region-review-announcement'
> : undefined}` (AgentRunIntakeRegion.tsx, the `<GoalComposer>` call). Assigning the lock id
> would have DELETED a live reference to fix a dangling one — the exact failure this round
> exists to stop. `GoalComposer.tsx:607-615` splices `describedById` into a space-joined
> list, so I compose the two ids into that list instead. The new test asserts `.split('
> ').includes(...)` and then resolves EVERY id in the list through
> `document.getElementById`, never `toBe`.

> **DEVIATION (implementation, 2026-09-14): item 3's "present exactly once" assertion
> contradicts the brief's own correction, so I pinned the real shape.** The brief asks for
> `screen.getAllByText(AGENT_GOAL_LOCKED_BY_LIVE_RUN_COPY)` to have length 1. It cannot: the
> brief's own CORRECTION section establishes that `disabledReason` REPLACES
> `AGENT_PLAN_MODE_COMPACT_DESCRIPTION_COPY` in Plan Mode's compact description span, so
> supplying the reason necessarily renders the sentence a second time — as that control's
> own description, which is what its `aria-describedby` resolves to. Measured: 2. The guard
> now asserts exactly 2, names both, and separately asserts exactly ONE element carries
> `id="agent-run-goal-locked-reason"`. A reason added to each of the eight locked controls
> still fails it, which is what the assertion was for.

> **DEVIATION (implementation, 2026-09-14): a dead `vi.mock` in a file I own —
> `AgentRunIntakeRegion.test.tsx`.** `vi.mock('../GoalComposer', …)` at the top of that file
> names `src/ui/automation/agentRun/GoalComposer`, which does not exist; the component lives
> at `workspace/GoalComposer`, which is what the region imports. The mock has therefore
> never applied and the comment above it ("Keeping them inert also keeps this lane's pin on
> the one failure boundary it owns") is false — the real composer has always rendered in
> this suite. It is an instance of this round's own defect family, in a test file. I did NOT
> delete it: removing it changes nothing behaviourally and it is not in my items, and I
> would rather the orchestrator decide than have a lane quietly edit a neighbour's mock
> comment. I used the fact instead: because the real composer renders, item 3's guard
> asserts the REAL `#agent-run-goal` textarea's `aria-describedby`, which is stronger than
> the prop-recording assertion the brief's shape implies. Recommended follow-up: delete the
> dead mock and its comment (net-negative bytes, zero behaviour change).

> **DEVIATION (implementation, 2026-09-14): item 4's guards could not be made order-
> dependent, and the first shape of them was wrong.** I first wrote both cases to rely on
> `React.lazy` still being unresolved, running them first in their files as the brief's
> shape implies. They passed per-file and FAILED in the two-directory sweep: the repo's
> serial runs print "[vitest] Using original forks: isolated threads require a qualified
> serial CLI run" and are not module-isolated, so another file resolves the chunk first and
> the fallback never appears. Since the integration owner runs `npx vitest run --no-file-
> parallelism` — the same non-isolated mode — an ordering-dependent guard would have been a
> latent gate failure. Both cases now suspend inside a mocked dialog component and release
> into the REAL dialog, which reproduces the cold-chunk render deterministically regardless
> of lazy caching, plus an `afterEach` release so a failing case cannot suspend every case
> after it. Both mutation receipts were re-taken against the final shape and each isolates
> exactly one case. Landed as its own commit, c986f506.

> **DEVIATION (implementation, 2026-09-14): item 7's guard found a THIRD dead-end
> combination the brief did not anticipate, and I report it rather than assert past it.**
> The brief's correction is right that the terminal branch REPLACES the composer form and
> that `recoveryAction` is null for `uncertain`. It names `uncertain` + `!outputAvailable` +
> no `onViewOutput` as the one dead end. There are three: View Output requires BOTH
> `outputAvailable` AND an `onViewOutput` handler, so
> `uncertain/output:true/viewOutput:false` is equally empty. In all three the ONLY reachable
> control in the panel is the "Autopilot details" `<summary>`. The invariant assertion (some
> enabled control is reachable) therefore PASSES — via a disclosure, which is a way to read
> about the feature, not a way out of a finished task. The case pins the exact three-item
> list so it cannot silently grow, and the finding is handed up rather than closed here
> (AutopilotPanel.tsx is forbidden to this lane and is byte-unchanged).

> **DEVIATION (implementation, 2026-09-14): a shipped assertion outside the protected list
> had to be re-aimed — `CreativeStudioRoot.test.tsx:372`.** It queried
> `getAllByRole('button', { name: 'Close Creative Studio' })` by EXACT name; item 10 extends
> that name with the discard clause, and at that point in the case a direction is approved.
> It is not in the spec's "RECEIPTS THAT MUST PASS BYTE-UNCHANGED" list (which names :241,
> :250-273 and :275-285 only — all three green, unedited). The query now matches `/^Close
> Creative Studio/` and additionally asserts BOTH controls are found before asserting both
> are disabled, so the guard is stronger in substance, not weaker: it still requires two
> close controls, both disabled, while a publication is in flight.

> **DEVIATION (implementation, 2026-09-14): `docs/manual/agent-run.md` line number confirmed
> at 831, not drifted.** The brief cites :831 and that is exact — recorded because I checked
> rather than assumed, and because several other citations in this brief carried small
> drifts that the brief itself had already corrected.

> **DEVIATION (implementation, 2026-09-14): I briefly overwrote a TRACKED file outside my
> ownership and restored it byte-identically.** To run item 2's browser check I wrote a
> lane-local `.claude/launch.json`, not realising the repo tracks that path. The preview
> tool reads the MAIN checkout's launch.json anyway, so it was useless; I ran `npx vite`
> directly instead, on lane-unique ports 5261/5262 with `--strictPort` so no sibling lane's
> server could be taken. The file was restored with `git restore` and `git status
> --porcelain` is EMPTY at HEAD. No Playwright was run at any point — not the suites, not
> `--list`.


### Lane R6-I — worktree-wf_3fc6e719-59c-9 @ feeafa7c

> **DEVIATION (implementation, 2026-09-14): the brief's §2.2 refusal table is incomplete for
> ExportDialog.tsx by exactly two sites.** The brief lists :1035 and :1151. The §0.2 scan
> returns 27 hits, and reconciling them against the brief's own attributions (2 ExportDialog
> + 1 VectorSection + 6 PropertiesPanel + 1 LocalAgentRunShortcut + 14 sibling + 1
> TooltipIconButton = 25) leaves two unaccounted: `ExportDialog.tsx:1270` (`<IconButton
> disabled={selectedPresetName === EXPORT_PRESET_NONE}>`, hiding 'Choose a saved preset to
> delete') and `ExportDialog.tsx:1330` (the footer Stop/Cancel `<button disabled={exporting
> && !canStopExportBatch}>`). Rule 12 must land at zero allowlist and I own this file, so
> both were addressed: :1270 via route (a), :1330 as described in itemsNotDone.

> **DEVIATION (implementation, 2026-09-14): the brief's prescribed 'Add export size'
> accessible-name prefix would break an e2e spec and two manual sentences, and violates WCAG
> 2.5.3.** The brief specifies `aria-label={… ? 'Add export size. <reason>' : 'Add export
> size'}`. The control's VISIBLE text is 'Add size'; `tests/e2e/editor-canary.spec.ts:1901`
> binds it with `getByRole('button', { exact: true, name: 'Add size' })`, and
> `docs/manual/saving-and-export.md:234` and `docs/manual/documents-and-files.md:559` both
> print **Add size**. WCAG 2.5.3 Label in Name also requires the visible label to be inside
> the accessible name. Built instead: the name stays exactly 'Add size' at rest (no aria-
> label emitted) and becomes 'Add size. <reason>' only while refused. Same information, no
> renamed control at rest.

> **DEVIATION (implementation, 2026-09-14): route (a) is unsafe at PropertiesPanel.tsx:3809
> and :3822 — an existing test asserts the DOM `.disabled` property on those exact nodes.**
> The brief warns to check for `toBeDisabled()`; the real assertions use the `.disabled`
> property, which is the same trap.
> `src/ui/panels/PropertiesPanel.effectStack.test.tsx:134,135,140,141,212,213` assert
> `button('Move Brightness-Contrast up').disabled === true` etc. TooltipIconButton's
> disabled branch renders a `role="button"` SPAN, where `.disabled` is `undefined`. That
> file is not in my ownership list, so the swap was not made.

> **DEVIATION (implementation, 2026-09-14): route (a) is also unsafe at
> PropertiesPanel.tsx:3590, :3605 and :3620 — it would visibly rag the control cluster.**
> Those three are hand-rolled `h-5 w-5` buttons, and the same `flex items-center gap-1` row
> holds three more `h-5 w-5` siblings (toggle :3630, duplicate :3640, delete :3651) that
> carry no `disabled` and so are not rule-12 sites. TooltipIconButton's smallest size is
> `h-7 w-7`, so converting only the three would leave a row of three 20px and three 28px
> controls. This lane may not run a browser, so an unverifiable layout change to a dense row
> was not made.

> **DEVIATION (implementation, 2026-09-14): consequently rule 12 encodes its own second
> remedy rather than being purely structural.** The rule string the brief pins verbatim ends
> '…use TooltipIconButton, **or put the reason in the accessible name**'. A rule that flags
> every `<Tooltip>` over a disabled child contradicts that clause and would have flagged all
> five sites above plus every route-(b) fix. So the rule exempts a site whose `aria-
> label`/`label` expression reads EVERY identifier the tooltip's `content` expression reads
> — checked per site, never written down per file, and falsifiable by mutation (delete the
> reason from the name, the signal set shrinks, the rule fires). Two guards keep it honest:
> a `content` that is a bare string literal reads no signals and the empty set is a subset
> of everything, so constant sentences are excluded from the exemption explicitly; and a
> property access contributes its ROOT object, because distinguishing `meta.tooltip` from
> `meta.label` would false-positive on CanvasView's zoom controls, whose
> `viewportZoomActionLabel` already returns 'Open a document to …' for the refused state —
> and this script's header forbids known false positives outright. Its false-NEGATIVE edge
> is stated in the rule comment and pinned by a test.

> **DEVIATION (implementation, 2026-09-14): `createClassTextExpander` must be handed the
> className INITIALIZER, not the element.** The brief says to reuse it for rule 13 but not
> how. `expandedClassText` starts with `parts = [node.getText(sourceFile)]`, so passing a
> JsxElement returns that element's entire subtree source — every ancestor then appears to
> emit every class any descendant carries. My first draft did this and rule 13 reported
> **312** violations, including `AgentBriefAttachmentStrip.tsx:466`, a `bg-panel` element in
> a file whose only `bg-panel-raised` is 380 lines below it. Fixed to extract the
> `className` attribute's initializer; the count fell to the true 53. A regression test pins
> this ('reads an element class, never its subtree').

> **DEVIATION (implementation, 2026-09-14): the real rule-13 population is 53 sites across
> 20 files, not the 51 the §0.1 literal scan reports.** The brief's scan reads className
> literals only; rule 13 resolves same-file constants and ternaries, which is the whole
> point of using the expander. The difference is entirely
> `src/ui/automation/aiTreatment/AiTreatmentRunOverlay.tsx`, which the literal scan sees as
> 1 and the rule sees as 3. PROSE_ON_RAISED_BACKLOG was therefore regenerated FROM THE RULE
> (by emptying the map, running the gate and tallying), not from the scan script.

> **DEVIATION (implementation, 2026-09-14): the backlog map is measured on THIS lane's tree,
> not the merged tree, because no lane can see another's worktree.** The brief says to
> regenerate it on the merged tree immediately before committing; that tree does not exist
> until root integrates. Six entries will fall as siblings land, and the ratchet will then
> correctly fail with 'lower this to N'. Root must regenerate — the exact procedure is in
> manualUpdates.

> **DEVIATION (implementation, 2026-09-14): the rule-12 mutation receipt for the Title Case
> guard was taken on a file I own instead of R6-B's CanvasView.tsx.** The brief permits
> reverting `CanvasView.tsx:10389` under sha verification provided R6-B is told before and
> after. R6-B is unreachable from this session, so the case half was proven on
> `HostedAccountButton.tsx:48` instead — and separately, the guard is ALREADY falsified live
> by CanvasView.tsx:10389, which fails it right now with the exact expected message. No
> sibling-owned file was touched by this lane at any point.

> **DEVIATION (implementation, 2026-09-14): one constant was added to
> `src/ui/dialogs/exportBatchCopy.ts`, which is not on this lane's positive ownership
> list.** The footer exit at ExportDialog.tsx:1330 is refused exactly when a single
> uninterruptible encode is in flight, and no sentence for that existed anywhere — the
> tooltip showed 'Close without exporting', which is false at that moment. The round's
> binding rule 1 says a refusal must be named 'in the surface's own copy module, reusing the
> sentence that already exists rather than inventing a second one'. exportBatchCopy.ts IS
> that module, its own doc comment already states the reason ('A single encode cannot be
> interrupted'), it sits in `src/ui/dialogs/` where I own files, and no sibling lane owns
> it. Added: `EXPORT_BATCH_SINGLE_FILE_REFUSAL = 'A single file cannot be stopped once it is
> encoding'`. Flagged here for root's audit.

### Root — integration

> **DEVIATION (integration, 2026-09-14): R6-I's new rules fired on twelve sibling sites and
> four ratchet entries, exactly as its blockers predicted, and root cleared them rather than
> relaxing the rules.** The twelve were `<Tooltip>` over a `disabled` button in files no lane
> owned — five in the Projects panel, six in a project's detail pane, one in Export for Web.
> Eleven now carry their reason in the accessible name from one shared module. Rule 12's
> exemption compares identifier SETS rather than prose, which is why there is one constant per
> reason read by both the tooltip and the name: a separate "sentence form" and "clause form"
> would keep the rule firing, and rightly, because two strings drift. The four ratchet entries
> were the rule working as designed — siblings had cleared sites R6-I measured on its isolated
> tree, and the ratchet refuses to let a cleared entry stay recorded.

> **DEVIATION (integration, 2026-09-14): `check-ui-contract` announced "the three AST rules"
> while five ran.** That is this round's own defect class in this script's own output. The
> count is now derived from the list that executes and a mismatch throws, so the next rule
> added cannot leave the summary behind.

> **DEVIATION (integration, 2026-09-14): R6-F's focus restore did not work in a browser, and
> the hunt is the only thing that could have shown it.** Every one of its unit tests passed;
> all four measured dialogs still left focus on `<body>`. Two causes. Radix keeps a closing
> dialog mounted and focused, marked `data-state="closed"`, for the whole exit animation —
> fourteen frames for Preferences — so the guard that yields to a deliberate claim could never
> tell a claim from a dialog on its way out, and never fired. And a dialog opened from a menu
> captured the menu's own `<div role="menu">`, which unmounts with the menu. Both fixed at
> integration; measured after, Open Recent returns to **File**, Canvas Size to **Image**, and
> the two lazy dialogs to the canvas workspace. None lands on `<body>`.

> **DEVIATION (integration, 2026-09-14): R6-F's skip-link row swallowed every click at the
> top-left corner, and no test could see it.** The single skip link it replaced was itself the
> absolutely positioned element, so `-translate-y-16` carried its hit box off-screen. A
> transform on the children does not move the parent's box: the new row stayed at (12, 8) at
> its children's untranslated size. Measured at 331 x 30 px, intercepting 42 of 42 sampled
> points, over the home button and the File menu — the app's way back to the Project Hub could
> not be clicked. Fixed with `pointer-events-none` on the row and `pointer-events-auto` on each
> link, verified in both directions.

> **DEVIATION (integration, 2026-09-14): four cross-lane chains were completed by root, and one
> near-miss is worth the record.** The third "durable" sentence, the download that claimed an
> arrival the app cannot observe, the third control `goalLocked` disables, and Export for Web's
> focus restore. For the last, rather than copy R6-F's shape into a second place — which R6-I
> explicitly warned against — the restore became a shared hook both dialogs call. The near-miss:
> a test reached a `ScrubValue` by the role `pointerOnly` correctly removes, so I added a data
> hook for it, then found R6-E had already shipped `data-scrub-readout` for exactly that. Mine
> came back out. Two hooks for one job is the defect this round is about.
