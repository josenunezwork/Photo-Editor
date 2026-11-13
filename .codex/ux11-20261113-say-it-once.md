# UX11 — say it once

READ FIRST: `AGENTS.md`, `PLAN.md` (Open work, UX10 entry), `.codex/ux10-20261113-calm-by-default.md`, and the
Architecture section for your surface.

Owner direction, 2026-11-13: keep running whole-app improvement rounds; the app feels cluttered. UX10 made panels
show what the content needs. This round removes repetition in the chrome around them: **each fact appears once, in
the place a person looks for it.**

## Why (measured in the running app, 1440×900, Essentials, layered sample, Move tool, text layer selected)

- **The tool is named three times:** highlighted in the toolbar, "Move · OPTIONS · V" in the options bar, and
  "Tool: Move (V)" in the status bar. The options bar then adds a readout, "Move · Text layer · Editable h…line text ·
  x 0, y 0 · 1600 × 1000 px", beside X and Y fields that already show 0 and 0.
- **The zoom is shown three times:** "@ 62%" after the document name in the top bar, 62% in the view bar, 62% in the
  status bar. **The document name is shown three times:** top bar, document tab, status bar.
- **Dock tabs carry badges that say nothing:** History "0/0", Color "0/0".
- **The Start screen offers eleven ways to begin** around the drop area: Open File, New Canvas, Import Folder, Paste
  Image, Open Sample Document, Quick Canvas, Make Marketplace-Ready Images, Prepare Image Sizes…, More starting
  options, Create a project, and Review Recovery Checkpoints (shown with nothing to recover). The drop area itself
  carries four lines of text.
- **The Inspector for a text layer reads like a manual:** a sentence under **Format Selected Text…**, four full-width
  buttons (Center text in canvas, Fit text to canvas, Fit text to canvas width, Text to selection), a sentence above
  **Rasterize text layer**, then "LAYER DEFAULTS" with two paragraphs ("These controls set layer defaults and text-box
  layout…", "Press Enter without modifiers or leave a field to apply its value. Escape without modifiers cancels the
  current entry.") before the first field.
- **At 1024×768 with a fine pointer** the contextual **Next** strip overlaps the Jobs button by 4×10 px (same before
  UX10; the census tours 1024 with a coarse pointer only, where there is an 8 px gap).

## Lanes

| Lane | Surface | Owns |
| --- | --- | --- |
| **A** | Start screen | `src/ui/hub/**` |
| **B** | Top bar, options bar, status bar, dock tabs | `src/ui/layout/**` (not `AppShell.tsx` beyond what an item strictly needs), `src/lib/shell/**` copy and summary helpers those bars read |
| **C** | Inspector text section and its instructions | `src/ui/panels/PropertiesPanel.tsx`, `src/ui/panels/properties/**` |
| **D** | Next strip and corner seats | `src/ui/canvas/overlay/**`, the contextual action bar component and `src/lib/shell/contextualActionBar.ts` |

B and D both read `src/lib/shell`: B owns every file there except `contextualActionBar.ts`, which is D's.

### A — Start screen

1. The drop area is the first element and holds **Open File** as its one button; its text is at most two short lines
   (what can be dropped; the shortcut hints move to a tooltip or go).
2. Below it, one row of three: **New Canvas**, **Paste Image**, **Open Sample Document**.
3. Import Folder, Quick Canvas, Make Marketplace-Ready Images, Prepare Image Sizes… and the existing presets and
   sample tours live in **More starting options** (one disclosure, closed by default, remembered).
4. **Review Recovery Checkpoints** shows only when there is something to recover.
5. The projects line stays as one quiet row. Every entry point remains reachable in one step and keeps its accessible
   name, its command and its behaviour. ASK4 recorded "no button added, removed or reordered" for this screen as that
   round's boundary; this round's owner direction supersedes it — say so in the spec record, not in code comments.

### B — Chrome says each fact once

1. **Status bar:** save state and the tool hint stay. The zoom, the document name and "Tool: …" go (the view bar, the
   document tab and the toolbar hold them). Anything the status bar announces to assistive technology keeps being
   announced.
2. **Top bar:** the "name @ zoom" readout at the right goes; the window title keeps it.
3. **Options bar:** the trailing readout ("Move · Text layer · … · x, y · size") is not shown when the tool's own
   fields already show those values; a fact it alone carries (for example the document size) may stay as a short
   quiet label. The tool name and shortcut chip stay.
4. **Dock tabs:** a badge shows only when it carries information: a count above zero, or a kind (the Inspector's
   "Text"). "0/0" is not rendered. Accessible names keep the full summary.

### C — Inspector without the manual

1. Instructions that restate what a control does are removed or become the control's tooltip or accessible
   description; an instruction a person needs before acting (rasterizing ends editable type) stays as one short
   sentence beside its control.
2. The four text placement actions become one compact row of icon buttons with tooltips and the same accessible
   names, or one labelled row of two-word buttons — whichever fits 288 px without truncation.
3. "LAYER DEFAULTS" keeps its heading and loses its two paragraphs; the Enter/Escape rule becomes the fields'
   accessible description and a single tooltip on the heading's info control, if the panel has such a control
   already; otherwise one short line.
4. Apply the same rule to the other Inspector sections you can reach in the same file family (adjustments, layer
   styles, position and transform): a paragraph that only restates a label goes. List what you removed.

### D — Next strip and corner seats

1. The **Next** strip never intersects the Jobs button, the notification bell or the view bar at 1024×768 or
   1280×720 with a fine or a coarse pointer, with the panel dock open or closed. Measure before and after in a real
   browser (a small Playwright script against the dev server on 127.0.0.1:5173 is allowed, read-only).
2. The strip shows at most three suggestions plus **More** and **Hide**; when the canvas area is narrower than the
   strip needs, it drops suggestions from the end rather than truncating labels mid-word.

## Constraints for every lane

1. Presentation only. No change to commands, command ids, test ids, persisted records, shortcuts, or what any control
   does. Everything removed from view that is not pure repetition stays reachable in one step.
2. Nothing that reports a failure, an unsaved state, or a pending question is removed or hidden.
3. Work only in your worktree; `pwd` first. No dev server of your own. One Playwright file at a time for your own
   surface with a private port band, read-only; do not edit `tests/e2e/**`. No complete unit corpus, no gate.
4. Do not edit `PLAN.md`, `.codex/**`, `tests/e2e/**`, the census baseline, `scripts/check-bundle-budget.ts`, or
   `scripts/featureProjects/workingSet/editor-source.json`. Never run `git stash`.
5. **Bundle discipline:** install-precache has 0.21 kB of headroom. This round removes presentation, so every lane
   must end at or below its starting size: delete the copy, helpers and components your change orphans (a copy key
   read only by a test is updated or deleted with its test), and add no new dependency or icon set.
6. Do not delete an `eslint-disable` comment or weaken a test; tests pinning removed presentation are rewritten to
   pin the new presentation, in both directions where a rule decides visibility.
7. Spec-then-falsify: where the code disagrees, build what is true and report the deviation with file:line.
8. Commit on your lane branch with explicit paths after `npm run verify:quick` is green.

## Report (each lane)

Commits; what changed per item; deviations with file:line; before and after counts of visible controls and words
for your surface; every `tests/e2e/**` file that pins something you changed (grep copy CONSTANT names, test ids and
accessible names, not only sentences); what you deleted as orphaned; anything left undone.

## Integration (orchestrator)

Merge A–D; e2e repair on the merged tree; browser check at 1440, 1280 and 1024; census; bundle budget; re-pin; gate
steps under Node 24.20.0; PLAN entry.
