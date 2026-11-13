# UX12 — dialogs that fit

READ FIRST: `AGENTS.md`, `PLAN.md` (Open work, UX10 and UX11 entries), `.codex/ux11-20261113-say-it-once.md`, and the
Architecture section for your surface.

Owner direction, 2026-11-13: keep running whole-app improvement rounds; the app feels cluttered. UX10 calmed the
panels and UX11 the chrome. This round is the dialogs and the Pro workspace: **a dialog is as large as its question,
says a thing once, and ends in one obvious button.**

## Why (measured: 46 dialog surfaces opened through the real UI at 1440×900, layered sample, fresh storage)

The full inventory, with a screenshot of each, is the survey this round was planned from; the numbers below are from it.

- **Export for Web** is 860×876 (97 % of the viewport height), scrolls 2.7 screens (1853 / 699 px), and carries 464
  words, 22 buttons and 15 option controls. "1 selected file / 1 queued file" appears twice. A person who wants a PNG
  or a JPEG meets a reviewed-source block, an encoding comparison, a responsive size queue, a byte limit and delivery
  formats first.
- **Review Recovery Checkpoints** opens by itself at startup: 117 words and a five-button footer in two rows
  (Refresh Checkpoints, Delete All Offered…, Delete Selected…, Restore All, Restore Selected) plus Select All and Clear
  Selection — for one checkpoint. It says "The recognized recovery inventory was read. This does not validate every
  stored record or checkpoint pixel resource."
- **Summary boxes restate the fields above them:** Add Text Layer re-lists all eight fields in a 25-word line; Canvas
  Size shows "1600×1000 → 1600×1000 · No change"; Rename Layer shows "Name unchanged"; Save Project As repeats the
  file name under the file-name field; Refine Selection shows the selection size three times.
- **Paragraphs around one field:** Layered Export has five instruction paragraphs (134 words) around a name field and
  a format select, with three footer buttons and two disabled buttons mid-dialog; Duplicate Layer has 73 words for one
  name field; Load Selection has two near-identical intro sentences; Close Document's one sentence is 31 words.
- **Footers without one obvious button:** Preferences (Reset Colors · Done, no primary), Project Save Details (three
  buttons, no primary), Open Recent ("Open File" and "Open…" for the same action).
- **Dialogs larger than their content:** Prepare Image Sizes is 1240×828 for three inputs and a checkbox, with both a
  header × and a footer Close; Automation Jobs is 760×800 for an empty state with Close mid-dialog; Marketplace-Ready
  Images prints "Rules from a third-party guide, not verified against the marketplace" four times.
- **Pro workspace:** the tool rail scrolls with no sign that it does — 10 of 26 tools are out of view at 1440×900
  (Text, Zoom and Hand among them) and 15 at 1280×720. The command palette in Pro shows "439 commands" twice and Esc
  three times. A dialog that focuses its × on open shows the "Close … (Esc)" tooltip over its own title.

## Lanes

| Lane | Surface | Owns |
| --- | --- | --- |
| **A** | Export for Web | `src/ui/dialogs/ExportDialog.tsx`, the other `src/ui/dialogs/Export*.tsx` and `export*` files and `export-*-lazy/**` |
| **B** | Review Recovery Checkpoints | the recovery review dialog and its copy (find them from `src/ui/canvas/hooks/useRecoveryReview.ts`); not `src/lib/platform/sessionRecovery.ts` |
| **C** | Small dialogs | in `src/ui/dialogs/`: `TextLayerDialog*`, `DocumentSizeDialog`, `SizeOnlyDialog`, `RenameLayerDialog`, `SaveProjectAsDialog*`, `DuplicateLayerDialog` with `layerDuplicate*`, `SavedSelection*` and its lazy folders, `SelectionAdjustDialog`, `LayeredExportDialog` with `layeredExport*`, `CloseDocumentDialog*`, `RecentFilesDialog` with `recentFileReopenCopy`, `PreferencesDialog`, `ProjectSaveDetailsDialog` with its copy |
| **D** | Oversized dialogs | Prepare Image Sizes, Make Marketplace-Ready Images and the Automation Jobs launcher dialog (find their files; none is in lanes A–C) |
| **E** | Pro tool rail, command palette, dialog focus | `src/ui/layout/Toolbar.tsx`, `src/ui/layout/CommandPalette.tsx`, the shared dialog primitive under `src/ui/primitives/` |

### A — Export for Web

1. In the Essentials workspace the dialog opens in a simple form that fits 900 px without scrolling: the preview with
   its encoded size, format, quality where the format has one, scale or width and height, the file name, **Cancel**
   and **Export**. Everything else — reviewed source, encoding comparison, the responsive size queue, the byte limit,
   companion delivery formats, presets, backdrop choices — sits behind one **More export options** control that
   switches to today's full form and is remembered. In Pro the dialog opens in the full form as today. Read the
   workspace through the existing experience-mode module.
2. A setting made in the full form is never silently dropped by the simple form: if a queued size, a companion format,
   a byte limit or a non-default scope is active, the simple form says so in one line with a way to open the full
   form, and **Export** exports exactly what the full form would.
3. In both forms a fact appears once ("1 selected file / 1 queued file" is in the footer only) and an explanation is
   at most one sentence beside its control; a longer one becomes that control's tooltip or accessible description.

### B — Review Recovery Checkpoints

1. One sentence says what this is ("Unsaved work from an earlier session can be restored.") and one says what a
   restore keeps; the remaining caveats (8-bit, empty undo history, named selections, what a read does not validate,
   what closing leaves behind) sit in one closed **About recovery** disclosure. No fact is dropped.
2. The footer has at most three buttons: **Restore** (primary: the selected checkpoints, or all of them when none is
   selected, and its label says which), **Delete…** (same rule, with the existing confirmation), **Not Now**. Refresh
   becomes a small control beside the list heading.
3. Select All, Clear Selection and the selected count show only when there is more than one checkpoint; with one, it
   is selected by default.
4. Nothing about what is restored, deleted or kept changes; every existing confirmation stays.

### C — Small dialogs

1. A summary box that restates the fields goes. One that shows a consequence stays, shown only when there is a
   consequence (Canvas Size shows its change line only when the size changes; Rename shows nothing while unchanged —
   its disabled primary already says it through its accessible description).
2. Instruction text is at most one sentence per dialog unless a person needs it before acting; the rest becomes
   tooltips or accessible descriptions, or goes. Close Document's sentence is split and shortened; no fact is lost.
3. Every footer has exactly one primary action, last; a destructive primary keeps its danger styling. Two buttons
   for the same action become one. A disabled footer button has a reason a person can read without hovering.
4. Layered Export: one sentence, the name, the format, and a footer of **Cancel** and one primary that prepares and
   downloads in sequence if that is what the two buttons do today; if the two steps are deliberately separate (a
   report the person must read between them), keep both and say why in the report.

### D — Oversized dialogs

1. Prepare Image Sizes, Automation Jobs and Make Marketplace-Ready Images size to their content in the empty state
   and grow when content arrives, up to today's maximum. Each has one way to close in its chrome (the header ×) and
   no second Close unless it is the footer's only button.
2. A sentence printed once per item (the marketplace guide caveat) is printed once for the list.

### E — Pro tool rail, command palette, dialog focus

1. In Pro, when the tool rail's tools do not fit its height, the rail uses two columns so every tool is visible at
   1440×900 and at 1280×720 (measure both); if two columns still do not fit at some height, the rail shows a visible
   scroll affordance at the cut edge. Tool order, names, shortcuts, test ids and the Essentials rail are unchanged.
2. The command palette shows its command count once and the Esc hint once.
3. A dialog that moves focus to its close button on open does not show that button's tooltip until the person hovers
   or focuses it again by keyboard. Fix it in the shared primitive, once, for every dialog; focus placement and Esc
   behaviour do not change.

## Constraints for every lane

1. Presentation only. No change to what any dialog does, to file contents, names or formats produced, to commands,
   command ids, test ids, persisted records, or shortcuts. Everything removed from first view stays reachable in one
   step by pointer and keyboard.
2. Nothing that reports a failure, a refusal, a destructive consequence or a pending question is removed or hidden.
3. Work only in your worktree; `pwd` first. No dev server of your own except a private Vite server on a port in your
   band for real-browser measurement (stop it when done). One Playwright file at a time for your own surface,
   read-only; do not edit `tests/e2e/**`. No complete unit corpus, no gate. Never run `git stash`.
4. Do not edit `PLAN.md`, `.codex/**`, `tests/e2e/**`, the census baseline, `scripts/check-bundle-budget.ts`, or
   `scripts/featureProjects/workingSet/editor-source.json`.
5. **Bundle discipline:** install-precache has 0.93 kB of headroom. Delete the copy, helpers and components your
   change orphans; add no dependency or icon set. A lane that adds a mode (A) pays for it by deleting what the mode
   makes unnecessary, and reports its before and after sizes from a production build.
6. Do not delete an `eslint-disable` comment or weaken a test; tests pinning removed presentation are rewritten for
   the new presentation, in both directions where a rule decides visibility.
7. Spec-then-falsify: where the code disagrees, build what is true and report the deviation with file:line.
8. Commit on your lane branch with explicit paths after `npm run verify:quick` is green.

## Report (each lane)

Commits; what changed per item; deviations with file:line; before and after for each dialog you touched (size,
whether it scrolls at 900 px, words, buttons, footer); every `tests/e2e/**` file that pins something you changed
(grep copy CONSTANT names, test ids and accessible names as well as sentences); what you deleted as orphaned; bundle
numbers where you built; anything left undone.

## Integration (orchestrator)

Merge A–E; e2e repair on the merged tree, including the build-backed shipped and agentic suites (two of their specs
dismiss a startup dialog by a title that no longer exists); browser check; census; bundle budget; regenerate the
canonical documentation screenshots; re-pin; gate steps under Node 24.20.0; PLAN entry.
