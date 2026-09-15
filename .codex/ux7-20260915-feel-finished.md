# UI round 7 — feel finished: the first five minutes and the first hour

**Status:** specification. Committed before implementation, as the playbook requires.
**Date:** 2026-09-15. **Base:** `1791a235` (`main`; UI rounds 3–6 closed at `ba5e1b5d`, process docs at `1791a235`).
**Programme:** the UI programme's polish round, after four correctness rounds recorded in
`.codex/ux3-20260913-editor-chrome.md`, `.codex/ux4-20260914-name-the-thing.md`,
`.codex/ux5-20260914-finish-what-you-start.md` and `.codex/ux6-20260914-check-the-thing-itself.md`.
**Implementer:** Opus lanes, on the owner's session instruction ("use Opus as implementor"); the
orchestrator plans, judges, integrates and verifies. `CLAUDE.md` still records the Codex default;
the live instruction governs this round.

## Read first

`AGENTS.md` (§Design system, §Copy conventions, §Verification, §Session hygiene, §Guardrails),
`PLAN.md` §Working agreement, `docs/agents/spec-authoring.md` §2, then this spec's lane section
and the lane brief at `/private/tmp/photo-ux7-evidence-20260915/lanes/lane-<ID>.md`.

## How this round was found

The orchestrator toured the product headlessly in Chromium at five viewports (1440×900, 1280×720,
1024×768 touch, 375×812 phone, 1280×560) on a fresh profile, opening the layered sample, every
panel, every menu, nine dialogs, the command palette, Ask, and the Pro workspace: 210 screenshots
and a JSON report with target-size, truncation, clipping, tight-input, contrast, live-region and
accessibility-tree censuses per surface. Twelve read-only Opus reviewers then surveyed one dimension
each against that ground truth, forced to cite file:line, an absence check, tests and bytes. A
designer-judge screened, deduped, verified anchors in source, ranked and bucketed the survivors into
lanes with strict file ownership; one writer per lane expanded its brief.

## Baseline and request

Owner's instruction this session: "improve UI UX; use Opus as implementor". Baseline gate at
`1791a235` on Node 24.20.0: `Bundle-size budget OK: entry 209.09 kB, boot 539.58 kB,
install-precached 1107.41 kB, on-demand Agent Run 629.03 kB, non-Agent on-demand 346.14 kB gzip`
(budgets 340 / 700 / 1126 / 642 / 351); shape guard clean. Headroom: 18.6 kB install-precached,
4.9 kB non-Agent on-demand.

## Ground truth


Measured with Playwright against the dev server at five viewports: `desk1440` (1440×900),
`desk1280` (1280×720), `tablet1024touch` (1024×768, `hasTouch`, coarse pointer), `phone375`
(375×812, mobile + touch), `short1280x560` (1280×560). Fresh profile (localStorage cleared),
the layered sample document (7 layers, 1 group, 1 mask) opened from Start, Essentials then Pro.
Raw numbers: `/private/tmp/photo-ux7-evidence-20260915/before-report.json`. Screenshots:
`/private/tmp/photo-ux7-evidence-20260915/shots/<context>-<surface>.png` (210 files).
Cite by number. NEGATIVE results are settled — do not re-propose them.

### Fields that cannot show their value

**G1 — The Move tool's Position X and Y fields render blank at every viewport.** They are
`<input type="number">` 32 px wide with `padding: 0 8px`, so the value has 0 px of inner width
(`editor.positionFields`: `value:"0"`, `w:32`, `padding:"0px 8px"`; `tightInputs` innerW 0 vs text
8). The Free Transform bar's rotation field has 6 px for an 8 px "0". Screenshot
`desk1440-editor-essentials.png` (two empty boxes after "Position X … Y"). The same fields are
legible in the Inspector ("X 226 / Y 220").

**G2 — The Color panel's R, G, B, H and V fields truncate three-digit values at the 288 px dock.**
Inner width 10 px against 22–23 px of text: "242" renders as "2·" (`panel.color.tightInputs`, five
fields; `desk1440-panel-color.png`). Only S ("1") fits.

### Truncation and clipping (the censuses)

**G3 — Layers panel at 288 px** (`editor.essentials.truncated`, `desk1440-panel-layers.png`):
"Group · 4 children · Isolated · 1 fx · Purple" (208 px in 165), "Editable headline text"
(133 in 129), "Screen light blooms" (123 in 97, beside the mask thumbnail), "72% · Screen · Mask ·
1 fx · Orange" (176 in 121). The meta line is `text-[10px] text-secondary`. The footer's ninth icon
button, "Move layer … to top", is clipped by the dock edge at every desktop viewport
(`clipped`: rect right edge 6 px past the viewport at 1440). In the Pro accordion the Inspector's
"Fit text to canvas" is clipped by its group's bottom (`editor.pro.clipped`).

**G4 — The Layer menu scrolls at every viewport tested**: 33 items, 13 submenus, scrollHeight
950 against 853 (900 tall), 673 (720), 513 (560). Seven leaf texts truncate inside it: the
disabled-reason chips are capped at 198 px and cut mid-word ("Select multiple layers before
duplicating the selection" needs 271; "Select 2 to 8 visible raster layers to merge (1 selected)"
276) and the label "Merge Selected as HDR (Exposure Fusion)" itself (240 in 178). View (1 chip) and
Window (2 chips: "Essentials keeps one focused panel open") truncate the same way. File in
Essentials carries four sample rows at top level ("Try Sample", "Try Sample: Editable Type", "…
Live Stack", "… Handoff"). Menus are byte-identical between Essentials and Pro except Window.
`desk1440-ess-menu-layer.png`, `desk1440-ess-menu-file.png`.

**G5 — The Keyboard Shortcuts dialog cannot show its own sentences.** 420 px wide, two columns;
"Hold to pan…", "Nudge the …", "Constrain m…", "Set the clone…", "Open or cl…", "Jump to firs…",
"Ju… Cmd+Home / Cmd+End" (`desk1440-dialog-keyboardshortcutssho.png`). Its search field is 24 px
tall. It opens on its close button.

**G6 — Text that truncates in the status bar and the options bar with Ask open:** the Pro status
bar's layer segment "Editable headline text · Text layer · 100% · Normal · 2 styles · GrayA" (346 in
184) and the options chip "Transform raster · Editable headline text · x 0, y 0 · 1600 x 1000 px"
(436 in 358). `desk1440-editor-pro.png`, `desk1440-editor-ask.png`.

**G7 — The contextual action bar's secondary line is 9 px and truncates**: "Open text properties
to edit content, type, and color." at `text-[9px] leading-3 text-muted`, 232 px in 196. This and
four History-dock numerics are the only 9 px text in the editor.

### Floating chrome

**G8 — Bottom-right stack.** Rects at 1440×900: Jobs launcher 1058–1136 × 726–770, contextual bar's
disclosure 915–973 × 775–818, zoom HUD 842–900 × 828–856, canvas 52–1148 × 113–873. No rect overlap
on desktop; at **375×812 the Jobs launcher overlaps the contextual bar** (`overlap:true`, Jobs
285–363 × 638–682 vs bar 298–356 × 640–683). At 1024×768 the bar's "Hide" disclosure and the
notification bell visibly collide (`tablet1024touch-editor-essentials.png`: "H" under the bell).
In `desk1440-editor-ask.png` (Free Transform active) a readout pill is hidden behind the Jobs
launcher at ≈880×757 — verify which readout.

**G9 — The success toast sits on the picture.** "Opened layered sample project" renders at
322–878 × 210–255 over the top of the image at 1440 (`desk1440-editor-essentials.png`), and the
workspace-switch toast "Pro workspace enabled. Full tools, precision panels, and automation." covers
the Start heading on the hub (`desk1440-editor-pro.png` was captured on the hub after the switch).

**G10 — Three zoom readouts and two title readouts.** Menu bar right end "Layered sample project @
62%"; status bar "62% | Layered sample project" (plus a hidden "Viewport zoom 62%, 100% visible"
label); zoom HUD field "62%". Pro status bar text: "62% | RGB/Linear F16 | Layered sample project |
State: No unsaved changes | Layer: … | Target: Pixels | Tool: Move (V) | HINT …".

### Rail, options bar, dock

**G11 — The Pro tool rail folds at every viewport** (30 buttons: 7 below the fold at 900, 12 at
720, 11 at 768, 16 at 560) with "Show previous tools" / "Show more tools" paging buttons of 36×20.
Essentials (15 buttons) fits at 900/768/720 but at 720 the Hand tool and at 560 Gradient, Text and
Zoom are clipped (`clipped`). The swap and reset colour buttons are 20×20 (spaced at 1440, unspaced
at 560).

**G12 — Essentials Move options bar does not overflow** (915 px content at 1440/1280/1024). The
Brush bar at 1440 shows a paging arrow after "Flow" (`desk1440-pro-tool-brush.png`); the per-tool
probe did not resolve the bar element, so measure before claiming a number.

**G13 — Type scale in the Essentials editor**: 9 px ×2, **10 px ×31**, 11 px ×16, 12 px ×23, 13 px
×1. Ten-pixel text is the most common size in the editor chrome (Layers meta lines, dock badges,
the NEXT eyebrow, options-bar chips, section eyebrows). Hub: 18 ×1, 13 ×8, 12 ×8, 11 ×13, 10 ×4, 9 ×1.

**G14 — Small targets that fail the spacing exception on a fine pointer at 1440** (`small` with
`spaced:false`): the dock resize handle 4×792; the Layers opacity slider thumb 14×14; "Search
layers" 195×20; the stack-status group 118×15; "Show layer label filters" 102×15; every layer NAME
button 129–141×16 (the row is 48 px tall, the button is not); "Collapse group" 20×20. On the
1024 touch tablet the same set plus seven "Rename <layer>" buttons at 20×20 (22 small, 20 unspaced).
Dialog actions are 44 on coarse and 32 on fine (round 5's rule holds); dialog INPUTS stay 28/32/24
on coarse; Preferences' theme toggles 28 and accent swatches 24, Canvas Size anchors 24, Export scope
/ format 28 and size chips 24 on coarse (the round-6 carry-forward, confirmed).

**G15 — Contrast**: the options bar's "X" and "Y" labels are `text-muted` on `bg-panel-raised`
(4.27) — single glyphs, outside rule 13's prose scope; the History index "1" is 3.09 on `bg-active`.
No other leaf text fails AA in the hub or the Essentials editor.

### Dialogs

**G16 — Initial focus**: Preferences, Open Recent and Keyboard Shortcuts open on their close
button; Canvas Size, Image Size, New Document, New Layer, Save Project As and Export for Web open on
an input (Export selects the Scale field's "100"). Focus after Escape: Image/Canvas Size, New
Layer, New Document and Save As return to the menu trigger (`after: BUTTON Image` etc.); Export for
Web lands on the canvas workspace (carry-forward); Preferences, Open Recent and Shortcuts still
report the close button 400 ms after Escape — re-measure with a longer settle before claiming.

**G17 — Preferences**: 420×864 at 1440, a "Current preferences" summary card restating the
dialog, section eyebrows with right-aligned truncated summaries, 17 actions (8 accent swatches at
24 px, theme toggles 28), "Reset Workspace" disabled (`desk1440-dialog-preferences.png`).
**Export for Web**: 860×876, scrolls at 720, 21 actions, opens on Scale (`…-exportforweb.png`).
**New Document** 420×406 opens on W with the value selected; **Image Size** and **Canvas Size**
share the layout (`…-newnewdocument.png`, `…-imagesize.png`, `…-canvassize.png`).

### Ask, Jobs, Review

**G18 — Clicking "Ask" on the hub leaves the hub** (`hub.askLeftHub: true` at every viewport) for
an editor with "No document" and the Ask column (`desk1440-hub-ask.png`); "Open or create a
document to preview an edit" renders twice. With a document (`desk1440-editor-ask.png`) the column
stacks 64 focusables; **"Stop" is enabled with nothing running** (it is absent from the `disabled`
list while "Compare Two Treatments", "Use a Model" and "Show Me" are disabled without a reason). The
composer `<textarea>` has **no accessible name** (`unnamed`: `data-ask-composer`) and one button is
explained by `title` only ("Check this photo locally for clipping, color cast, and low contrast").
Sixteen live regions are mounted in the Ask editor; several carry ambient sentences at rest ("Paste
a reviewed procedure JSON. No data is sent to Gemini or saved to Jobs.", "Local only. Saved skills
never retain review or execution authority.", "Add this document to a Library project to use
Instant — a restore point needs somewhere to be saved.", "Agent Run is idle."). At 1024×768 the
page scrolls horizontally with Ask open (`hOverflow: true`), the only horizontal overflow found.

**G19 — Hub**: a fresh profile lands on Start; `hubMs` 206–266 ms, `openSampleMs` 179–204 ms.
Projects and Recents empty states are centred cards with an icon and a primary action; Review's is a
top-aligned sentence pair with no icon or action ("No waiting items are currently available here /
Deferred Agent Run decisions and repair offers are not included yet."). The Jobs launcher floats on
every hub section with zero jobs. `desk1440-hub-{projects,recents,review,start}.png`.

### Phone and tablet

**G20 — 375×812**: no dock tabs (panel tab clicks fail; a floating "Inspector" chip appears at the
top right), the menubar scrolls horizontally with "Image" clipped, the Position X field clipped, the
zoom HUD wraps to two rows, Jobs overlaps the contextual bar, the picture fits at 13 %
(`phone375-editor-essentials.png`). The hub becomes a single column with a segmented section strip
(`phone375-hub-landing.png`). No page-level horizontal overflow.

### Negative results (settled)

- **G21 — Zero page errors** in every context and every surface, including Ask and Pro.
- **G22 — Zero duplicate accessible names** among focusables (Chromium AX tree) in the hub and the
  Essentials editor; zero unnamed focusables there (the one unnamed control is the Ask composer,
  G18).
- **G23 — Zero `title`-only explanations** in the hub and the editor (one in Ask, G18).
- **G24 — CORRECTED.** As first written: no leaf text fails AA in the hub or the Essentials editor
  beyond the three glyphs in G15. The judge caught the error against the report itself: the hub's
  Start and landing captures have zero failures, but the Projects and Recents empty-state bodies
  measure `--text-muted` on `--bg-panel-raised` at 4.27 (12 px) in all five contexts
  (`hub.Projects.lowContrast`, `hub.Recents.lowContrast`). Two hub sentences fail AA; the editor
  claim stands (the round-6 sweep held there).
- **G25 — The Essentials tool rail is not clipped at 900 or 768** and the Move options bar does
  not overflow at any desktop width.
- **G26 — Dialog action buttons meet the 44 px coarse-pointer floor** in every dialog measured on
  the touch tablet, and 32 px on a fine pointer.
- **G27 — No dialog overflows the viewport** at any tested size; Preferences and Export scroll
  internally at 720 and 560.
- **G28 — The hub and the editor have no horizontal page overflow** at 375, 1024, 1280 or 1440.

## The round's rule

Round 7 — "A control must be able to show the thing it exists to show - its own value, its own sentence, its own reason - once, whole, and clear of whatever floats over it."

Three defect classes run through all twelve surveys. First, the value is squeezed out of the control that exists to state it: a native spin button and a fixed 32px label column take 46 of an 82px cell before a digit is drawn, so Position X and Y render as empty boxes and the Color panel prints "242" as "2." (precision-panels-1, precision-panels-8; G1, G2), and the same arithmetic truncates the Keyboard Shortcuts sheet's own sentences, the menu's 200px reason chip and every Layers row's meta line (dialogs-and-forms-2, menus-and-palette-1, layers-panel-2; G3-G5). Second, the chrome says one thing twice in two vocabularies and says nothing where it matters: a text layer is "Text layer" in the status bar and "raster" in the options bar, the Inspector is "Properties" in three sentences, four adjacent Layer commands refuse in four wordings, and the Layers row prints "Orange", "Mask" and "Clipped" beside the stripe, thumbnail and glyph that already say them - while Ask offers a live "Stop" with nothing running and greys "Compare Two Treatments" with no reason (copy-and-jargon-2, copy-and-jargon-1, copy-and-jargon-5, layers-panel-3, ask-and-agent-1, ask-and-agent-6). Third, four widgets float over one corner from four private constants with no shared reserve, so a narrowed viewport lands them on each other and a 556px toast slab sits across the centre of the first image a user opens (floating-chrome-1, motion-feedback-loading-2; G8, G9, G20). A fourth class cuts across all three: prose in text-muted on bg-panel-raised measures 4.27 and sub-10px text survives in five places, including the two hub sentences a new user reads first (first-run-1, dialogs-and-forms-3, motion-feedback-loading-6, precision-panels-9). Eighty-five cited anchors were opened at HEAD 1791a235 and all matched, so nothing is demoted for a wrong citation; the one ground-truth contradiction carrying file:line evidence (first-run-1 vs G24) is confirmed by before-report.json and kept.

### The anchors

Re-verified by the orchestrator in source at `1791a235` after the judge: sixteen of seventeen
matched line for line; the seventeenth (precision-panels-9) cites the History row index as 9 px
where `HistoryPanel.tsx:1232` reads `text-[10px]` — the measured 3.09 contrast on `bg-active`
stands, the size does not, and the four 9 px nodes the tour counted in the History dock are its
neighbours. A lane may cite these without re-proving them; a lane that contradicts one must say
so with evidence.

1. **precision-panels-1** — Every numeric field is <input type="number">, so Chromium's spin button takes ~14px of a (`src/ui/primitives/NumberInput.tsx:78`).
2. **precision-panels-8** — The label is a hard `w-8 shrink-0` span: 32px of an 82px Color cell spent on the character (`src/ui/primitives/NumberInput.tsx:49`).
3. **menus-and-palette-1** — The reason chip is `max-w-[200px] truncate` (~38 chars) against reasons running to 75 (G4) (`src/ui/primitives/Dropdown.tsx:111`).
4. **dialogs-and-forms-2** — 59 rows render as `sm:grid-cols-2` in the shared 420px surface, each label `truncate` at (`src/ui/dialogs/ShortcutsDialog.tsx:72`).
5. **dialogs-and-forms-1** — `autoFocus` is declared on the search input and Radix overrides it, so the dialog opens on (`src/ui/dialogs/ShortcutsDialog.tsx:37`).
6. **layers-panel-1** — Nine footer PanelButtons; the ninth is sliced by the dock edge at every desktop viewport (`src/ui/panels/LayersPanel.tsx:2148`).
7. **layers-panel-2** — The rename pencil is `grid h-5 w-5 shrink-0` with `opacity-0` - invisible but still (`src/ui/panels/LayersPanel.tsx:2606`).
8. **layers-panel-3** — layerRowMetaText pushes the colour word onto the row's one 10px line while the stripe at (`src/lib/layer/layerMeta.ts:506`).
9. **first-run-1** — Both hub empty-state bodies are 12px text-muted on bg-panel-raised; before-report.json (`src/ui/hub/RecentsSection.tsx:59`).
10. **ask-and-agent-1** — The column gates Stop on `view.actions.stop.enabled` alone; the canvas strip's (`src/ui/automation/agentRun/creative/partner/AskExperience.tsx:120`).
11. **floating-chrome-1** — The view bar is flex-wrap and grows upward while the bell and the Jobs launcher are pinned (`src/ui/canvas/CanvasView.tsx:10656`).
12. **motion-feedback-loading-2** — A fixed w-[min(560px,...)] column 96px below the canvas top, so a 29-character toast (`src/ui/canvas/overlay/NotificationCenter.tsx:126`).
13. **copy-and-jargon-2** — `isSmartObjectLayer(layer) ? 'Smart Object' : 'raster'` - a second type ladder beside (`src/lib/shell/toolStatus.ts:1411`).
14. **tool-options-and-status-2** — The More-tools Dropdown is the last child of the scrolling rail, so at 1280x720 the route (`src/ui/layout/Toolbar.tsx:343`).
15. **first-run-4** — The wordmark is aria-disabled={hubOpen} yet still named 'GIMPshop Web, open the Project (`src/ui/layout/MenuBar.tsx:3838`).
16. **precision-panels-9** — Each history row's index is a hardcoded 9px text-muted span; on bg-active it measures (`src/ui/panels/HistoryPanel.tsx:1232`).

## Coordination and constraints

Each lane runs in its own isolated worktree with cloned dependencies and the file ownership in
its brief. Root owns this spec, its index, `CHANGELOG.md`, `docs/manual/*`, `PLAN.md`,
`tests/e2e/**`, serial integration, the landing gate and browser verification.

1. Preserve what rounds 3–6 shipped unless a verified problem requires a bounded correction; the
   receipts listed under "Integration order" stay byte-unchanged.
2. Retain theme tokens, the Essentials/Pro distinction, and every copy convention in
   `AGENTS.md`. No lane needs a token this round; a lane that thinks it does has a defect in its
   plan and must stop and report.
3. Keep document, history and resource semantics, command ids, consent and execution gates
   unchanged. Presentation grants no file, provider or agent authority.
4. Do not alter image algorithms, dependency versions, npm scripts, lazy routing or bundle
   limits.
5. One writer per checkout; hot single-writer files have exactly one lane each (listed per
   lane); every other lane carries them in its forbidden list.
6. Lanes run `npm run verify:quick` per commit, scoped Vitest, scoped ESLint, `ui:contract:check`
   and `docs:check` where their brief says, and one `npm run build`; they do not run Playwright.
   New or changed browser specs are root's, driven by the e2e names the lanes report.
7. Root integrates serially in the merge order below, hunts cross-lane contradictions in the
   browser, then freezes executable source for the shared final checks.
8. The lane preamble at `/private/tmp/photo-ux7-evidence-20260915/lane-preamble.md` is binding
   (git via the Command Line Tools binary, `cp -Rc node_modules`, commit per item, dated DEVIATION
   records, mutation receipts for new guards only).

## Selected implementation

Sixty-nine items across ten lanes, from 188 proposals: 34 merged into siblings, 85 dropped with
the judge's reason recorded in `slate.json`. Each lane's implementer brief, with the exact edit
per item, the pinning tests, the regression test to add and the mutation that turns it red, is at
`/private/tmp/photo-ux7-evidence-20260915/lanes/lane-<ID>.md`; the lane's section here is the
contract of record.

| Lane | Size | Items | e2e | Merge | Scope |
| --- | --- | --- | --- | --- | --- |
| **R7-A** | M | 6 | no | 1 | Primitives: a field can show its own value |
| **R7-B** | L | 8 | no | 4 | The Layers row, its footer, and the words the row already draws |
| **R7-C** | L | 7 | yes | 2 | The dialogs that teach the app |
| **R7-D** | S | 4 | no | 5 | Export for Web: the longest wait in the first hour |
| **R7-E** | L | 7 | yes | 8 | The canvas's floating chrome: one measured corner |
| **R7-F** | L | 7 | yes | 6 | MenuBar, the nine menus and the command palette |
| **R7-G** | L | 7 | no | 4 | Precision panels: Color, History, Navigator |
| **R7-H** | L | 8 | yes | 7 | The tool rail, the options bar and the tool status line |
| **R7-I** | L | 8 | no | 10 | The hub: the first five minutes |
| **R7-J** | L | 7 | no | 9 | Ask and Autopilot: the first-hour column |

### Lane R7-A — Primitives: a field can show its own value (M)

Merges FIRST: four lanes consume these primitives. precision-panels-1 is one CSS rule suppressing the webkit inner spin button (~0.15 kB entry) and is the single root cause behind G1 and G2. menus-and-palette-1 makes disabled menu rows two lines tall - see crossLaneHunt 1. No root-owned edits owed.

- **precision-panels-1** — Hide the native number spinner so every numeric field gets back the 14 px it silently reserves
- **menus-and-palette-1** — Render a menu item's unavailable reason on its own line instead of a 200 px right-hand chip
- **precision-panels-3** — Give the disabled stand-in spans a display utility so they stop collapsing to bare inline text
- **precision-panels-8** — Let NumberInput's label column size to its text instead of a hard 32 px
- **mobile-and-touch-2** — Raise the Slider primitive's hit band and thumb on a coarse pointer
- **layers-panel-9** — Let the "Search layers" field fill its own 28 px frame instead of being a 20 px strip inside it

Owns: `src/index.css`, `src/ui/primitives/NumberInput.tsx`, `src/ui/primitives/SearchInput.tsx`, `src/ui/primitives/Slider.tsx`, `src/ui/primitives/Dropdown.tsx`.

Cross-lane:
- R7-G owns HistoryPanel.tsx. precision-panels-3's body is the primitive stand-in at NumberInput.tsx:66; if a second collapsing stand-in is found at HistoryPanel.tsx:553 or :1053, R7-G writes that one line and R7-A writes none of it.
- R7-C adopts SearchInput in two dialogs (dialogs-and-forms-6). R7-A must land layers-panel-9's full-height input first, or those dialogs adopt the 20px-in-28px defect they were adopting the primitive to escape.

### Lane R7-B — The Layers row, its footer, and the words the row already draws (L)

layers-panel-5 must take the sticky route; PanelDock.tsx:145 is out of bounds. layers-panel-7 rewrites LayersPanel.rowWidth.test.ts on purpose - the receipt starts from 288px instead of the rendered 270px, so items 1/2/3 cannot be proved against it unchanged. Root-owned edit owed: docs/manual/layers.md:146 and :648.

- **layers-panel-1** — Cut the Layers footer from nine icon buttons to seven so the row stops running off the dock edge
- **layers-panel-2** — Take the rename pencil out of flow — it holds 24 px of every layer name open while invisible
- **layers-panel-3** — Stop printing the colour-label word in the row meta line — the 4 px stripe beside it already says it
- **layers-panel-4** — Give the Filters disclosure and the stack-status chips a 24 px height inside the 28 px glyph row
- **layers-panel-5** — Pin the Layers footer to the bottom of the Pro stack group — today it is entirely below the fold
- **layers-panel-6** — Stop the colour-label stripe from painting over the active row's accent marker
- **layers-panel-7** — Extend the row-width receipt to the dock's real 270 px, not the 288 px it assumes
- **copy-and-jargon-4** — Stop the status bar spending its truncating segment on default opacity and blend

Owns: `src/ui/panels/LayersPanel.tsx`, `src/ui/panels/LayersPanel.rowWidth.test.ts`, `src/lib/layer/layerMeta.ts`, `src/lib/shell/statusBar.ts`.

Cross-lane:
- R7-B owns src/lib/layer/layerMeta.ts outright. R7-D's dialogs-and-forms-8 must NOT touch layerMeta.ts:279 - the layer meta's dimension punctuation stays as it ships.
- layers-panel-3 prunes tokens from layerRowMetaText, which statusBar.ts:168 renders into the Pro status bar, and copy-and-jargon-4 re-spends the freed width. Both files are this lane's; land the two items in one commit or the status.

### Lane R7-C — The dialogs that teach the app (L)

e2e true: initial focus into a lazily mounted dialog and focus restore after Escape (G16) are what jsdom cannot see. carry-forward-rescreen-3 must leave useDialogFocusRestore.ts:62-68 byte-identical. dialogs-and-forms-2 is one decision by one owner: widen, unclamp, then shorten only what still does not fit.. **Correction (2026-09-15):** this section and the lane brief asked for a literal `grid-cols-1` on the Shortcuts grid, which would have reverted the item — `.cq-grid-pair` is declared in `@layer components`, Tailwind emits that layer before `@layer utilities`, and both selectors are one class deep, so `grid-cols-1` wins the cascade and pins the sheet to a single column at every width. The shipped grid carries no `grid-cols-*` at all, with an assertion and a mutation receipt against re-adding one; see the lane's deviation record below.

- **dialogs-and-forms-1** — Open Preferences, Open Recent and Keyboard Shortcuts on their first useful control instead of their close button
- **dialogs-and-forms-2** — Let the Keyboard Shortcuts sheet show its own sentences: widen the surface and stop truncating the action label
- **dialogs-and-forms-4** — Raise the sub-32 px dialog controls to the coarse-pointer floor the action buttons already meet
- **carry-forward-rescreen-3** — Resolve a menu-opened dialog's opener from the menu's own aria-labelledby, so a lazily mounted dialog stops landing on the canvas
- **mobile-and-touch-5** — Publish the canvas's two-finger gesture in the shortcut sheet's Canvas and Pointer section
- **dialogs-and-forms-6** — Replace the two hand-rolled dialog search rows with the SearchInput primitive
- **copy-and-jargon-10** — Delete the Preferences dialog's summary of the Preferences dialog

Owns: `src/ui/dialogs/ShortcutsDialog.tsx`, `src/ui/dialogs/RecentFilesDialog.tsx`, `src/ui/dialogs/PreferencesDialog.tsx`, `src/ui/dialogs/SizeOnlyDialog.tsx`, `src/lib/shell/keymap.ts`, `src/ui/primitives/useDialogFocusRestore.ts`, `src/lib/platform/preferences.ts`.

Cross-lane:
- dialogs-and-forms-4: Export's own scope/format chips (ExportDialog.tsx:1042) and size chips (:1105) are written by R7-D, not here. Neither half ships alone or the tablet gets a 44px Preferences beside a 24px Export.
- R7-F's first-run-6 adds the 'switching loses nothing' constant in experienceMode.ts and its MenuBar.tsx:3918 call site. THIS lane writes the consuming swap at PreferencesDialog.tsx:113-114.
- R7-A lands SearchInput's frame/input fix first (mergeOrder 1); dialogs-and-forms-6 imports the primitive afterwards.

### Lane R7-D — Export for Web: the longest wait in the first hour (S)

Must not re-order Export's right column (ExportDialog.test.tsx:844); dialogs-and-forms-5 makes the preview sticky, it moves no section. motion-feedback-loading-3's live region is sr-only (~0); the optional progressbar is the +0.2 kB and lands on the non-Agent on-demand fence (~4.9 kB free) - re-run the bundle gate.

- **dialogs-and-forms-3** — Fix the Export for Web header sentence, which is 10 px muted prose on the one surface the contrast table forbids it on
- **motion-feedback-loading-3** — Give Export for Web's file counter a live region instead of riding the button it just disabled
- **dialogs-and-forms-5** — Keep the export preview in view while the settings column scrolls
- **dialogs-and-forms-8** — Make the size-summary cards speak the product's own punctuation, and stop saying "0 W, 0 H" when nothing changed

Owns: `src/ui/dialogs/ExportDialog.tsx`, `src/lib/dimensions.ts`, `src/lib/document/documentPresets.ts`.

Cross-lane:
- This lane writes ExportDialog.tsx:1042 and :1105 for R7-C's dialogs-and-forms-4; R7-C writes the Preferences and size-dialog halves.
- dialogs-and-forms-8 is scoped to dimensions.ts, documentPresets.ts and ExportDialog.tsx: EXPORT adopts the house ' x '. Do not change layerMeta.ts, toolStatus.ts or statusBar.ts, which other lanes own.

### Lane R7-E — The canvas's floating chrome: one measured corner (L)

e2e true: the corner stack is pure geometry (G8, G20). mobile-and-touch-1 is whole inside CanvasView - a touch Apply/Cancel strip beside the crop strip at ~:10258, copying the pattern CanvasView.viewChrome.contract.test.ts:63-98 pins. floating-chrome-4 depends on floating-chrome-1's band constant; that order. Bytes:.

- **mobile-and-touch-1** — Give Free Transform the same touch-reachable Apply and Cancel the crop already has
- **floating-chrome-1** — Stack the notification bell and the Jobs launcher on the measured height of the canvas view bar, not on 3.5rem and 6.5rem
- **floating-chrome-3** — Name the 100% button with the text it prints
- **motion-feedback-loading-2** — Stop the canvas toast stack rendering a 556 px slab across the optical centre of the picture
- **floating-chrome-4** — Keep the canvas-painted size chip out of the floating-chrome corner
- **floating-chrome-7** — Give the canvas view bar and the notification bell the product's 44 px coarse-pointer floor
- **motion-feedback-loading-6** — Raise the notification history timestamps off 9 px text-muted, which fails AA on the panel they render on

Owns: `src/ui/canvas/CanvasView.tsx`, `src/ui/canvas/overlay/NotificationCenter.tsx`, `src/ui/canvas/overlay/ContextualActionBar.tsx`, `src/automationRuntime/AutomationWorkspaceHost.tsx`, `src/lib/shell/contextualActionBar.ts`, `src/lib/shell/viewportZoom.ts`, `src/lib/shell/canvasHud.ts`.

Cross-lane:
- floating-chrome-1 (which absorbed floating-chrome-6) replaces MenuBar's private inset with AppShell's --editor-right-gutter. R7-F deletes `const contextualActionBarPanelOffset` at MenuBar.tsx:3657 with its :3654-3656 comment, and the.
- floating-chrome-3 puts '100%' into the accessible name via a new viewportZoom helper. R7-G writes NavigatorPanel.tsx:426 and R7-H writes ToolOptionsBar.tsx:1608, both aria-label={actualSizeMeta.label} -> the helper. Three sites or none.
- AppShell.tsx is owned by NO lane. floating-chrome-1 may READ --editor-right-gutter / --editor-bottom-gutter but must not edit AppShell.tsx:532-548.

### Lane R7-F — MenuBar, the nine menus and the command palette (L)

menus-and-palette-8 re-brackets the Layer items array (MenuBar.tsx:2643-2732). MenuBar.menuTreePin.json and editorCommandCatalogPin.ts must be REGENERATED by the project's generator and the diff read line by line - never hand-edited, never both regenerated to make a change pass. Explicit commandId/sideEffect at each.

- **menus-and-palette-2** — Show the palette's Favorites and Recent strips under the Essentials contextual home
- **first-run-4** — Stop the wordmark button promising to open the Project Hub while the user is standing in it
- **menus-and-palette-3** — Stop the palette's row-level opacity from dimming the reason a command is unavailable
- **copy-and-jargon-5** — Collapse the Layer menu's four "Select multiple layers before …" chips into one sentence that fits
- **first-run-6** — Put the "switching loses nothing" sentence where the workspace switch actually is
- **copy-and-jargon-7** — Give the Window menu's two disabled panel commands one reason instead of two
- **menus-and-palette-8** — Nest the Layer menu's six multi-selection commands under one Selected Layers submenu

Owns: `src/ui/layout/MenuBar.tsx`, `src/lib/shell/menuCommandsCopy.ts`, `src/ui/layout/CommandPalette.tsx`, `src/lib/shell/experienceMode.ts`, `src/ui/layout/MenuBar.menuTreePin.json`, `src/lib/automation/recipe/editorCommandCatalogPin.ts`.

Cross-lane:
- This lane deletes MenuBar.tsx:3657 (with its :3654-3656 comment) and the panelOffset prop at :3829 for R7-E's floating-chrome-1. Grep confirms those are the only two readers.
- first-run-6's constant lives in experienceMode.ts and its call site is one added <span> in the Tooltip content at MenuBar.tsx:3918 - both this lane's, and they must land together or the build breaks. R7-C writes.

### Lane R7-G — Precision panels: Color, History, Navigator (L)

precision-panels-6 moves three renamed sentences into historyPanelCopy.ts - they move, they do not duplicate. Root-owned edit owed: docs/manual/history-and-undo.md still says 'bookmark'. ColorPanel.test.tsx:595-636 pins the fine-pointer swatch path byte-for-byte, so precision-panels-10 adds only coarse clauses.

- **precision-panels-2** — Stop the Color panel's HEX row overflowing the dock — Copy hex and Copy CSS token render off-screen
- **precision-panels-4** — Unpack the Saved palette header — seven icon buttons, an eyebrow and a badge do not fit 246 px
- **precision-panels-5** — Let the History memory stat have its own row so it stops rendering "43 KB" as "4…"
- **precision-panels-6** — Call them Snapshots everywhere — three History sentences still say "bookmark"
- **precision-panels-7** — Stop the Contrast readout drawing its action buttons over its own foreground/background swatches
- **precision-panels-9** — Let the History row index inherit its row's colour so the current step's number clears AA
- **precision-panels-10** — Give the Color panel's hue rail a coarse-pointer height — 12 px is not a touch target

Owns: `src/ui/panels/ColorPanel.tsx`, `src/ui/panels/HistoryPanel.tsx`, `src/ui/panels/historyPanelCopy.ts`, `src/ui/panels/NavigatorPanel.tsx`, `src/lib/shell/savedColors.ts`.

Cross-lane:
- This lane writes NavigatorPanel.tsx:426 for R7-E's floating-chrome-3; R7-E owns the viewportZoom helper.
- R7-A's precision-panels-1 returns ~14px to every numeric field. precision-panels-2 and -4 must be re-measured at the 288px dock AFTER R7-A merges - the HEX row and the Saved palette header may need less surgery than costed.

### Lane R7-H — The tool rail, the options bar and the tool status line (L)

e2e true: tool-options-and-status-2's defect is the More-tools trigger below the fold at 1280x720 (G11); responsive-canary.spec.ts:682 reasons about that exact box and its comment must be updated, not deleted. Do NOT re-open the demotion ladder (toolStatus.ts:1088-1103) or demote the identity block's role="status".

- **tool-options-and-status-2** — Pin the Essentials rail's More tools trigger to the bottom of its scroller so it stops falling below the fold at 1280x720
- **motion-feedback-loading-1** — Give the foreground/background colour swatches a focus ring that can actually render, and a hover state
- **copy-and-jargon-1** — Name the Inspector "Inspector" in the three strings that still call it Properties
- **tool-options-and-status-3** — Give the Move tool's Off / Layer / Group toggle a visible "Auto-select" label
- **copy-and-jargon-2** — Stop the options bar calling a text layer "raster" — reuse layerTypeLabel in the geometry pill
- **tool-options-and-status-4** — Delete the Crop bar's guide chip: it telegraphs, and truncates, the sentence the status bar's Hint already says whole
- **tool-options-and-status-7** — Raise the tool rail's swap and reset colour buttons to the product's coarse-pointer floor
- **tool-options-and-status-5** — Label the Gradient bar's controls and drop its echo chip - the word "Linear" appears twice in one bar with two different meanings and neither instance is labelled

Owns: `src/ui/layout/Toolbar.tsx`, `src/ui/layout/toolbarCopy.ts`, `src/ui/layout/ToolOptionsBar.tsx`, `src/ui/layout/toolOptionsBarCopy.ts`, `src/lib/shell/toolStatus.ts`, `src/lib/shell/toolHints.ts`, `src/lib/shell/contextualCommands.ts`.

Cross-lane:
- This lane writes ToolOptionsBar.tsx:1608 for R7-E's floating-chrome-3; R7-E owns the helper.
- copy-and-jargon-1 renames Properties -> Inspector at contextualCommands.ts:138 and ToolOptionsBar.tsx:1167 and :2165 - all three this lane's files. R7-E owns the component that renders that rationale; this lane changes only the string.

### Lane R7-I — The hub: the first five minutes (L)

MERGES LAST: the only lane writing scripts/check-ui-contract.ts. It carries the round's one evidence-backed ground-truth correction - G24 says no hub leaf text fails AA, but before-report.json records both hub empty-state bodies at 12px / 4.27 on bg-panel-raised at all five viewports (first-run-1); the tour sampled.

- **first-run-1** — Lift the Projects and Recents empty-state bodies off `text-muted`; they measure 4.27 on `bg-panel-raised` at every viewport
- **first-run-2** — Give Review the empty-state card its two siblings already use, and say what will appear there instead of what will not
- **first-run-3** — Stop the hub nav rail from drawing Recents and Review with the identical `History` glyph
- **first-run-5** — Give the hub's Ask button the Tooltip primitive instead of a raw `title`, and say where the click goes
- **first-run-7** — Announce Review's empty state instead of publishing it as a live update every time the section is opened
- **first-run-8** — Replace the hub's bare "Loading projects…" line with the card-grid skeleton the same file already ships
- **copy-and-jargon-9** — Give the six Start cards one case, and stop shipping two constants for "Paste Image"
- **first-run-11** — Let the sample-tour cards be readable: they are 10 px on `leading-3` and clamped to two lines

Owns: `src/ui/hub/ProjectsSection.tsx`, `src/ui/hub/RecentsSection.tsx`, `src/ui/hub/ProjectHub.tsx`, `src/ui/hub/StartSection.tsx`, `src/ui/hub/startSectionCopy.ts`, `src/lib/shell/emptyCanvas.ts`, `src/lib/shell/askEntryCopy.ts`, `src/ui/automation/agentRun/AgentReviewInboxPanel.tsx`, `src/ui/automation/agentRun/agentReviewInboxCopy.ts`, `scripts/check-ui-contract.ts`.

Cross-lane:
- first-run-1 edits the muted-prose allowlist at check-ui-contract.ts:1034-1035 while R7-D (dialogs-and-forms-3) and R7-E (motion-feedback-loading-6) remove muted-prose nodes elsewhere. This lane merges LAST and re-derives every count.

### Lane R7-J — Ask and Autopilot: the first-hour column (L)

Presentation only: nothing here may touch consent, provider, execution or file authority. ask-and-agent-1 reuses askCanvasStatusStopVisibleV1 rather than writing a second predicate; -6 and -10 copy Mark Area's greyed-control + aria-describedby + named-reason pattern and must NOT use a Tooltip over a disabled child.

- **ask-and-agent-1** — Hide the Ask column's Stop button when there is nothing to stop, using the predicate the canvas strip already exports
- **ask-and-agent-4** — Give the Conversation body a first-run empty state that says what Ask can change and shows one example sentence
- **ask-and-agent-2** — Render the no-document sentence once in the Ask column, not once as the stage line and once as the composer's reason
- **ask-and-agent-6** — Give "Compare Two Treatments" the refusal sentence its disabled sibling already has
- **carry-forward-rescreen-2** — Give Autopilot's uncertain-without-output terminal state the Edit Request it already has copy for
- **ask-and-agent-3** — Move "End Ask & Open Autopilot" out of the Ask header into Advanced Details beside its sibling exit
- **ask-and-agent-10** — Associate "Model requests are unavailable in this build." with the disabled "Use a Model" button

Owns: `src/ui/automation/agentRun/creative/partner/AskExperience.tsx`, `src/ui/automation/agentRun/creative/partner/AskCanvasStatus.tsx`, `src/ui/automation/agentRun/creative/partner/AskConversation.tsx`, `src/ui/automation/agentRun/creative/partner/askCopy.ts`, `src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.tsx`, `src/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy.ts`, `src/ui/automation/agentRun/creative/partner/host/CreativePartnerProviderControls.tsx`, `src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx`, `src/ui/automation/agentRun/autopilot/AutopilotPanel.tsx`.

Cross-lane:
- R7-I owns AgentReviewInboxPanel.tsx and agentReviewInboxCopy.ts (the hub's Review section); ask-and-agent-5 and -13 were merged into R7-I's first-run-2 and first-run-7. This lane must not touch either file.
- R7-I owns ProjectHub.tsx and askEntryCopy.ts: the hub's Ask entry button is first-run-5's. This lane owns everything that button opens.

### Dropped and merged

Thirty-four proposals merged into the item that carries them (`slate.json` → `merged`). Eighty-five dropped; the reasons cluster as: below the 70-item ceiling after ranking by value × confidence (the largest group), a chain into a hot file no lane owns this round (`AppShell.tsx`, `PanelDock.tsx`, `PropertiesPanel.tsx`, `dialogLayout.tsx`), a root-owned surface (`tests/e2e/**`, `docs/manual/*`), or a change of behaviour rather than presentation (the palette ranker, cross-menu keyboard traversal, a remembered preference's initial state). Four real defects dropped for lane capacity are worth naming for the next round: layers-panel-8 ("1 groups, 1 text layers" pluralisation), ask-and-agent-15 (the only horizontal overflow in the tour, Ask at 1024×768), menus-and-palette-5 (subsequence noise in the palette ranker — "Label: Purple" for "blur"), and floating-chrome-9 (the Jobs launcher on an empty hub).


## Integration order and the contradiction hunt

**Sequencing.** Merge in `mergeOrder`: R7-A (1) → R7-C (2) → R7-B (4) → R7-G (4) → R7-D (5) → R7-F (6) → R7-H (7) → R7-E (8) → R7-J (9) → R7-I (10). R7-A first because four lanes consume its primitives; R7-I last because it is the only writer of `scripts/check-ui-contract.ts` and its muted-prose backlog counts are re-derived on the merged tree. Typecheck and `verify:quick` between merges; run `ui:contract:check` after R7-I only.

**Cross-lane contradictions to hunt in the merged tree** (each is a place two lanes could ship a coherent half and an incoherent whole):

1. R7-A's menus-and-palette-1 gives every disabled menu row a second line; R7-F's menus-and-palette-8 removes six rows from Layer. Either alone can leave Layer taller than the viewport with no scroll affordance (G4: 950px against 853/673/513). Root opens File, Layer.
2. R7-E's floating-chrome-1 publishes the view bar's height and takes the strip's inset from AppShell's gutter; R7-F deletes MenuBar's private offset (:3657) and its prop (:3829). Half-landed, the strip keeps a stale offset or loses its inset. Root checks for rect.
3. R7-E's floating-chrome-3 renames the 100% control through a new helper; R7-G writes NavigatorPanel.tsx:426 and R7-H writes ToolOptionsBar.tsx:1608. Half-landed leaves two named 'Actual size' and one '100%'. Root reads all three accessible names in one pass.
4. R7-A's layers-panel-9 changes SearchInput's frame and input; R7-C's dialogs-and-forms-6 adopts that primitive. If R7-A lands second the dialogs adopt the defect they were escaping - hence mergeOrder 1. Root re-measures both dialog search fields on the 1024 touch.
5. R7-C's dialogs-and-forms-4 raises the family's sub-32px controls but Export's chips are R7-D's. Half-landed, the tablet gets a 44px Preferences beside a 24px Export. Root measures every dialog control at 1024x768 touch against G14/G26.
6. R7-A's precision-panels-1 returns ~14px to every numeric field, changing what fits in the Color panel's 82px cells and the options bar's 72px boxes - the widths R7-G's precision-panels-2/4 and R7-H's tool-options-and-status-3 are designed against. Root.
7. R7-I edits the muted-prose allowlist in check-ui-contract.ts while R7-D and R7-E remove muted-prose nodes elsewhere; counts taken from the survey rather than the merged tree fail the gate on an unrelated lane. R7-I merges last and re-derives them.
8. R7-B prunes layerMeta's row tokens and re-spends the status bar's width in one lane, but the two surfaces are 300px apart and only a browser shows them together. Root opens the sample in Pro at 1440x900 and reads both for the same layer (G3, G6).

**Receipts that must pass byte-unchanged:**

- src/ui/canvas/CanvasView.busyOverlay.contract.test.ts - pins the role="status" span mounted outside the busyLabel branch and empty at rest, the.
- src/ui/canvas/CanvasView.viewChrome.contract.test.ts:63-98 - the crop strip's coarse Apply/Cancel is the template mobile-and-touch-1 copies; if this.
- src/ui/dialogs/dialogNameInputs.test.tsx:43-52 - the six dialogs already opening on an input with the value selected; dialogs-and-forms-1 extends,.
- src/ui/panels/ColorPanel.test.tsx:595-636 - the fine-pointer swatch path pinned byte-for-byte; precision-panels-10 adds only coarse clauses.
- src/ui/layout/MenuBar.test.tsx:969-972 - a disabledReason never ends in a period; copy-and-jargon-5 and -7 collapse seven reasons into shared.
- src/ui/primitives/Dropdown.test.tsx - label and chord dim, the reason does not, and the item element stays untitled so AT hears it once.
- src/ui/automation/agentRun/autopilot/AutopilotPanel.test.tsx:257-261 - the disclosureOnly list is the record of a known gap;.
- src/ui/dialogs/ExportDialog.test.tsx:795-807 and :844 - that ExportDialog builds from dialogSurfaceClass, and round 4's right-column order.
- src/ui/panels/LayersPanel.rowWidth.test.ts's `auto` mask and lock track assertions and its five-track count - layers-panel-7 corrects 288 -> 270 and.

**Preserve** (reviewers flagged as right; no lane may touch):

- Ask: askCopy.ts as a frozen table and the duplicateReason/reasonId pair (AskExperience.tsx:89, :156) that makes a refusal appear once; askCanvasStatusLine and askCanvasStatusStopVisibleV1; Mark Area's greyed-control + aria-describedby + named-reason pattern (:122-125); 899 and 820 as two separate thresholds; ASK_SHORT_CHROME.
- Dialogs: useDialogFocusRestore.ts:62-68's `claimed` block including its closest('[data-state="closed"]') clause; Dialog.tsx:110-120's initialFocusRef contract including .select(); one SizeFields behind the three size dialogs; the generated KEYBOARD_SHORTCUT_SECTIONS table; the 44x44 close IconButton with dialogCloseMeta;.
- Layers: the five-cell row with `auto` mask and lock tracks (:2427); the active row's bg-accent-muted + inset_3px against a multi-selected row's bg-active + inset_1px (:2433-2434), shipped reversed once in round 6; layerRowMetaTooltip keeping the full un-omitted string (layerMeta.ts:576ff), where layers-panel-3's elided tokens.
- Refusals: TooltipIconButton's disabled branch (a named role="button" span) and the stand-ins at HistoryPanel.tsx:551-562, NumberInput.tsx:51-69, Slider.tsx:45-72, inspectorPrimitives.tsx:60-76. precision-panels-3 fixes a stand-in's BOX and must never turn one back into a disabled button (rule 12).
- Panels: the `numeric` tabular-nums class on every field (index.css:105), which precision-panels-1 extends and must not drop an input from; ChannelsPanel's and ScopesPanel's no-document behaviour; the non-live Navigator summary and its comment (NavigatorPanel.tsx:466-470); role="group" at ColorPanel.tsx:1194 and.
- Status and options: the demotion ladder (toolStatus.ts:1088-1103); the Hint's floor-not-ceiling slot with STATUS_BAR_HINT_KEY_CLASS staying text-muted; StatusValue's aria-hidden-abbreviation + sr-only-sentence pattern (rule 11); the identity block's role="status" (ToolOptionsBar.tsx:397-430); toolStatusLabel diverging from.
- Floating chrome: AppShell's published gutters (:532-548) mirroring the grid template branch for branch; CANVAS_PEEK_INSET_VARIABLE and the geometry test at AgentWorkspaceShell.tsx:447; the strip's remembered dismissal defaulting to expanded on anything but an explicit 'true'; the disclosure's Label-in-Name fix;.
- Shell and motion: the reserved-seat sizing at AppShell.tsx:826-834; the busy overlay's three-part live-region discipline (CanvasView.tsx:10550-10552); HistoryTransitionAnnouncer's command-identity guard (:1279-1292); IconButton as the single owner of hover/active/focus/disabled; the .focus-ring family (index.css:167-229) with.
- Menus and palette: every disabled row carrying a reason at all; Dropdown.tsx:70-75 (label and chord dim, the explanation does not); dropdownItemDisabledMeta keeping the full sentence on aria-label with the item itself untitled; explicit sideEffect and commandId at every definition site; MenuBar.menuTreePin.json and.
- Copy and hub: layerTypeLabel (layerMeta.ts:534) as the single type ladder with the comment at :528-533; the 'Open or create a document' two-register split (rule 8); curly quotes, of which src holds no violation; MenuBar.test.tsx:969-972's no-trailing-period rule; the Start hierarchy of three tiles then a three-up quick row;.
- Mobile and export: STAGE_FLOATING_BUTTON_CLASS's offset; the narrow sheet's focus containment, inert toggling and Escape restore (AppShell.tsx:1524-1666); the 44px dock tabs (PanelDock.tsx:902); the crop strip's coarse Apply/Cancel (CanvasView.tsx:10292-10316) and its contract test; the rename pencil's coarse opacity-100; the.
- Unowned this round, read-only for all ten lanes: AppShell.tsx, PanelDock.tsx, PropertiesPanel.tsx, editorStore.ts, primitives/dialogLayout.tsx, primitives/Dialog.tsx, primitives/IconButton.tsx.

**Mutation audit** (new guards only, per the landing rule): every lane records, for each NEW test it adds, the mutation, the red line and the byte-identical restore; root does not repeat them for acceptance and audits only guards the spec names as contract rules (R7-I's backlog re-derivation, R7-A's width-budget test, R7-E's corner-stack geometry spec).

**Budget.** Headroom at base: install-precached 18.6 kB, non-Agent on-demand 4.9 kB. Items priced above ~0 by their surveys: floating-chrome-1 (+0.2 kB boot), mobile-and-touch-1 (+0.3 kB install), motion-feedback-loading-3's optional progressbar (+0.2 kB on the non-Agent on-demand fence — R7-D must re-run the bundle gate), carry-forward-rescreen-3 (+0.1 kB boot). Expect a small net reduction elsewhere (layers-panel-1 and the copy de-duplications delete code). Run the shape guard and `check-bundle-budget` on the merged tree, not per lane.

**Root-owned writes owed by lanes:** every lane reports its CHANGELOG lines; R7-B owes `docs/manual/layers.md:146` and `:648` (the two Title Case labels), R7-G owes `docs/manual/history-and-undo.md` ("bookmark"), and any lane that renames an accessible name reports the `tests/e2e/**` sites so root consolidates them into one e2e pass.


## Verification

On the integrated source run, on Node 24.20.0 (`npx -y -p node@24.20.0 …`), `npm run verify`,
`npx vitest run --no-file-parallelism`, then the default and Agent Run Playwright suites
sequentially, then `vite-node scripts/check-bundle-budget.ts` against the Node 24 build. Retire
every lane worktree before the gate. Record exact totals, skips, exits, revisions, browser
observations, scope exclusions and remaining qualification limits. Evidence belongs under
`/private/tmp/photo-ux7-evidence-20260915/`.


## Integration record (root, 2026-09-15)

Ten lanes merged into `main` in one serial pass, **with zero merge conflicts** — the file-ownership
boundaries in "Coordination and constraints" held for every file. The two orderings this spec
actually constrained held too: R7-A first, because four lanes consume its primitives, and R7-I last,
because its backlog counts are re-derived on the merged tree. Between those two the lanes landed as
they finished rather than in the plan's exact sequence (the plan read A, C, B, G, D, F, H, E, J, I),
which the merge order permits: `mergeOrder` shares numbers, and no pair between the ends declares a
dependency on the other.

**Merge order as landed:** R7-A (`a6a57df7`) → R7-B (`a2417a1a`) → R7-D (`6bbc0294`) →
R7-C (`be6c48bf`) → R7-J (`db977570`) → R7-F (`b96b9d67`) → R7-G (`95e3ed55`) → R7-H (`4bddad3f`)
→ R7-E (`d21b23f1`) → R7-I (`95d3ed9f`), then the root integration lane R7-C2 (`dbfe05d8`).
R7-I still merged last, which is what its backlog re-derivation required.

**Three root commits carry what no single lane could finish:**

1. **`84d24eae`** — the Preferences half of R7-F's `first-run-6`. R7-C's tree predated the constant,
   so the dialog kept its own copy of the sentence; once R7-F had merged, `PreferencesDialog.tsx`
   renders `EXPERIENCE_MODE_PARITY_NOTE` from `@/lib/shell/experienceMode`. The string is unchanged
   and `PreferencesDialog.groups.test.tsx` stayed green.
2. **`71480647`** — the three cross-lane chains the lanes handed over, landed together because each
   is only coherent whole. MenuBar's private contextual-bar offset and its narrow-workspace watcher
   are deleted and `ContextualActionBar`'s deprecated optional `panelOffset` prop with them, so the
   strip's inset comes only from AppShell's published gutter (hunt 2). The Navigator's and the tool
   options bar's Actual size buttons are named through `viewportActualSizeButtonLabel`, at the same
   meta level R7-E used on the canvas, so all three sites carry one name (hunt 3). And
   `NotificationCenter.tsx` is retired from rule 13's muted-prose backlog, which R7-I could not
   derive from an isolated worktree (hunt 7).
3. **`fa7f0c24`** — the e2e pass. Every name and text the lanes changed is followed in one commit
   rather than lane by lane: the Selected Layers submenu step before the fusion items, the `×` → `x`
   dimension strings, the Edit Text suggestion's new name, the canvas Actual size rename, and the
   assertion on the deleted Preferences card.

### What the gate found

Two more defects, both in the round's own work and both invisible to unit tests:

1. **The round's new browser spec ran its two tablet cases at phone width.** They sat inside the
   375 × 812 describe; the Layers tab they press does not exist at that width (the dock is a sheet),
   so the case passed only by the accident of worker order in the targeted run and failed in the
   full suite. Fixed by giving the tablet its own `1024 × 768, hasTouch` describe (`d67d852b`) —
   the same context the tour measured.
2. **A pre-existing, probabilistic canvas settle.** `theme-appearance.spec.ts` captured the whole
   canvas region until two consecutive frames hashed identically, inside 10 s. Instrumenting the
   helper showed that almost every frame differs — four pixels on the zoom-in icon's edge, an
   SVG the right-anchored view bar places at a fractional x (804.77) and Chromium rasterises at
   alternating sub-pixel phases — and that the loop ends only when two captures happen to land on
   the same phase. The rhythm is identical at the base commit `1791a235` (its passing runs took up
   to 90 frames) and after the round; under a full suite's load the match sometimes never came,
   and the case failed 3 runs in 5 at HEAD against 0 in 5 at the base by luck of timing rather
   than by any change of the round's. The first hypothesis — R7-E's `overflow-x-auto` making the
   bar a scroll container — was tried as `sm:overflow-x-clip` (`d7228aaf`), measured at the same
   failure rate, and reverted (`5ddd55e7`). The fix is in the spec: the settle now hashes only the
   top-left quadrant every assertion samples (`e34fb2b5`), where the fixture and the backdrop
   live, far from the floating chrome. The same probabilistic shape exists in other
   `canvasArtifact` callers and is recorded as a follow-up for the e2e discipline playbook.

3. **Eighteen Autopilot cases reached a switch the round had moved.** R7-J's ask-and-agent-3 moved
   **End Ask & Open Autopilot** from the Ask shell header into Ask's Advanced Details, and reported
   "no e2e referenced it" after grepping the literal — but `autopilot.agent-run.browser.spec.ts`
   reads the copy constant (`AUTOPILOT_COPY.openWorkspace`), exactly as the house rule asks, so
   the grep could not see it and every one of its eighteen cases failed to find the button inside
   the closed disclosure. Fixed in the spec's opener (`ead97249`): it now opens Advanced Details
   first, the route the legacy Agent Run helper already takes. The lesson for the playbook is the
   round-4 one restated: a rename or move is found by the constant's IMPORTERS, not by the string.

### Cross-lane hunt

The eight contradictions this spec named, each a place two lanes could ship a coherent half and an
incoherent whole. Root opens the merged tree in Chromium at the round's five viewports and settles
each one there; a result recorded from the merged tree rather than the browser says so.

1. **The Layer menu's height.** R7-A gives every disabled row a second line while R7-F removes six
   rows into a submenu; either alone can leave Layer taller than the viewport with no scroll
   affordance. Lane-measured before the merge (R7-F, on its own tree: 812 px at 1440×900 with
   `scrollHeight === clientHeight`), but that tree did not carry R7-A's two-line reasons.
   Status: Settled on the merged tree at three heights. Layer is 810 px (was 950): it fits at 1440×900 (`scrollHeight === clientHeight`, every row reachable including Masks), scrolls by 137 px at 1280×720 and by 297 px at 1280×560, both less than before the round. But the unconditional second line had a cost the spec did not price: Edit grew from 557 to 719 px (eight short reasons such as "Nothing to undo") and put Preferences below the fold at 1280×720, View grew 679→740 and Select 520→621. Root's fix (`ab19ca80`) makes the label column wrap instead of stack — a reason that fits stays beside its label, a longer one drops under it — and Edit is back to 573 px, View 685, Select 530, with zero truncated reasons in any menu at any of the five viewports.
2. **The suggestion strip's inset.** R7-E publishes the view bar's height and takes the inset from
   AppShell's gutter; MenuBar's private offset and its prop are deleted at `71480647`, so no stale
   offset survives. The strip's measured rect at the five viewports:
   1440×900: strip 200,768 760×57 against the launcher 1058,726 78×44 and the bell 1104,785 32×32 — disjoint, the view bar one row at 805,823 331×38. 375×812: strip 12,545 351×57 against the launcher 285,610 78×44 — disjoint (the tour's `overlap:true` is now `false`). 1024×768 touch: strip 64,636 604×57 against the bell 676,625 44×44 — 8 px clear, the collision G8 measured. 1280×720 and 1280×560: the launcher and bell rects equal the pre-round values (their fine-pointer strings are byte-identical), and the strip's right edge moved 40 px left to reserve the bell's column. All five contexts report zero page errors. One regression the strip change did not cause but the bar's `flex-nowrap` did: at 375 the bar's `justify-end` spilled Zoom out and the zoom field off its unscrollable start edge (the field's box measured at x = −9); root's fix (`d2beb681`) right-aligns with the first control's `ml-auto` instead, and the bar now scrolls from Zoom out.
3. **The three Actual size names.** The helper is applied at all three sites (canvas at R7-E,
   Navigator and tool options bar at `71480647`), so the half-landed state the spec feared cannot
   exist in source. Reading all three accessible names in one browser pass:
   `["Actual size, 100%", "Actual size, 100%", "Actual size, 100%"]` — the canvas view bar, the Navigator panel in Pro and the options bar with the Zoom tool, read over CDP from Chromium's own accessibility tree (`tests/e2e/ux7-feel-finished.editor-canary.spec.ts`, case e).
4. **The two dialog search fields.** R7-A landed the primitive's frame first, as the merge order
   required, and R7-C2 replaced both hand-rolled rows with it, asserting the frame's height
   utilities are exactly `['h-7', '[@media(pointer:coarse)]:h-11']`. Measured at 1024×768 touch:
   The Layers panel's search frame measures ≥ 44 px on the tablet and the Keyboard Shortcuts search input 42 px inside its 44 px frame; both dialogs pass no height of their own (`dialogActionTargets.test.tsx` asserts the frame's utilities are exactly `h-7` and the coarse `h-11`). Five older `SearchInput` callers still pass a fine-pointer height through `className`; the coarse variant is emitted after `.h-7`/`.h-8` in the built stylesheet, so the floor wins there by source order.
5. **Every dialog control at 1024×768 touch**, against G14 and G26 — the Preferences half is
   R7-C's and the Export half R7-D's, and a half-landed pair gives a tablet a 44 px Preferences
   beside a 24 px Export. Both halves are in. Measured:
   Preferences: theme toggles 44×96, accent swatches 36×36, Reset Workspace, Reset Colors and Done 44; Canvas Size: nine anchors 36×36, Cancel and Apply 44; Export for Web: Add size and the four quick scales 36, Cancel and Export file 44; Keyboard Shortcuts: close 44, search frame 44. Not raised, and recorded as a limit: Export's scope, format, output-matte and preview-backdrop toggle groups stay at 28 px on a coarse pointer — the cross-lane note's `ExportDialog.tsx:1042` resolved to the Add-size chip, not the scope chips — so the ToggleGroup family the round-6 carry-forward named is only partly lifted.
6. **The widths R7-G and R7-H designed against**, after R7-A returned ~14 px to every numeric
   field: the Color panel's 82 px cells and the options bar's 72 px boxes. R7-A re-measured its own
   siblings (a Color channel cell went from 10 px to 32.7 px of inner width; the Position box from
   0 px to 22 px), and R7-G re-measured after it (the HEX row and the Saved header received 0 px
   from the spinner rule, so both layout items were needed as costed). In the browser:
   Measured on the merged tree: the Move tool's Position X and Y fields have 22 px of inner width against 7.6 px drawn for "0"; the Color panel's R, G and B fields 32 px against 22.7 px for "242" / "244", printed whole in every screenshot; the HEX row's four actions sit inside the 288 px dock; the Saved header wraps under its actions and the Contrast row wraps its four buttons under the ratio. The options-bar geometry pill is the one chip still cut: `max-w-[360px] truncate` now holds "Move · Text layer · Editable headline text · x 0, y 0 · 1600 x 1000 px" at 364 px, so the sample's 22-character name loses "px" — the pre-round pill fitted the same sentence at 358 px by luck, and the Move bar is exactly full at 1280, so widening the chip would page the bar. Recorded as a limit: truncate the name segment, not the tail.
7. **The muted-prose backlog.** Verified by root on the merged tree: with R7-D's and R7-E's nodes
   gone, the derivation printed nothing for `NotificationCenter.tsx`, the key was deleted at
   `71480647`, and `npm run ui:contract:check` is clean.
8. **The Layers row and the Pro status bar, read for the same layer.** R7-B prunes the row's tokens
   and re-spends the status bar's width in one lane, but the two surfaces are 300 px apart and only
   a browser shows them together (G3, G6). Status: Settled in Pro at 1440×900 (`after/shots/desk1440-editor-pro.png`): the row for the red-labelled adjustment layer prints "Adjustment · 84% · 3 fx" beside its stripe and no colour word, and every row's name fits. The Pro status bar's layer segment dropped the default opacity and blend as designed, yet still truncates this sample's 22-character layer name ("Layer: Editable headline text · Text layer…") inside its slot — the segment's width, not its tokens, is the remaining cap. Recorded as a limit.

## Implementation DEVIATION records (2026-09-15)

Every lane worked in `.claude/worktrees/ux7-R7-<ID>` on branch `ux7/R7-<ID>` from spec commit `c331dd99`; all ten merged with zero conflicts, in the order A, B, D, C, J, F, G, H, E, I, then the root integration lane C2. Root-owned edits landed after: `84d24eae` (Preferences reads the parity constant R7-F exported), `71480647` (MenuBar's private contextual-bar offset and narrow-workspace watcher deleted; ContextualActionBar's deprecated `panelOffset` removed; Navigator and options-bar Actual size buttons named through the viewportZoom helper; NotificationCenter retired from the rule-13 backlog), `fa7f0c24` (e2e names and texts).

### Lane R7-A — ux7/R7-A (6 commits, 6/6 shipped)
> **DEVIATION (implementation, 2026-09-15): the SearchInput focus assertion is `HTMLLabelElement.control`, not a magnifier click.** jsdom does not implement label activation forwarding focus; with the `<label>` frame in place `activeElement` stayed `<body>`. The shipped test asserts `frame.tagName === 'LABEL'`, `(frame as HTMLLabelElement).control === input`, and that a `createRef` passed as `inputRef` focuses. Reverting to a `<div>` turns it red.
> **DEVIATION (implementation, 2026-09-15): the width-budget test's calibration case carries a ±1 px tolerance.** The exact-pixel model lands at 10.67 against the browser's integer `clientWidth` 10 off a cell the grid divides three ways (82.67 px). The post-fix assertion (inner width > 23 px) is exact and unconditional.
Post-fix widths for siblings: a Color channel cell has 32.7 px of inner width (was 10); the options bar's 72 px Position box has 22 px (was 0) — still short of a four-digit coordinate (~30 px). Five existing SearchInput callers still pass their own frame height (`PropertiesPanel.tsx:1076,:2649,:3410`, `FontBrowser.tsx:162`, `AgentCapabilityBrowser.tsx:761`); the coarse variant is emitted after `.h-7`/`.h-8` in the built CSS, so the floor wins by source order.

### Lane R7-B — ux7/R7-B (7 commits, 8/8 shipped)
> **DEVIATION (implementation, 2026-09-15): the brief's deleted to-top/to-bottom assertions had a sibling count.** `LayersPanel.test.tsx:463`'s `expect(refused).toHaveLength(4)` counted the four arrange buttons under a filter; with two gone it is 2, and the comment says why.
> **DEVIATION (implementation, 2026-09-15): the pencil comment could not be extended in place.** `rowWidth.test.ts:89` matches `aria-label={'Rename ' + layer.name}[\s\S]{0,700}?className=…`; extending the comment between them pushed the gap to 1,377 characters and reddened four opacity assertions for the wrong reason. The round-6 comment stays byte-identical; the round-7 paragraph sits above the `aria-label`.
Indent route: `Math.min(depth, 3) * 12` → `* 10`, cap unchanged; `ROW_WIDTH = 270` (288 − 16 panel padding − 2 list border); name width 166 px. Slate correction: `docs/manual/layers.md:146` and `:648` both print "Hide 3 Selected Layers"; the lines this lane makes stale are `:239`, `:243`, `:102`.

### Lane R7-C — ux7/R7-C (7 commits, 6 shipped, 1 deviated, 1 cross-lane half shipped as fallback)
> **DEVIATION (implementation, 2026-09-15): the brief's literal grid className would have reverted the item.** `.cq-grid-pair` lives in `@layer components`, which Tailwind emits before `@layer utilities`; both selectors are one class deep, so `grid-cols-1` wins the cascade and pins the Shortcuts sheet to one column. Shipped `"cq-grid-pair grid max-h-[64vh] gap-3 overflow-y-auto pr-1"` — one column by default, two-up at 480 px of container — with an assertion and mutation receipt against re-adding `grid-cols-*`. At 720 px the longest three or four rows wrap to a second line rather than fit on one; nothing is cut. The sheet publishes 96 rows, not the survey's 59.
dialogs-and-forms-6 shipped as the fallback (coarse clauses on the hand-rolled rows) because `inputRef` was not on `main` yet; root's lane C2 later replaced both rows with the primitive (`018f20d6`). `useDialogFocusRestore.ts:62-68` byte-identical (sha1 `5bfd0430…`). R7-F's consuming half (`EXPERIENCE_MODE_PARITY_NOTE`) landed by root at `84d24eae`.

### Lane R7-D — ux7/R7-D (5 commits, 5/5 shipped)
No DEVIATION blockquotes owed; every anchor matched. Writer's DROP carried: the `' -> '` → `' → '` half (ASCII is the incumbent in `dimensions.ts:178/:202`, `selectionAdjust.ts:89/:95`, `layerMeta.ts:358`). `documentPresets.ts` needed no edit (already `' x '`). The new export progressbar has `aria-valuetext` but no accessible name (needs a constant in `exportBatchCopy.ts`, unowned). One unreproduced `test:fast` failure (1 file, no name captured, 72 s under load; two immediate re-runs green) — watch at the gate. Extra e2e site found by grep: `docs-screenshots.spec.ts:384`.

### Lane R7-E — ux7/R7-E (9 commits, 7/7 shipped, 4 deviated)
> **DEVIATION (implementation, 2026-09-15): the brief's JSX-site edit breaks the UI contract's rule-12 exemption.** Naming the disabled 100% button with a bare helper call loses the exemption (the name expression must read every identifier the tooltip's `content` reads). Built instead: `CanvasView.tsx:9781` `label: viewportActualSizeButtonLabel(hasDocument)` inside `actualSizeMeta`; the JSX stays `aria-label={actualSizeMeta.label}`. Root applied the same meta-level change at the Navigator and options-bar sites.
> **DEVIATION (implementation, 2026-09-15): the specified toast width assertion cannot exist in jsdom** (no layout). `NotificationCenter.cardSizing.test.tsx` (a new file — the existing test reads its own source with `import.meta.url`, which the jsdom pragma breaks) walks from each card to `[data-canvas-toast-stack]` and asserts every flex ancestor carries `items-center`.
> **DEVIATION (implementation, 2026-09-15): one placement constant instead of two identical literals** — `CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS` (`ContextualActionBar.tsx:51`); the render test still asserts both branches place identically. The strip's inset is AppShell's `--editor-right-gutter` + 0.75rem (+ 2.5rem to reserve the bell's column); `panelOffset` was left as a deprecated optional prop so R7-F's tree typechecked, then deleted by root at `71480647`.
> **DEVIATION (implementation, 2026-09-15): the transform Apply/Cancel strip renders ABOVE the crop strip, not below it.** `cropActionStrip()` in the byte-unchanged receipt `CanvasView.viewChrome.contract.test.ts:63-98` slices to `accept=".gimpshoproj`, so a twin placed after it is swallowed by the slice. Placed as the crop strip's immediate sibling above; the 36 receipt lines are byte-identical.
> **DEVIATION (implementation, 2026-09-15): edits outside the brief's list, forced by the writer's own correction.** `src/ui/canvas/hooks/useCanvasInteraction.ts` (owned by no lane; two `useCallback`s `commitActiveTransform` / `cancelActiveTransform`, the Enter/Escape branches rewired to them, the effect's dependency array widened by exactly those names) and `useCanvasInteraction.circleIt.test.ts:166` (anchor repointed to the `if (interaction.type === 'transform')` arm). No other lane touched either file.
New vocabulary: `sm:[@media(pointer:coarse)]:` (one site; Tailwind emits it after the plain `sm:` rule). Out of scope, found while measuring: in Pro on a coarse pointer the selection HUD's bottom seat (3.5rem, byte-unchanged constant) sits 8 px inside the view bar's coarse top; the Pro selection HUD is still `flex-wrap`.

> **DEVIATION (root, 2026-09-15): mobile-and-touch-1's Apply/Cancel strip was removed after the e2e pass.** The item's premise — "a transform started by touch can never be finished by touch; the only commit is the Enter branch" — is false: `useCanvasInteraction.ts`'s pointer-up branch commits every transform mode (`commitQuadTransform` for quad drags, `commitRotation` for rotate, `commitTransform` for scale), so releasing the finger finishes the transform exactly as releasing the mouse does, and there is no pending state afterwards. The strip mounted on `interaction?.type === 'transform'`, which exists only while the pointer is held; measured at 375×812, a press → drag → release over the Apply button's centre raised `undoCount` and left no `Apply transform` control, because the release hit-tests the canvas that holds pointer capture. On a desktop the same condition drew the strip beside the layer during every handle drag. Root deleted the strip, its position helper and its three contract cases (`CanvasView.tsx`, `CanvasView.viewChrome.contract.test.ts`) and the e2e case that measured it; the hook's `commitActiveTransform` / `cancelActiveTransform` fork stays, since the Enter and Escape branches read it. Cancelling a finished transform on a touch device is Undo, as before the round.

### Lane R7-F — ux7/R7-F (7 commits, 7/7 shipped, no deviations)
Both generated pins handled by their regenerators: `MenuBar.menuTreePin.json` regenerated three times (15, 2, 129/114 lines; a whitespace-normalised multiset diff proves the only net change is 3 × the `Selected Layers` group), `editorCommandCatalogPin.ts` byte-unchanged. Browser-measured on the lane's own tree: reason chips 139 px / 153 px, `truncated:false`; Layer menu 812 px at 1440×900 with `scrollHeight === clientHeight`. The R7-E hand-off (delete MenuBar's private offset) was conditional and not met on the lane's tree; root applied it at `71480647`. Third truncating Window reason found: Reset Workspace's "Workspace already matches the default layout".

### Lane R7-G — ux7/R7-G (9 commits, 7/7 shipped + 2 cross-lane writes)
> **DEVIATION (implementation, 2026-09-15): the copy policy test's second assertion could not be written as specified** ("no sentence-shaped literal outside the module" would be red on arrival: the brief itself keeps the four snapshot toasts and the create-handler error toasts in `HistoryPanel.tsx`). Built: no export of the copy module matches `/bookmark/i`; no string literal in `HistoryPanel.tsx` (minus module specifiers) matches `/bookmark/i`; each moved sentence is referenced by name and absent as text. Six strings moved, not five.
> **DEVIATION (implementation, 2026-09-15): one test line outside the pinned range was rewritten** — the create-a-snapshot case now imports `HISTORY_SNAPSHOT_CREATE_LABEL` instead of quoting the sentence.
> **DEVIATION (implementation, 2026-09-15): the preserved receipt's text is byte-identical but its line numbers moved by +1** (`ColorPanel.test.tsx:595-636` → `:596-637`; one import line added for the contrast-row identity assertion).
Post-R7-A re-measurement: the HEX row and Saved header received 0 px from the spinner rule (the hex field has no `type` attribute; the header has no input), so both layout items were needed as costed. Cross-lane write B (Navigator 100% button) was left for root and landed at `71480647`.

### Lane R7-H — ux7/R7-H (8 commits, 8/8 shipped)
> **DEVIATION (implementation, 2026-09-15): the Gradient wrappers are widened by the label, not held at their old total** (`w-[172px]` Shape, `w-[182px]` Color; the blend-space ToggleGroup sizes to content), because `Select`'s value span is `min-w-0 truncate` and a label inside the old box would have cut "FG to transparent". Net bar width still falls (a ~230 px echo chip deleted against ~80 px of labels).
> **DEVIATION (implementation, 2026-09-15): the swap/reset buttons are NOT `spaced:false` in Essentials at 1024 touch** (`before-report.json` says `spaced:true` there; the `spaced:false` readings are Pro at 1024/1280 and both modes at 560). The item stands: 20×20 in every context, below the 44 px coarse floor.
> **DEVIATION (implementation, 2026-09-15): three dead types/records were deleted alongside the two builders** (`CropToolOptions`, `GradientToolOptions`, the three gradient status-label records) — orphaned by the deletion and red under lint. `ASPECT_RATIO_STATUS_LABELS` kept (live consumer at `toolStatus.ts:1319`).
> **DEVIATION (implementation, 2026-09-15): a seventh pinned string needed the new geometry text** (`toolStatus.test.ts:1349` carried the same `'Transform · Locked raster layer · Locked plate'` literal as `:1285`).
Arithmetic owed to a browser: at 1024 touch the Essentials rail's colour column becomes 44+4+44 = 92 px, so the scroller loses 72 px and paging chevrons arrive where they did not before (safe because the More trigger is pinned first). Cross-lane site `ToolOptionsBar.tsx:1608` landed by root at `71480647`.

### Lane R7-I — ux7/R7-I (7 commits, 8/8 shipped)
> **DEVIATION (implementation, 2026-09-15): the comment at `emptyCanvas.ts:39-45` has no quoted wording to update** — it names the rule, never the label, and ships byte-unchanged.
> **DEVIATION (implementation, 2026-09-15): the Review empty wrapper is `grid h-full place-items-center`, not `… p-4`** — the `<section>` at `AgentReviewInboxPanel.tsx:168` already carries `p-4`; keeping both would have given the Review card 32 px less width than its siblings at 375 px.
> **DEVIATION (implementation, 2026-09-15): the merged-tree backlog derivation cannot run from an isolated worktree**, so `NotificationCenter.tsx: 1` was left in the map for root to delete after R7-E (done at `71480647`; the derivation printed nothing on the merged tree and `ui:contract:check` is clean).
> **NOTE (implementation, 2026-09-15): the brief's literal form of the hub-at-zero guard is not a standing rule** — it reads the same `PROSE_ON_RAISED_BACKLOG`, so re-adding a backlog key left it green. The shipped test re-keys hub sources to `not-in-the-backlog/<path>` so the assertion is the rule, not the map.
Confirmed by receipt: the naive `<Tooltip>` wrap over the disabled hub Ask button passes `ui:contract:check` — rule 12 cannot see it, only the unit test can. The round's one ground-truth correction (G24) is this lane's first item.

### Lane R7-J — ux7/R7-J (7 commits, 5 shipped, 2 deviated)
> **DEVIATION (implementation, 2026-09-15): the column's Stop cannot take the strip's predicate unchanged — that swap removes a live escape.** A settled assignment is `execution: 'idle'` (`assignmentCoordinator.ts:699`, `:374`) and Stop there is how a person abandons it; three Playwright specs click Stop in exactly that state (`cp-ask-experience:109,:141`; `agent-run.agentic:1431`). Built: `askCanvasStatusStopVisibleV1(view) || (view.actions.stop.enabled && view.brief !== null)`. The opening view is `brief: null`, so G18's defect is fixed and no e2e name moves.
> **DEVIATION (implementation, 2026-09-15): the brief's disabled condition for the relocated Autopilot button would make the notice it also prescribes unreachable** (the refusal branch fires on exactly `'committing' | 'uncertain'`). Built: the header's own guard carried over verbatim (`disabled={liveRunGuard}`) with the notice live in a `role="status"`. **Second deviation, same item:** the shell header on the Ask surface would otherwise be an empty 44 px band; it is now legacy chrome (`hidden` on Ask), and both shell tests moved to the host suite.
`receiptsByteUnchanged` entry for `AutopilotPanel.test.tsx:257-261` shrunk, not deleted (`disclosureOnly` now `['uncertain/output:true/viewOutput:false']`).

### Root integration lane R7-C2 — ux7/R7-C2 (1 commit)
Both dialog search rows are `<SearchInput>` (`ShortcutsDialog.tsx:47-60`, `RecentFilesDialog.tsx:128-146`), called the way `LayersPanel.tsx:1779` calls it, no height through `className`; the two coarse clauses R7-C added are deleted; `dialogActionTargets.test.tsx` now asserts the frame's height utilities are exactly `['h-7', '[@media(pointer:coarse)]:h-11']` for both dialogs. Intentional visible changes: whitespace-only queries show the clear control; frame border `border-control`; the count sits after the clear button. Follow-ups: the hub's search (`ProjectHub.tsx:519`, a combobox at 40 px coarse) and Project Mission's "Find a selected photo" field remain hand-rolled.

## Outcome

All ten lanes shipped against their briefs, with twenty-two dated deviation records and one note
reproduced above; where a brief's literal edit would have reverted its own item, the lane built the
thing the item asked for and said so. One cross-lane half shipped as a fallback and root's C2 lane
replaced it with the primitive. Root merged serially with zero conflicts, completed the three
cross-lane chains, wrote the round's user-visible changes into `CHANGELOG.md` and followed every
affected page of `docs/manual/`; the browser hunt and the gate are recorded above and below.

### Verification evidence

Final executable source `ead97249` on Node 24.20.0, on the frozen merged tree
with every lane worktree retired and no competing jobs.

| Gate step | Result |
| --- | --- |
| `npm run verify` | exit 0 (at `ead97249`) |
| `npx vitest run --no-file-parallelism` | 18,740 passed, 32 skipped, 1,483 files (at `7ebc6367`; `src/` byte-identical to the final source — the only later executable change is under `tests/e2e/`) |
| `npm run test:e2e` | 175 passed, 2.9 min (at `bc20d1c5`; `src/` byte-identical to the final source) |
| `npm run test:e2e:agent-run` | 253 passed (at `ead97249`) |
| `vite-node scripts/check-bundle-budget.ts` | exit 0 (at `ead97249`) |

Bundle, against budget (entry 340 / boot 700 / install-precached 1126 / Agent Run on demand 642 /
non-Agent on demand 351 kB gzip): entry 206.13/340, boot 539.70/700, install-precached 1108.59/1126, Agent Run on demand 629.62/642, non-Agent on demand 346.21/351 kB gzip. Shape guard, WASM path/hash
allowlist and install-precache inspection: all clean.

The two browser suites are run sequentially, never concurrently. Logs, lane reports, the
integration checklist and the hunt transcripts: `/private/tmp/photo-ux7-evidence-20260915/`.

### Limits

**Not newly qualified by this round.** Native VoiceOver, Safari, physical touch on real hardware,
OS-level 200 % zoom, the shipped-artifact and agentic browser suites, and live provider or hosted
services. A round about what a control can show is exactly the round whose claims a real screen
reader and a real finger would test hardest, and neither is in this gate.

**Recorded, not done.** The follow-ups the lanes reported, each one measured while shipping
something else:

- The Move bar's Position X and Y boxes hold 22 px of inner width where four digits need about
  30 px. The blank field is fixed; the narrow one is an item for the next round.
- Six Agent Run numeric inputs are not on the `.numeric` class, so they keep the spin button the
  rest of the product no longer draws.
- `Dropdown.test.tsx:51-55` still names its case after the "truncated chip" that no longer exists.
- Five `SearchInput` callers pass their own frame height (`PropertiesPanel.tsx` ×3, `FontBrowser`,
  `AgentCapabilityBrowser`); the coarse floor wins by source order, which is a property of Tailwind's
  emission order rather than of the callers.
- The hub's own search (a combobox at 40 px on a coarse pointer) and Project Mission's "Find a
  selected photo" field are still hand-rolled rather than the primitive.
- The Keyboard Shortcuts sheet's empty-state action is `h-8`, below the dialog action floor.
- `Merge Selected as HDR (Exposure Fusion)` and `Focus Stack Selected Layers` still carry 56-character
  reasons that truncate, and Window's `Reset Workspace` reason truncates when the layout is already
  the default.
- The export progress bar has `aria-valuetext` but no accessible name; naming it needs a constant in
  `exportBatchCopy.ts`, a file no lane owned.
- The ASCII-arrow class (`dimensions.ts`, `selectionAdjust.ts`, `layerMeta.ts`) and the `×` / `x`
  split at seven sites outside Export for Web.
- Rule 13's four measured gaps: it cannot see a surface class reached through an import
  (`DIALOG_HEADER_CLASS`); it guards only `bg-panel-raised`, leaving `bg-hover` (3.91) and
  `bg-active` (3.09) unguarded; it should run over every `ELEVATED_SURFACES` entry; and its ancestor
  walk does not reach nodes through `min-w-0 flex-1` wrappers inside hover rows.
- The Color panel's HEX error row under-spans its grid by one track, and the S/V square has no
  coarse-pointer height.
- The Pro selection HUD is still `flex-wrap`, and on a coarse pointer its bottom seat sits 8 px
  inside the view bar's coarse top when the HUD is wide; both constants are byte-unchanged.
- `sm:[@media(pointer:coarse)]:` is new vocabulary at exactly one site — worth a line in the design-
  system documentation if it spreads.
- Ask's composer textarea is still unnamed, one Ask button is explained only by a `title`, sixteen
  live regions in Ask carry ambient sentences, and `compareUnavailable` covers only the
  proof-unavailable case.
- "Loading projects…" is hard-coded at three sites, and the round added a third ResizeObserver test
  stub where a shared one would do.
- `ToolOptionsBar.tsx:814` and `:1080` still say "recipe" where the product says something else.
