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

## Outcome

All eight lanes shipped every item they were briefed (37 dated deviations recorded below); root
merged them serially with zero conflicts, applied the cross-lane one-liners, ran the browser
contradiction hunt, fixed the three defects it found, and landed the round on `main`.

### Verification evidence

Final executable source `451814ee` on Node 24.20.0: `npm run verify` exit 0; full serial Vitest **18025 passed, 32 skipped across 1437 files** in 541.10s; Agent Run Playwright **253 passed** in 10.6m and default Playwright **162 passed** in 5.9m, two workers, run sequentially and never concurrently; bundle gate on the Node 24 build: `Bundle-size budget OK: entry index-DRq_bj4Q.js 203.43 kB, boot 524.48 kB, install-precached 1096.60 kB, on-demand Agent Run 628.79 kB [agent-lazy 566.64 kB, agent-brief-lazy 5.05 kB, agent-review-lazy 5.14 kB, agent-project-lazy 32.81 kB, agent-learn-lazy 10.49 kB, agent-look-lazy 8.65 kB], non-Agent on-demand 346.05 kB gzip (budgets: entry <= 340.00 kB, boot <= 700.00 kB, install-precached <= 1126.00 kB, on-demand Agent Run <= 642.00 kB, non-Agent on-demand <= 351.00 kB gzip); shape guard clean.`. Logs: `/private/tmp/photo-ux3-evidence-20260913/`.

Root browser checks on the merged tree at 1280 × 720 and 375 × 812: the Image, Filter and Edit
menus fit and open their submenus on screen; the Jobs launcher sits inside the canvas control stack
in Essentials, Pro and with Ask open, and in the corner on the Hub; the post-Close-Ask strip reads
the truthful sentence; the sample opens fitted inside the editor box and stays fitted through the
Ask column and a phone resize; a hand-held zoom survives a resize.

### Limits

Native VoiceOver, Safari, physical touch, OS-level 200% zoom, coverage floors, the shipped-artifact
and agentic browser suites, and live provider or hosted services were not newly qualified. The
follows-canvas rule means an untouched view re-fits when the dock or the Ask column changes the
box; a hand-held view never rescales. Delivery is local on `main`; no push or deployment was
requested or performed.

## Integration record (root, 2026-09-13)

All eight lanes merged into `main` serially in the order D → G → A → B → C → F → H → I with
zero textual conflicts. The three pins passed byte-unchanged (`MenuBar.commandCatalogPin`,
`MenuBar.memoDeps`, `commandAliases`), and a programmatic diff of `MenuBar.menuTreePin.json`
showed only re-nesting: 26 Edit, 45 Image and 35 Filter leaves moved under named submenus with no
leaf lost, added, or changed in label, `disabled`, reason, id, side effect, dialog flag or shortcut.

Root applied the three cross-lane one-liners lane G named (`NumberInput.tsx` and two dead
spellings in `AgentProjectBriefEditor.tsx`) and sentence-cased lane A's two new overflow labels
(tooltips and accessible names are sentence case). Lane F's one edit outside its list — a jsdom
`ResizeObserver` stub in `PanelDock.width.test.tsx` — was reviewed and kept.

### The contradiction hunt found two real defects and one unfulfilled claim

> **INTEGRATION (root, 2026-09-13): lane B's launcher seat never resolved.** The Jobs launcher is
> `position: fixed` and is rendered by `AutomationWorkspaceHost` *outside* the `.app-chrome` grid
> where lane B declared `--editor-right-gutter` and `--editor-bottom-gutter`, so every `var()` in
> its position class fell back to `0px`: at 1280 × 720 in Pro it sat at `right: 12px; bottom:
> 104px` over the Inspector, and with Ask open it sat inside the Ask column over the composer —
> worse than the seat it replaced. Lane B's unit tests pinned the class strings and the grid's
> declaration, which is exactly what a browser was needed to falsify. Root now declares the same
> variables on the external automation host wrapper as well, and gives the Hub — which draws no
> canvas stack — the plain corner seat. Verified in the browser in Essentials, Pro, with Ask open,
> on the Hub and at 375 × 812.

> **INTEGRATION (root, 2026-09-13): lane B's manual-strip inset rescaled the photo on desktop.**
> Publishing the peek inset for the desktop manual Ask strip (D3-3) fed the CR-era CanvasView
> effect that fits the photo above a published inset, so every window or dock resize while that
> strip was visible changed the zoom (57% → 35% at 1280 × 720). The manual strip now lifts the
> corner controls but never refits the photo: the refit is gated on the manual panels presentation
> being inactive, so only the phone peek sheet, whose strip is a third of the screen, still earns it.

> **INTEGRATION (root, 2026-09-13): lane H's re-anchor was correct arithmetic against the wrong
> first box.** The initial fit is consumed against the first measured box, which on the PM-first
> shell is the hub's full-bleed box before the lazy toolbar and dock mount around it. Translating
> that fit by half the later delta centred a picture wider than the editor box it ended up in, and
> four editor canaries whose drags assumed the old left-aligned overflow went red; separately, a
> live window resize never translated at all because the observer publishes a collapsed box
> mid-layout, which the re-anchor's "both boxes measured" gate treated as a fresh origin. Root
> replaced the rule with one the user can predict: **a view the user has not taken hold of keeps
> fitting the box it is given** (`viewportFollowsCanvas`, set by the initial fit and Fit to Window,
> cleared by any hand-held zoom or pan and on tab restore), **and a hand-held view keeps its zoom
> and only translates**, against the last *measured* box (`measuredCanvasSize`) so a collapsed
> intermediate box cannot lose the anchor. The sample now opens fitted inside the editor box at
> 47% instead of overflowing it at 57%, follows the Ask column open and closed, and fits the
> 375 × 812 canvas at 13%; a zoomed view survives all of those with its zoom intact.

Lane C's negative rail assertion ("Essentials at 1280 × 720 renders neither chevron") was
arithmetically wrong — that column is 525 px in a 472 px box — and the e2e lane moved it to
1280 × 900. Lane F's note that the spec's install-precache headroom figure (~9 kB) was stale is
correct: the gate reports 33.37 kB of headroom at the round's base.

### Round-close additions to the integration record

> **INTEGRATION (root, 2026-09-14): a Radix Select stole focus that the user had moved.** The
> radial-symmetry editor canary went red once under two-worker load, passed alone, and then
> reproduced 1 in 6 at this round's HEAD against 0 in 6 at `c77d5f7e`, so it was a real race, not
> a flake. Radix restores focus to a Select's trigger when the content UNMOUNTS — after the
> pop-out animation, not at the moment of the choice — so a control the user focused during that
> window had focus yanked back, and the next Enter reopened the list. `Select.tsx` now restores
> only when focus is still inside the closing list or has fallen to the body. Repeating the canary
> six times under two workers then passed.

> **INTEGRATION (root, 2026-09-14): two touch-consent assertions were red before this round.**
> Both reproduced at `c77d5f7e` in a throwaway worktree. Clause 1 had not declared
> `onViewAutopilotOutput=`, a plain press callback the shell has carried since the Autopilot
> round; clause 14 counted only the `min-h-[44px]` spelling of the 44 px floor, which lane G's
> focus-ring pass rewrote to the identical `min-h-11`. The vocabulary now declares the callback
> and the floor counts either spelling; deleting one floor from the strip makes the repaired
> assertion red, and the source was restored byte-identically (sha256 587013f0…).

## Implementation DEVIATION records (2026-09-13)

Each lane recorded its dated deviations in its structured report; they are reproduced here
verbatim so the spec stays the historical record the playbook requires.

### Lane A — worktree-wf_1e3cdcb8-c62-1 @ b518cbb2

> **DEVIATION (implementation, 2026-09-13): the lane brief's item 3 contradicts itself about
> `Save Contrast Pair`.** The brief says the Edit submenus preserve "each leaf's object literal
> verbatim and its relative order", but the explicit target list it then gives places `Save
> Contrast Pair` fourth in `Color Palette ▸` (right after `Copy Contrast Summary`), whereas the
> shipped source (MenuBar.tsx:2422 at fb534a27) had it seventh, after the three CSS-token
> commands. I followed the explicit list — it groups the two contrast commands together, which
> is the point of the grouping — so exactly one leaf changed relative order; every other leaf
> kept its. Receipt: the menu-tree pin's Edit leaf multiset is byte-identical before and after,
> and the alias suite passes untouched.

> **DEVIATION (implementation, 2026-09-13): the new menu-row control names are Title Case, which
> breaks with the two shipped siblings.** The brief specifies the accessible names 'Show Earlier
> Menus' and 'Show Later Menus', and I shipped those verbatim so root's browser check matches.
> But the same control class already ships twice in sentence case — `toolOptionsBarCopy.ts` has
> 'Show previous tool options' / 'Show next tool options' and `documentTabStripCopy.ts` has
> 'Show previous document tabs' / 'Show more document tabs' — and AGENTS.md §Copy conventions
> puts Title Case on dialog titles and menu items, not on control labels. This is the round's
> one new pair of sentences (`src/ui/layout/menuBarCopy.ts`); if root would rather have one
> vocabulary here, changing the two constants to 'Show earlier menus' / 'Show later menus' is a
> two-line edit and the unit test and the 375x812 browser case both read the constant, never the
> sentence.

> **DEVIATION (implementation, 2026-09-13): the hook returns `{ overflow, scrollByPage }`, not
> `{ present, atStart, atEnd, scrollByPage }`.** The brief describes "a hook returning `{
> present, atStart, atEnd }` … with a `scrollByPage(direction)` helper". Returning the three
> flags as one nested `overflow` object is what makes the identity-compare guard observable to
> the caller and to its test (a repeated measurement returns the *same object reference*, which
> is the property that stops the ResizeObserver loop); flattening them would have published
> three fresh primitives per call and hidden exactly the invariant the guard exists for.
> `NO_HORIZONTAL_OVERFLOW` is exported for callers and tests. The brief's 24px
> ArrowLeft/ArrowRight is implemented as a 24px (h-6 w-6) button carrying ToolOptionsBar's 14px
> (h-3.5) icon, matching the shipped siblings' proportions.

> **DEVIATION (implementation, 2026-09-13): `paletteDisabledReason.ts` enumerates the 23 photo-
> action titles as an inline `||` chain, not an exported list.** The brief cites
> "paletteDisabledReason.ts:246-281 — the same 23 titles are already enumerated as one family";
> the family is real and the count is right, but it lives at :245-278 as a chain of `title ===
> …` comparisons inside `paletteDisabledReason`, with no exported array. The regrouping guard in
> MenuBar.test.tsx therefore asserts the two submenu rosters explicitly rather than deriving
> them from that module. (The Filter/Image-tail guard *is* derived, from
> `opDefinitionsByCategory()`, so a new registry op joins its category without editing the
> test.)

### Lane B — worktree-wf_1e3cdcb8-c62-2 @ 9790328a

> **DEVIATION (implementation, 2026-09-13): the right gutter needs a fourth branch the brief's
> three expressions omit.** The brief specifies `--editor-right-gutter` as "`agentWorkspaceWidth
> + 4` when the agent is in-column, else `panelWidth + 4` when panels or manual panels are
> active, else 0px — the same three expressions the grid template already evaluates at
> :706-722". The template actually evaluates a branch *between* those two: `narrowWorkspace ||
> (agentWorkspaceActive && !agentManualPanelsActive)` draws no right column at all, so below the
> 699 px `PANEL_DOCK_NARROW_MAX_WIDTH` threshold `showPanels` can be true while the dock is a
> temporary sheet. The literal rule would inset the launcher by a 288 px dock that is not on
> screen and float it in the middle of the photo at phone widths. Implemented mirroring the
> template branch for branch; mutation receipt 2 breaks exactly this branch and turns `AppShell
> editor stage gutters > keeps the right gutter at zero when the dock is hidden or is a narrow
> sheet` red.

> **DEVIATION (implementation, 2026-09-13): AppShell keeps a presentation guard on the peek
> inset; only the manual-panels exemption is removed.** The brief says to "take the inset from
> the reported mode rather than the sheet flag". Taken literally — reading `agentSheetMode.mode`
> with no presentation guard — a standing peek request survives a resize to a wide column
> viewport where the Shell has stopped republishing and no strip exists; the shipped case
> `AppShell agent sheet peek > ignores a standing peek request on a wide viewport and clears the
> inset` goes red, and the comment at :431-432 ("a wide viewport, a closed workspace, or Hub/Zen
> taking the stage all ignore a standing peek request") becomes false. Implemented as
> `agentFloatingStripActive = agentWorkspaceActive && (agentManualPanelsActive ||
> agentWorkspacePresentation === 'sheet')`: the sheet-only flag is gone, the value comes from
> the reported mode, and the exemption the item targets is the only thing removed. Mutation
> receipt 7 restores the old expression and turns the new manual-strip case red.

> **DEVIATION (implementation, 2026-09-13): item 4's prescribed value is right, its two
> justifying numbers are not.** The brief says to use `top-11` "(44px), clearing the 32px strip
> with an 8px gap and matching the 12px inset they already use horizontally". 44 − 32 = 12 px,
> not 8, and the horizontal inset is `right-2` = 8 px, not 12. The prescribed `top-11` is
> implemented unchanged; the source comment states the arithmetic correctly (44 px clears the 32
> px strip) rather than repeating the brief's figures.

> **DEVIATION (implementation, 2026-09-13): the post-Ask strip is reached by "Show Editor
> Panels", not by "Close Ask".** GROUND TRUTH 3 and item 2 both describe the strip as appearing
> "after Close Ask". `ASK_COPY.close` is wired to `closeAgentWorkspace` → `closeWorkspace: () =>
> set({ open: false, editorPanelsVisible: false })` (src/lib/shell/agentWorkspaceLayout.ts:283),
> which leaves no strip at all. The manual presentation comes from `showEditorPanels` (:286),
> i.e. the `ASK_COPY.showEditorPanels` control, which is how eight shipped `cp-*` specs already
> reach it. The defect itself reproduces exactly as described — only the named control is wrong.
> The new browser case takes the real route and says so in its doc comment.

### Lane C — worktree-wf_1e3cdcb8-c62-3 @ 1a40e2df

> **DEVIATION (implementation, 2026-09-13): the rail has no content wrapper to observe, so the
> second observed node from `DocumentTabStrip.tsx:54-89` was deliberately not copied.** The
> brief's item 6 step 1 says to observe "both the viewport and its first element child, as that
> file does". In `DocumentTabStrip.tsx:80-83` the viewport's first element child is a single
> `min-w-max` wrapper holding every tab, so observing it measures the whole content box. The
> tool rail's scroll viewport (`Toolbar.tsx`, `role="toolbar"`) has no such wrapper — its
> children are the per-tool `Tooltip` wrappers directly, so its first element child is one 36px
> button and observing it would report nothing useful. The observer therefore watches the
> viewport only, and the one thing that changes the rail's content height — the Essentials/Pro
> tool list — is picked up through the effect's dependency on `directTools` (a referentially
> stable module constant per mode, 12 entries vs 26). Coverage is complete: box changes are
> observed, content changes are dependency-driven. The comment in the source records this.

> **DEVIATION (implementation, 2026-09-13): the chevrons follow `ToolOptionsBar.tsx:357-368`,
> not `DocumentTabStrip.tsx:286-305`, because the two shipped exemplars disagree and the brief
> asked for the ToolOptionsBar behaviour.** The brief's item 6 step 2 says to render the
> chevrons "only when `present`, and `disabled` at the respective end, exactly as
> `DocumentTabStrip.tsx:286-305` does". Read at those lines, DocumentTabStrip does not disable
> at the end — it renders each chevron only while `overflow.present && !overflow.atStart` /
> `!overflow.atEnd`, so the control disappears rather than greying out.
> `ToolOptionsBar.tsx:357-368` is the exemplar that actually matches the prescribed behaviour
> (`{present ? <button disabled={atStart} …>`). The prescribed behaviour was implemented, using
> ToolOptionsBar's exact `disabled:cursor-not-allowed disabled:opacity-40` classes so the
> disabled state is not a new invention. Sizing follows the brief (`h-5 w-9`) with the
> swap/reset control's `focus-ring grid place-items-center rounded text-muted … hover:bg-hover
> hover:text-primary`; note the cited swap/reset buttons at `Toolbar.tsx:306`/`:317` are `h-5
> w-5`, not `h-5 w-9`, so only the class vocabulary was copied from them, not the width.

> **DEVIATION (implementation, 2026-09-13): item 6's overflow premise was confirmed by
> arithmetic against the repository's own layout tokens, not by reading `scrollHeight` in a live
> browser.** The brief's item 6 says "the lane should open Pro at 1280 x 720 and read
> `el.scrollHeight` vs `el.clientHeight` on the rail's scroll container"; the lane's own check
> list forbids running `npm run dev` and any Playwright suite, and the round spec constraint 6
> forbids a lane server because the private ports collide across worktrees. The measurement was
> therefore reproduced from source: 26 `TOOL_IDS` x 36px (`IconButton.tsx:26` default size `md`,
> no `size` passed at `Toolbar.tsx:233-245`) + 25 x 4px `gap-1` = 1,036px, which is the
> orchestrator's headless figure to the pixel; the box is bounded by `AppShell.tsx:682`'s grid
> minus `--topbar-h` 40 / `--optionsbar-h` 40 / `--statusbar-h` 26 (`tokens.css:131-133`), the
> 32px tab strip, the aside's 16px `py-2` and the ~76px fixed colour cluster, leaving ~490px.
> Content exceeds the box by more than 2x, so GROUND TRUTH 6's dated CORRECTION stands and no
> DEVIATION against it was needed. The affordance is self-withdrawing (`present` false when the
> column fits), so a wrong premise could not have regressed a tall window — but root should
> still confirm the live `scrollHeight` reading in the browser (listed in browserChecksForRoot).

### Lane D — worktree-wf_1e3cdcb8-c62-4 @ a26c31b1

> **DEVIATION (implementation, 2026-09-13): item D6-5's `min-h-11 md:h-8` is not implementable,
> and the precedent it cites is not a height hatch.** CSS resolves `min-height` after `height`,
> so `min-h-11 md:h-8` computes to 44px at *every* width — it would silently change desktop
> density and every docs screenshot, the exact outcome the item says it is avoiding. The cited
> precedent, `TextLayerDialog.tsx:114`, is a `<Select value={fontFamily}/>` line; the `md:`
> hatch two lines below it (`:116`, `md:grid md:grid-cols-[72px_auto_1fr]`) is a layout hatch,
> and `md:h-8` is emitted nowhere in `src`. The shipped precedent the item also names,
> `ConfirmDialog.tsx:81,90`, uses a bare `min-h-11` at all widths. Built as `min-h-11
> md:min-h-8`, which is what the item's stated intent requires, exported as
> `DIALOG_ACTION_HEIGHT_CLASS` and pinned in `dialogLayout.test.ts` with the reasoning recorded
> in the source comment. The pin also asserts the absence of `md:h-8` so the wrong pair cannot
> come back.

> **DEVIATION (implementation, 2026-09-13): item D1-6's "mirroring CommandPalette.tsx:686
> exactly" is imprecise about placement.** At `:686` the palette puts
> `title={disabledReasonLabel ?? undefined}` on the `role="option"` ROW, not on the chip span at
> `:707-711`. I implemented the brief's instruction (title on the chip span), which is also what
> the item's own test note requires, and asserted both halves rather than assuming: the chip
> carries the title and the menuitem does not, so the reason is announced exactly once through
> the item's `aria-label`. The mechanism the evidence was really pointing at — a native `title`
> rather than a Radix tooltip inside an open menu — is mirrored faithfully.

> **DEVIATION (implementation, 2026-09-13): the select-on-open contract cannot be asserted on
> the numeric fields.** `HTMLInputElement.selectionStart` is specified to be `null` on `<input
> type="number">`, so `.select()` is not observable there. The `{ select: true }` behaviour is
> therefore pinned on the six text-input dialogs in `dialogNameInputs.test.tsx` (selection spans
> the whole pre-filled value) and the numeric dialogs assert focus placement only. The
> `.select()` call still runs for them, and browsers do honour it visually.

> **DEVIATION (implementation, 2026-09-13): one mutant proposed by item D6-3's call-site half is
> equivalent, and was replaced.** Re-adding `Math.max(1, next)` around the SizeFields commit
> does not turn any test red, because the primitive already clamps to the same floor — which is
> precisely why the wrapper is redundant and the item asks for its deletion. The receipt below
> instead reverts SizeFields to a per-keystroke `NumberInput`, which is non-equivalent and takes
> three tests red.

> **DEVIATION (implementation, 2026-09-13): commit-on-blur tests are in a new co-located file,
> not in `dialogNameInputs.test.tsx`.** The New Guide orientation case needs a stand-in for
> Radix's portalled `Select`, and a module mock in `dialogNameInputs.test.tsx` would reach the
> six name-dialog focus pins that file exists to hold. The tests live in
> `src/ui/dialogs/dialogNumericFields.test.tsx` — the same directory, within this lane's
> ownership — with a header comment saying why. `dialogNameInputs.test.tsx` still gained the
> numeric dialogs' initial-focus pins, as the brief asks.

### Lane F — worktree-wf_1e3cdcb8-c62-5 @ 6e31af5b

> **DEVIATION (implementation, 2026-09-13): the panel-header gesture sentence is on the tooltip
> only, never on an accessible name.** The lane brief cites
> `src/ui/primitives/Panel.tsx:99,106,112` as "the gesture string appended unconditionally to
> both the aria-label and the tooltip of every panel header", and the judge's risk note says the
> change "touches the accessible name of eight header buttons, so any selector matching the old
> sentence breaks". `panelHeaderToggleMeta` actually builds `ariaLabel` at lines 105 and 111
> WITHOUT the gesture and appends it only to `tooltip` at 106 and 112. No accessible name
> changed in this edit. A repo-wide grep for 'Option-click to focus this panel' across src,
> tests, docs and scripts returned exactly four hits: the constant itself and the three tooltip
> expectations in `panelMeta.test.ts`. The copy change therefore carries materially less risk
> than specified, and the three pins were updated in place.

> **DEVIATION (implementation, 2026-09-13): the Automation Panel needs no `headerButtonRef`; the
> item's second half is dropped.** The brief asks to "give the Automation Panel a
> headerButtonRef like its siblings". The siblings' refs exist solely for
> `panelDockFocusRequest`, which cannot address Automation: `requestPanelDockFocus` returns
> early unless `visiblePanelDockPanelIds(mode).includes(panel)`
> (`src/state/slices/workspaceSlice.ts:155`) and the focus effect indexes
> `panelHeaderRefs.current[request.panel]` (`src/ui/layout/PanelDock.tsx:395`), both typed to
> `PanelDockPanelId`, which has no 'automation' member (`src/lib/shell/panelDock.ts:67`). A ref
> added there would be written and never read. Built the behavioural half only:
> `toggleAutomationPanelHeader` now takes the altKey branch (`setAllPanelsCollapsed(true)` then
> `setAutomationPanelCollapsed(false)`), which is what made the shared promise false on that
> header.

> **DEVIATION (implementation, 2026-09-13): the Pro dock draws nine panel headers, not eight.**
> The item title says "all eight headers". Measured by rendering the Pro dock and counting
> `button[aria-expanded]`: nine — the eight `PANEL_DOCK_PANEL_IDS` panels plus Automation, which
> is state-local to `PanelDock` rather than a dock panel id. The sticky-header test asserts nine
> and says why.

> **DEVIATION (implementation, 2026-09-13): `PanelDock.badgeParity.test.tsx` reads the Pro dock
> headers, not the Essentials header chip, so D2-6 needed no repoint.** The brief asks to "check
> whether it reads the header chip rather than the tab chip; if so, repoint it at the tab".
> `renderedBadge()` (badgeParity lines 85-97) finds `button[aria-expanded]` whose
> `span.truncate` matches the panel title — the Pro `PanelHeader` toggles — and all three of its
> cases set `experienceMode: 'pro'`, where the Essentials Focus Dock never renders. The deleted
> h-9 header was invisible to it. Verified by running the file before and after the deletion: 3
> passed both times.

> **DEVIATION (implementation, 2026-09-13): `type="auto"` mounts a ResizeObserver at commit,
> which two jsdom test files did not stub.** Radix defers `ScrollAreaScrollbarAuto` — and
> therefore `useResizeObserver` — until a pointer enters when `type="hover"`
> (dist/index.mjs:160-191), so under the old default the observer was never constructed in
> jsdom. With `type="auto"` it is constructed on mount, and every test that renders `PanelDock`
> without a stub throws `ReferenceError: ResizeObserver is not defined` from React's commit
> phase. Blast radius measured across the repo: exactly two files —
> `PanelDock.badgeParity.test.tsx` (mine, 3 tests) and `PanelDock.width.test.tsx` (5 tests).
> `AppShell.test.tsx`, `AppShell.studioRecoveryWitness.test.tsx` and `memoizedPanels.test.tsx`
> were re-run and are unaffected (the two AppShell files mock PanelDock; all three already stub
> the observer). Both affected files now carry a 12-line `ResizeObserverMock` + `vi.stubGlobal`
> with the reason. See blockers: `PanelDock.width.test.tsx` sits outside my positive ownership
> list.

> **DEVIATION (implementation, 2026-09-13): install-precache headroom is ~33 kB gzip, not ~9
> kB.** The round spec states "Install-precache headroom is about 9 kB gzip" and constraint 4
> repeats it. Measured on this lane's Node 26 build with `scripts/check-bundle-budget.ts`:
> install-precached 1092.63 kB against a 1126.00 kB budget — 33.37 kB free. Lanes budgeting
> byte-neutral edits against a 9 kB figure have roughly 3.7x the room the spec promised.
> (Absolute figure on this lane's tree only; no baseline rebuild was run — see the bundle
> field.)

> **DEVIATION (implementation, 2026-09-13): the stack group ships all three of its panels
> expanded, not just Color.** Item 5 cites `src/lib/shell/panelDock.ts:110-119` as "color:
> false, so Color is expanded in that group from first paint". The same literal also has
> `layers: false` and `history: false`, so Layers, History and Color are ALL open on first paint
> in that group — which strengthens the case for both the new label and the overflow cue rather
> than weakening it. The Inspector group's "five collapsed headers" figure is confirmed: scopes,
> navigator, channels, project from that literal, plus Automation, whose
> `loadAutomationPanelCollapsed()` returns true when unset.

### Lane G — worktree-wf_1e3cdcb8-c62-6 @ 5d54f277

> **DEVIATION (implementation, 2026-09-13): D7-3's premise that the derived rule's leftovers are
> "Tailwind's non-colour keywords" is false on this tree, and a line-based rule of that shape
> cannot ship.** The brief instructed running the enumeration against the unmodified tree first;
> I did, over every `F-<name>` in every `.ts`/`.tsx` line. The leftovers are not Tailwind
> keywords — they are project vocabulary that happens to collide with a colour family: `ring-
> assist` (a tool id, src/lib/shell/toolStatus.ts:157,463), `'shadow-zone brightness'` (a
> display name, src/ui/automation/agentRun/agentProposalHumanization.ts:47), `outline-style` (a
> word in a command description, src/lib/shell/opSearch.ts:137), `text-anchor` / `fill-opacity`
> / `stroke-width` / `stroke-dasharray` (SVG attribute names,
> src/lib/automation/studio/delivery/svgHandoff.ts and src/lib/text/textCss.ts:255), `border-
> radius` / `border-left` / `text-align` (CSS property names,
> src/lib/automation/studio/lab/labBlindReview.ts:562-569), `accent-blob` (a fixture id), `from-
> args`, `fill-layer-to-selection`, `text-to-selection-subtract` (command ids). A line-based
> rule reports all of them, and no honest keyword table can contain them. BUILT INSTEAD: rule 10
> reads `className` attributes in `.tsx` only, with same-file class constants expanded into them
> (the expander rule 7 already had, now extracted and shared rather than duplicated). Within
> that scope the population is 124 distinct names and the per-family tables really do contain
> only documented Tailwind 3 utilities. Measured false positives over the whole tree: zero.
> KNOWN LIMIT, documented in the source: a class list imported from another module (e.g.
> `ASK_SHORT_CHROME.inputPadding`) is out of reach — the same limit rule 7 already has; rule 9
> stays line-based so it still covers the one token that has actually been misspelled in a copy
> module.

> **DEVIATION (implementation, 2026-09-13): the survey's grep missed two more dead field-border
> spellings, and they are in a file this lane may not edit.** The brief counted 11 `border-
> control-border` and 9 `border-border-control`. It did not count `border-l-border-control`
> (src/ui/automation/agentRun/AgentProjectBriefEditor.tsx:521) or `bg-border-control` (:531),
> because neither substring-matches either spelling. Both are dead under the old config and the
> new one: they draw the Agent Project brief's "Undone" decision chip, so its 2 px left border
> falls back to Preflight `#e5e7eb` and its 6 px status dot has no fill at all — an invisible
> dot beside the word. Found by rule 10, not by grep. AgentProjectBriefEditor.tsx is not in this
> lane's allowlist and no sibling is named as its owner, so the edit is reported as a blocker
> rather than made.

> **DEVIATION (implementation, 2026-09-13): a third dead ring name exists that D7-4 did not name
> — `focus-within:ring-focus` at src/ui/dialogs/SizeOnlyDialog.tsx:86.** `ring-focus` resolves
> to nothing, so the "Constrain proportions" label showed no container focus at all. This is the
> same line lane D/E is already converting to `focus-ring-within` under "D7-4 (SizeOnlyDialog
> line)", so it self-heals at integration and no edit was made here. It is listed in blockers
> only because rule 10 reports it until lane D lands.

> **DEVIATION (implementation, 2026-09-13): scripts/check-ui-contract.test.ts selected rules by
> position, and appending a rule would have silently re-pointed those suites.** The rule 7 and
> rule 8 suites read `buildRules(CONFIG_SOURCE).at(-2)` and `.at(-1)`. Appending rule 9 moved
> both. They now resolve through a `ruleMatching(fragment)` helper that throws unless exactly
> one rule matches, so the next lane to append a rule gets an error instead of two suites
> quietly testing the wrong thing. No assertion was weakened.

### Lane H — worktree-wf_1e3cdcb8-c62-7 @ 0060d10c

> **DEVIATION (implementation, 2026-09-13): the aria-keyshortcuts half of item 4's rationale is
> wrong.** The brief says giving the ToolOptionsBar identity cluster `role="group"` "is what
> keeps the aria-keyshortcuts attribute alive". `aria-keyshortcuts` is a GLOBAL ARIA
> state/property, supported on every role including `generic`; ARIA 1.2 prohibits only `aria-
> label` and `aria-labelledby` on `generic`. The attribute was never discarded — it was attached
> to an unnamed, non-focusable host, where no assistive technology would surface it. The role is
> what makes the NAME land, and the name is what makes the shortcut announcement meaningful.
> Built exactly as specified; only the reason changes.

> **DEVIATION (implementation, 2026-09-13): the cited "shipped correct pattern" is only half
> correct.** MenuBar.tsx:3797-3803 is cited as the model to apply verbatim. Read: it carries the
> sr-only sibling AND still carries the prohibited `aria-label` on the same roleless `<div>`.
> Only the sr-only half works; that `aria-label` is as dead as the ones this item removes. I
> followed the brief's instruction to drop the label in StatusValue and PickerStatusValue rather
> than copying MenuBar byte-for-byte. MenuBar.tsx belongs to lane A, so its residual dead label
> is recorded here as follow-up rather than fixed.

> **DEVIATION (implementation, 2026-09-13): "the bar exposes exactly ONE live region" cannot
> hold for the no-document branch.** Item 5 asks that the no-document identity cluster also
> become a live region, but that branch already ships `role="status"` on its explanation
> sentence at ToolOptionsBar.tsx:271 — a shipped element I do not own the copy for and did not
> move. That branch therefore necessarily has two. The guard is pinned as written for the with-
> document bar (exactly one live region, and it is the identity cluster) and as exactly two with
> distinct jobs for the no-document bar: the explanation is static and so never speaks after
> mount, the identity is the one that changes on a tool switch. The pre-existing
> `screen.getByRole('status')` at ToolOptionsBar.test.tsx:365 had to be re-spelled, because
> `role="status"` takes its name from the author and never from content, so it cannot be
> disambiguated by name.

> **DEVIATION (implementation, 2026-09-13): aria-atomic alone does not make the announcement the
> reviewed sentence.** Item 5 states that "aria-atomic plus a stable string is the guard". Under
> ARIA/MDN, `aria-atomic="true"` presents the entire changed region *including the author-
> defined label*, i.e. the label PLUS the region's exposed content. Left as briefed, a tool
> switch would have spoken "Brush tool, shortcut B" followed by "Brush Options B". I therefore
> added `aria-hidden="true"` to the decorative Options chip and the shortcut kbd in both
> identity clusters — both are already restated by the accessible name and by the section's own
> name, "<tool> tool options". The tool-name span stays exposed deliberately: if every child
> were hidden, a tool switch would produce no accessibility-tree change and the live region
> would never fire at all.

> **DEVIATION (implementation, 2026-09-13): one identity case added to item 1 beyond the two the
> brief named.** The brief requires `state.viewport` to be returned unchanged "whenever the size
> is unmeasured or the delta is zero". CanvasView.tsx:3159-3162 publishes
> `getBoundingClientRect()` floats, so the observer routinely reports boxes that differ by a
> fraction of a pixel and round to the pan the view already has. A third identity case was added
> — the rounded pan equals the current pan — so a sub-pixel resize does not mint a new viewport
> object and re-render every `viewport` subscriber for a move that does not exist. The exact
> zero-delta check is kept ahead of it, so a genuinely unchanged box never rounds an existing
> fractional pan.

### Lane I — worktree-wf_1e3cdcb8-c62-8 @ e936361b

> **DEVIATION (implementation, 2026-09-13): the 'Nudge the layer or selection' row names a
> gesture the editor does not have.** Lane I's brief specified the row `'Nudge the layer or
> selection' → 'Arrow keys'`. Arrow keys nudge four things, and a marquee selection is not one
> of them: the active layer or group with the Move tool
> (`src/ui/canvas/hooks/useCanvasInteraction.ts:5849-5864`, committing 'Nudge layer' / 'Nudge
> group'), a vector anchor under Direct Selection (`:5799-5847`, 'Nudge anchor'), the crop
> rectangle during a crop interaction (`:5741-5765`), and a selected guide (`:5626-5640`). There
> is no selection-marquee nudge anywhere in the keydown handler. Under this round's truthfulness
> rule the shipped row is `'Nudge the active layer or crop' → 'Arrow keys'`, with `'Nudge by 10
> px' → 'Shift+Arrows'` unchanged (every one of the four branches uses `event.shiftKey ? 10 :
> 1`).

> **DEVIATION (implementation, 2026-09-13): the palette live region settles on the derived
> sentence, not on the raw keystroke.** The brief specified a 350 ms settle 'keyed on
> query/groupFilter'. The shipped `useEffect` is keyed on the composed announcement text
> instead. Measured while writing the guard: 'l', 'la' and 'lay' against the same command set
> all produce the identical summary, so a query key merely postpones a sentence that is already
> true, while an `aria-live` region announces only when its content CHANGES — an unchanged
> sentence is silent either way. Keying on the sentence therefore resets the timer in exactly
> the flooding case (each keystroke lands on a different result state) and is strictly quieter
> otherwise. Pinned by `src/ui/layout/CommandPalette.announcement.test.tsx` 'announces the
> settled result state once per typing burst, never the states it passed through', which walks a
> burst through three distinct states (multi-result → no-match → single result) and asserts
> silence at each intermediate point.

> **DEVIATION (implementation, 2026-09-13): the announcement prefixes `activeGroupFilter`, not
> `groupFilter`.** The brief said to prefix the group chip's label 'when `groupFilter !==
> null`'. `groupFilter` is raw state that can hold a group the current query no longer ranks:
> `commandPaletteGroupFilterItems` (`src/lib/command/commandPalette.ts:551-553`) falls the
> active value back to `null` when the stored group is absent from the top-three breakdown, and
> `matches` (`CommandPalette.tsx:142-145`) filters on the validated `activeGroupFilter`.
> Announcing the raw value would describe a narrowing the list is not under — precisely the
> defect class this round closes — so the shipped helper reads `activeGroupFilter`
> (`CommandPalette.tsx:141`).

> **DEVIATION (implementation, 2026-09-13): adding rows does not by itself make 'escape'
> findable.** Item D9-3's title states that searching the cheat sheet for 'pan', 'space' or
> 'escape' returns nothing, but the prescribed change closes only the first two.
> `filterShortcutSections` matches plain lowercase substrings, and the sheet spells the key
> `Esc` in every section it already shipped (Project Hub, Cull Mode) as well as in the two new
> rows, so the literal query 'escape' still returned an empty sheet after the rows landed.
> Closed with a two-entry whole-query alias table in `src/lib/shell/keymap.ts` (`escape`→`esc`,
> `option`→`alt`); because the alias replaces the whole query and nothing else, every exact-set
> query pinned in `keymap.test.ts` ('duplicate', 'cmd+j', 'brush', 'pixel grid', 'guides',
> 'before and after', 'peek', 'handoff', 'Tools'/26) is byte-for-byte unaffected, and the guard
> proves 'Escape' and 'esc' now return the identical row set.

> **OBSERVATION (implementation, 2026-09-13): two spellings of the Alt gesture now coexist,
> deliberately.** The new cheat-sheet rows use `Alt+click`, as the brief specified and as the
> sheet's own chord column requires — every other chord in that column joins with `+`, including
> the existing `Shift+drag`. Product prose spells the same gesture `Alt-click`
> (`src/lib/shell/toolHints.ts:69,77,141,145`; `src/lib/shell/toolStatus.ts:103,677,1042`). The
> split is column-vs-prose, not drift, and the `option`→`alt` search alias means a reader finds
> the rows by either name. Flagged for lane C / root in case the round wants one spelling.
