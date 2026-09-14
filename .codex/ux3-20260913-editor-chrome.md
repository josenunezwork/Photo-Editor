# UI round 3 — menus, floating chrome, and editor legibility (2026-09-13)

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, and
`docs/agents/e2e-discipline.md`. The two preceding rounds are recorded in
`ux-20260912-editor-experience.md` and `ux2-20260912-workflow-clarity.md`;
preserve their implemented behavior. ADR 0068 governs the seven large files:
edits inside them are fine, line-count reduction is never a goal.

## Baseline and request

The owner asked for a UI/UX upgrade of the project, implemented through Opus
workflows. The checkout starts clean on `main` at `c77d5f7e`. Delivery is local;
no push or deployment is requested.

## Ground truth from the orchestrator's screenshot tour

Observed on 2026-09-13 against the dev server with a fresh profile and the
bundled layered sample document. Each numbered item is a measured fact that a
lane may cite; a lane that finds one wrong records a dated DEVIATION here.

1. **Menu information architecture.** From `MenuBar.menuTreePin.json`: Image has
   60 top-level items and no submenus; Filter 36 and none; Edit 42 with two;
   View 23 with none; Select 17 with none. Layer already has 13 submenus, and
   `tests/e2e/ux-intuitiveness.spec.ts` pins that pattern. Measured headless at
   1280 × 720 in Pro (`before-shots.mjs`, evidence directory below): the Image
   menu holds 1,715 px of content in a 694 px scroll box, so 59% of its items
   sit below the fold; Edit 1,229 px (44% hidden); Filter 1,061 px (35%
   hidden); View fits. Nothing signals the overflow (`Dropdown.tsx`
   `MENU_CONTENT_CLASS` scrolls silently). Command
   ids derive from the top-level menu label plus the title (`MenuBar.tsx`
   `group: menu.label`; `editorCommands.ts` id derivation), so grouping items
   into submenus of the same menu keeps every id stable. The menu-tree and
   command-catalog pins regenerate with `UPDATE_MENU_TREE_PIN=1` and
   `UPDATE_EDITOR_COMMAND_PIN=1`.
2. **Floating Jobs launcher overlap.** The fixed "Open automation jobs" button
   (`AutomationWorkspaceHost.tsx`, `automationJobsLauncherPositionClass`)
   covers Layers rows in Essentials at 1280 × 720, Inspector fields in Pro, the
   Ask column's document title when Ask is open, the Stop control and status bar
   at 375 × 812, and Start-screen content on the narrow hub. Measured headless
   in Pro at 1280 × 720 with the sample's text layer active: the launcher's
   centre (1225, 682) sits over the Inspector's "Text layer content" textarea
   (`document.elementsFromPoint`).
3. **Untruthful post-Ask strip.** After "Close Ask" the editor keeps a
   bottom-left row reading "Open or create a document to preview an edit" with
   "Open Ask" and "Stop" while the sample document is open. The copy is
   `ASK_COPY.noSource`, selected in `AskExperience.tsx` when `view.source` is
   null; what is missing is an Ask session, not a document. Reproduced at
   1280 × 720 and 375 × 812, and headlessly (`before-shots.mjs`: strip
   present with `getStatus().document` set, zero page errors).
4. **Pro status bar.** One run-on row of about twelve fields at 1280 × 720;
   "Layer: Editable headline text · Text layer…" and the Hint sentence truncate.
5. **Pro dock density.** Three complete Layers rows at 1280 × 720 (254 px of
   chrome above the list). This is the 2026-09-12 design; only strictly
   additive improvements are in scope.
6. **Toolbar icon collisions and the rail's fold.** In Pro the rail lists all
   26 tools in one column and three pairs share an icon: sponge and gradient
   (Droplets), smudge and brush (Brush), blur/sharpen and wand (WandSparkles);
   Dodge/Burn also wears the Reset Colors glyph (RotateCcw).

   > **CORRECTION (orchestrator, 2026-09-13):** the tour first recorded "all
   > 26 tools visible". Measured headlessly at 1280 × 720 in Pro, the rail's
   > scroll box holds 1,036 px of tools in roughly 520 px, and Text, Pen,
   > Direct Selection, Shape, Color Picker, Zoom and Hand sit below its fold
   > with no visible overflow control. The judge dropped the rail-affordance
   > proposal on the strength of the wrong sentence; lane C carries it.
7. **Toasts** render as roughly 350 px banners centred over the top of the
   image.
8. **Narrow Pro editor (375 × 812).** After a viewport resize the canvas sits
   half off-screen; the tool-options row clips (overflow arrows exist); the
   status bar overflows.
9. **Essentials contextual action bar** floats over the bottom-left of the
   image while visible.
10. **Hub and command palette** are in good shape after the last two rounds and
    are out of scope for redesign.
11. **Layers rows truncate** at the 288 px dock width ("Editable headline t…").
12. **Ask column** is dense and governed by ADR 0087 and the Creative Partner
    specs; only bounded additive polish is in scope there.

## Coordination and constraints

Nine read-only Opus reviewers surveyed the app (menus, panels, floating chrome,
editor bars, responsive layouts, dialogs, design-system consistency, keyboard
and accessibility, first-run guidance) and a designer-judge produced the slate
below. Each selected lane runs in its own isolated worktree with cloned
dependencies and explicit file ownership. Root owns this spec, its index,
`CHANGELOG.md`, `docs/manual/*`, `PLAN.md`, serial integration, the landing
gate, and browser verification.

1. Preserve the two preceding rounds' UI and accessible names unless a verified
   problem requires a bounded correction.
2. Retain theme tokens, the Essentials/Pro distinction, existing tool and
   workflow availability, and every copy convention in `AGENTS.md`.
3. Keep document, history and resource semantics, command ids, consent and
   execution gates unchanged. Presentation grants no file, provider or agent
   authority.
4. Do not alter image algorithms, dependency versions, npm scripts, lazy routing
   or bundle limits. Install-precache headroom is about 9 kB gzip; each lane
   measures its own build once at the end and reports the delta.
5. One writer per checkout. `MenuBar.tsx`, `AppShell.tsx`, `PanelDock.tsx`,
   `CanvasView.tsx` and `tokens.css` each have at most one owning lane.
6. Lanes run scoped Vitest, scoped ESLint and `npm run typecheck`; they do not
   run Playwright (the private server ports collide across worktrees). New
   browser specs are listed with `--list` by the lane and executed by root on
   the integrated tree.
7. Root integrates verified lane commits serially, hunts cross-lane
   contradictions in the browser, then freezes executable source for the
   shared final checks.

## Selected implementation

Design brief, binding on every lane: This round enforces one rule above all others:
**the chrome must not lie, and it must not stand on the picture.** Three defect classes
are being closed, and every lane serves them. (1) Truthfulness — a sentence on screen
describes the state that actually holds. The Ask strip must stop saying a document is
missing when the document is open; the More-tools tooltip must stop denying nine tools
exist; a Stop button must not offer to stop nothing. Where a truthful sentence already
ships elsewhere in the product, reuse that exact string — this round invents almost no
new copy. (2) Reachability — no control may be covered, clipped, or off-screen. The
floating Jobs launcher moves out of the raw viewport corner and into the canvas's own
measured gutters; the floating dock buttons clear the tab strip; the canvas re-anchors
when its box changes; the sixty-item Image menu becomes five named groups that fit at
1280x720. (3) One vocabulary — a glyph means one thing, a token spells one way. Four
tool icons stop being duplicates and `RotateCcw` goes back to meaning only "reset"; the
`border-control` token gets one spelling and a gate that keeps it. Binding constraints
for every implementer: use existing tokens and existing copy constants — no new hard-
coded colours, no new sentences where a reviewed one exists; state hues go on a border,
an icon, or a fill, never on label text; `rounded` not `rounded-md`; Unicode ellipsis;
Title Case menu items; "Open or create a document …". Menu regrouping is pure re-nesting
— move whole object literals, never retype them, and command ids, `disabled` predicates
and `disabledReason` strings must survive byte-identical (the catalog pin passing
UNCHANGED is the receipt). Submenu wrapper items carry no `onSelect`, no `commandId` and
no `disabled`, so an unavailable group stays openable and each child keeps explaining
itself. Prefer byte-neutral or byte-negative edits: the install-precache budget has ~9
kB of headroom and the editor chrome is precached. Every lane reports its CHANGELOG and
docs/manual lines to the orchestrator rather than editing those files.

Eight lanes, all independent (the judge's lane E was merged into lane D, its tool-rail
item restored to lane C after the ground-truth correction above, and lane I added from
two proposals the judge dropped only for capacity). Each lane owns the files listed in
the slate record (`final-slate.json` in the evidence directory) and must not edit any
file owned by a sibling; `CanvasView.tsx` and `tokens.css` have no writer this round.
Root applies the one known cross-lane line — the `border-control-border` rewrite in
`NumberInput.tsx` — after lane D merges and before lane G's contract rule runs.

### Lane A — Menu information architecture and the menu bar row (L)

- D1-2: One submenu per registry category in Filter and the Image tail.
- D1-3: Group the Image menu's 23 whole-layer photo actions into Repair & Detail and
  Artistic.
- D1-4: Move the Edit menu's 26 handoff and colour-utility commands into two named
  submenus.
- D1-5+D5-3: Give the menu bar row the overflow affordance the Tool Options row already
  has.
- D3-5+D9-5: The Essentials suggestion bar remembers that you hid it.
- D7-4 (MenuBar line only): A destructive button in the menu bar takes the danger focus
  ring.

Owns: `src/ui/layout/MenuBar.tsx`, `src/ui/layout/MenuBar.menuTreePin.json`,
`src/ui/layout/MenuBar.test.tsx`, `src/ui/layout/useHorizontalOverflow.ts`,
`src/ui/layout/useHorizontalOverflow.test.ts`, `src/lib/shell/contextualActionBar.ts`,
`src/lib/shell/contextualActionBar.test.ts`, `tests/e2e/ux-intuitiveness.spec.ts` and 2
more.
Docs to apply at integration: docs/manual/filters.md:32, :49-50 and the six `####
<Category>` headings at :119-231 — new `Filter ▸ Blur ▸ Gaussian Blur` route.
docs/manual/filters.md:33, :40-44 — the Image-menu narration now describes groups the
menu actually draws. docs/manual/transform-and-crop.md, color-management.md, saving-and-
export.md, selections.md — the ~25 `Image ▸ <photo action>` references become two-hop;
the ~15 geometry and Auto references do not move. docs/manual/color-
management.md:91-92,175-177,601; automation-recipes.md:636-639; canvas-and-view.md:477;
history-and-undo.md:305,335; performance-and-privacy.md:189; preferences-and-
shell.md:240; selections.md:475 — `Edit ▸ …` two-hop routes. CHANGELOG [Unreleased]:
menu grouping, menu-bar overflow navigation, remembered suggestion-bar dismissal.

### Lane B — Floating agent chrome: the Jobs launcher, the Ask strip and the shell gutters (L)

- D3-2+D5-6: Give the Jobs launcher a seat that is not on top of somebody else's
  content.
- D3-1+D9-1: The Ask canvas strip says what is actually missing, and Stop appears only
  when there is work to stop.
- D3-3: The manual Ask strip publishes an avoidance inset instead of being silently
  exempted.
- D5-2: The floating dock buttons stop covering the document tab strip's controls.

Owns: `src/ui/layout/AppShell.tsx`, `src/ui/layout/AppShell.test.tsx`,
`src/automationRuntime/AutomationWorkspaceHost.tsx`,
`src/automationRuntime/AutomationWorkspaceHost.test.ts`,
`src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx`,
`src/ui/automation/agentRun/workspace/AgentWorkspaceShell.test.tsx`,
`src/ui/automation/agentRun/creative/partner/AskCanvasStatus.tsx`,
`src/ui/automation/agentRun/creative/partner/askCopy.ts` and 5 more.
Docs to apply at integration: docs/manual/automation-recipes.md:31 — the launcher's
documented placement changes. CHANGELOG [Unreleased]: Jobs launcher clears editor panels
and the status bar; the Ask canvas strip names the missing Ask source rather than a
missing document; Stop appears only while work is in flight.

### Lane C — Tool rail glyphs, tool copy and canvas toasts (L)

- D4-1+D7-2: Give every tool its own glyph and take the reset glyph back.
- D4-5+D9-2: The More-tools tooltip stops naming 5 of the 14 tools it hides.
- D3-4: Toasts stop landing on the Essentials selection HUD and the zoom readout.
- D3-7: Bound the live toast stack and give it the app's own motion.
- D7-5: Success toasts wear the success token instead of the accent.
- D4-2+D5-4: Give the Pro tool rail the scroll affordance the tab strip and Tool Options
  already have.

Owns: `src/ui/layout/Toolbar.tsx`, `src/ui/layout/Toolbar.test.tsx`,
`src/ui/layout/toolbarCopy.ts`, `src/ui/canvas/overlay/NotificationCenter.tsx`,
`src/ui/canvas/overlay/NotificationCenter.test.tsx`,
`src/ui/canvas/overlay/NotificationCenter.contentAwareScale.test.tsx`,
`src/ui/canvas/overlay/NotificationCenter.keyboard.test.tsx`,
`src/ui/canvas/overlay/notificationCenterMount.ts` and 2 more.
Docs to apply at integration: CHANGELOG [Unreleased]: unique tool glyphs; the More-tools
tooltip counts what it hides; toasts clear the selection HUD, cap the live stack and use
the success token.

### Lane D — Menu and dialog primitives, then the dialog bodies that consume them (L)

- D1-1: Size dropdown menus to the space that actually exists below the trigger.
- D6-1: Escape inside a dialog reverts the numeric draft the release notes already
  promise.
- D6-2 (primitive half): Dialogs can focus a real input instead of the close button.
- D6-3 (primitive half): Draft commit clamps into the field's own min/max.
- D1-6: A truncated disabled-reason chip reveals its full sentence, as the palette
  already does.
- D8-2 (dropdown half): Menu shortcut chords and disabled reasons clear AA on the
  surface they actually sit on.
- D6-2 (call sites): (dialog bodies) Wire initial focus to the first meaningful field in
  every numeric and parameter dialog.
- D6-3 (call sites): (dialog bodies) Geometry and selection fields commit on blur and
  can never describe a size the dialog will refuse.
- D6-1 (Export half): (dialog bodies) Export for Web honours the draft-owns-Escape rule
  and stops hand-copying the dialog surface.
- D6-5: (dialog bodies) Dialog action buttons reach 44px at phone widths.
- D7-4 (SizeOnlyDialog line): (dialog bodies) The Size dialog's clickable label gets a
  focus ring that exists.

Owns: `src/theme/tokens.contrast.test.ts`,
`src/ui/dialogs/CloseDocumentDialog.test.tsx`, `src/ui/dialogs/CloseDocumentDialog.tsx`,
`src/ui/dialogs/ColorRangeDialog.tsx`, `src/ui/dialogs/DocumentSizeDialog.tsx`,
`src/ui/dialogs/ExportDialog.test.tsx`, `src/ui/dialogs/ExportDialog.tsx`,
`src/ui/dialogs/NewGuideDialog.tsx` and 21 more.
Docs to apply at integration: CHANGELOG [Unreleased]: menus size to the space below
their trigger and scroll instead of clipping; unavailable-command explanations are
readable and revealable; Escape reverts a numeric draft instead of closing the dialog.
CHANGELOG [Unreleased]: dialogs open ready to type; size, radius and threshold fields
clamp on commit; dialog actions are pressable on a phone; Export for Web shares the
canonical dialog surface.

### Lane F — Dock and panels: first-screen order, row density and honest headers (M)

- D2-1: Colour entry fields move above the six palette grids.
- D2-2: Layer rows stop spending their one line on "100% · Normal".
- D2-5: The panel-header gesture sentence becomes true on all eight headers.
- D2-4: Pro dock panel headers stay visible while you read their body.
- D2-7 + D2-8: Dock scroll areas cue their overflow, and the stack group's label names
  what is in it.
- D2-6: The Essentials Focus Dock stops repeating the active panel's name and badge.
- D1-1 + D8-2 (Layers half): The Layers context menu sizes to its anchor, and row meta
  clears AA on active and selected rows.

Owns: `src/ui/layout/PanelDock.tsx`, `src/ui/layout/PanelDock.test.tsx`,
`src/ui/layout/PanelDock.badgeParity.test.tsx`, `src/ui/primitives/Panel.tsx`,
`src/ui/primitives/panelMeta.test.ts`, `src/ui/panels/ColorPanel.tsx`,
`src/ui/panels/ColorPanel.test.tsx`, `src/ui/panels/LayersPanel.tsx` and 3 more.
Docs to apply at integration: CHANGELOG [Unreleased]: colour entry reaches the first
screen; layer rows spend their line on what distinguishes them; panel headers stay
visible and describe the gesture they actually perform; the dock cues its overflow.
docs/manual/layers.md — if it quotes the row meta format, update the example.

### Lane G — Dead design tokens and the gate that ends the class (M)

- D7-1: Make the 48-site spelling the real one and pin it.
- D7-3: Twelve more dead colour classes, and the derived rule that ends the whole class.
- D7-4 (remaining sites): Nine controls adopt the three shared focus rings, and two dead
  ring names are repaired.

Owns: `tailwind.config.js`, `scripts/check-ui-contract.ts`, `scripts/check-ui-
contract.test.ts`, `src/ui/primitives/Select.tsx`, `src/ui/primitives/SearchInput.tsx`,
`src/ui/primitives/ToggleGroup.tsx`, `src/ui/panels/properties/ParamControl.tsx`,
`src/ui/panels/properties/ToneWidgets.tsx` and 27 more.
Docs to apply at integration: CHANGELOG [Unreleased]: field and control borders render
their token on every surface; the Circle It review strip gains focus indication;
provenance and proposal readouts gain their backgrounds; a contract rule now rejects
colour utilities that emit no CSS.

### Lane H — Editor bars and canvas fit at 1280 and 375 (M)

- D5-1: Re-anchor the canvas view when the canvas box resizes.
- D4-3: Let the Hint sentence finish at 1280, and give the status bar one key style.
- D4-4+D5-5: Compact the Tool Options identity block at phone widths, as the same bar's
  empty state already does.
- D8-1 (bars only): Status-bar and Tool Options accessible names land on hosts that can
  carry them.
- D8-4: Pressing B, E or V announces the tool it switched to.

Owns: `src/ui/layout/StatusBar.tsx`, `src/ui/layout/StatusBar.test.tsx`,
`src/lib/shell/toolStatus.ts`, `src/lib/shell/toolStatus.test.ts`,
`src/lib/shell/statusBar.ts`, `src/lib/shell/toolHints.ts`,
`src/ui/layout/ToolOptionsBar.tsx`, `src/ui/layout/ToolOptionsBar.test.tsx` and 2 more.
Docs to apply at integration: docs/manual/accessibility.md — add the tool-switch
announcement to the 'What a screen reader is told' section, which currently lists five
canvas channels and no tool channel; add the `navigation` landmark named 'Application
menus' to the landmark table; and rewrite the stale Recent Notifications known-gap
entry, whose 'use Shift+Tab as the current workaround' text was falsified by commit
5544022e on 2026-09-10 (verify the forward-Tab behaviour in a browser before deleting
the residual sentence — only the ENTRY path was fixed). CHANGELOG [Unreleased]: the
status-bar hint stays readable at 1280 and the bar uses one key style; Tool Options
gives its controls the row at phone widths; the canvas keeps its framing when the window
or dock changes; status readouts expose their sentences to assistive technology.

### Lane I — Command palette announcements and the shortcuts cheat sheet (S)

- D8-3: The command palette never announces what its 426 commands narrowed to.
- D9-3: The "?" cheat sheet documents no pointer or canvas key — searching it for "pan",
  "space" or "escape" returns nothing.

Owns: `src/ui/layout/CommandPalette.tsx`, `src/ui/layout/CommandPalette.focus.test.tsx`,
`src/ui/layout/CommandPalette.availability.test.tsx`,
`src/ui/layout/CommandPalette.agentOffer.test.tsx`, `src/lib/shell/keymap.ts`,
`src/lib/shell/keymap.test.ts`.
Docs to apply at integration: docs/manual/accessibility.md:568-570 — the palette result-
state gap now ships (pin/unpin still does not). docs/manual/shortcuts-and-command-
palette.md — the cheat sheet gains a Canvas and Pointer section.

### Integration order and the contradiction hunt

Merge serially into `main`: D, then the `NumberInput.tsx` rewrite, then G, A, B, C, F,
H, I, running `npm run typecheck` and the merged lanes' focused tests between merges.
Three pins must pass byte-unchanged across the whole merge —
`MenuBar.commandCatalogPin.test.tsx`, `MenuBar.memoDeps.test.ts` and
`commandAliases.test.ts` — and `MenuBar.menuTreePin.json` may change by nesting only.
Then hunt, in the browser on the merged tree: (1) submenus that now flip upward under
lane D's anchor-relative height with lane A's nesting, at 1280 × 720 and 375 × 812; (2)
the Jobs launcher gutter against lane F's dock changes, with the launcher band table
byte-identical; (3) lane C's toast anchor against lane B's peek inset, with the zoom bar
steady at 1280 × 720 and lifted at 375 × 812; (4) lane G's contract rule against every
sibling's new class names, on the fully merged tree; (5) the 375 × 812 save-state field
both laid out and hit-testable after lanes B and H; (6) exactly one announcement per
tool switch after lane H; (7) no lane edited a pin to go green.

## Verification

On the integrated source run Node 24 `npm run verify`,
`npx vitest run --no-file-parallelism`, then the default and Agent Run
Playwright suites sequentially with `--workers=2`, then
`vite-node scripts/check-bundle-budget.ts` against a Node 24 build. Record
exact totals, skips, exits, revisions, browser observations, scope exclusions
and remaining qualification limits. Evidence logs belong under
`/private/tmp/photo-ux3-evidence-20260913/`.
