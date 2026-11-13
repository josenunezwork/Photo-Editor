# UX13 — a Pro workspace that fits

READ FIRST: `AGENTS.md`, `PLAN.md` (Open work, UX10–UX12 entries), `.codex/ux12-20261113-dialogs-that-fit.md`, and
the Architecture section for your surface.

Owner direction, 2026-11-13: keep running whole-app improvement rounds; and keep each round's checking small so it
does not slow the next one. UX12 made every Pro tool visible. This round is the rest of the Pro workspace: **what a
person is working on gets the room; nothing useful is cut off without a way to reach it.**

## Why (measured at 1440×900 and 1280×720, layered sample, Pro workspace; from the UX12 survey)

- **The dock gives the Inspector 240 px at both sizes:** 6 of its 35 buttons fit. The stack group above it is 528 px
  at 1440 and 348 px at 1280, where Layers shows 2 of 7 rows. Seven of nine panels start collapsed.
- **The options bar cuts controls off:** Brush loses Spacing and Smoothing at 1440 and Flow as well at 1280; Text
  loses Justify at 1440 and Center, Right and Justify at 1280. Paging arrows reach them, one page at a time.
- **Leftovers from the dialog survey:** the SAM 3.1 Object dialog's two-row footer covers its own pairing-address
  field; Keyboard Shortcuts lists the Project Hub shortcut, its own entry and the command palette in two sections
  each; Open Documents explains its keys in a 24-word sentence; Pixel Provenance opens to 796 words in seven sections.

## Lanes

| Lane | Surface | Owns |
| --- | --- | --- |
| **A** | Pro dock proportions | `src/ui/layout/PanelDock.tsx` and its helpers in `src/lib/shell/panelDock.ts` |
| **B** | Options bar overflow | the tool options bar component(s) under `src/ui/layout/` (`ToolOptionsBar*`) and per-tool option groups they render |
| **C** | Dialog leftovers | the SAM object dialog, `ShortcutsDialog.tsx`, the Open Documents dialog, the Pixel Provenance inspector (find their files) |

### A — Pro dock proportions

1. The two dock groups share the height by need, not by a fixed 240 px: with the default panels open, the Inspector
   group gets at least 40 % of the dock at 1440×900 and at 1280×720, and Layers still shows at least five rows at
   1440×900 and at least four at 1280×720 with the seven-layer sample. A person's own resize (if the divider is
   draggable today) or collapse wins and is remembered as today.
2. A collapsed panel costs one header row, and collapsed headers in a group do not push the open panel under its
   useful minimum. Nothing about which panels exist, their order, their default open state or their names changes.

### B — Options bar overflow

1. At 1440×900 with the dock open, every control of the Brush and Text tools is visible without paging. At 1280×720
   the controls that do not fit move, as whole labelled groups, into one **More** popover at the end of the bar
   (keyboard reachable, same accessible names), instead of pages. A group is never split mid-control.
2. Fit comes from tightening what repeats (label plus unit plus value where a tooltip already names it), not from
   shrinking hit targets below the existing floors (44 px coarse, the current fine-pointer height).
3. The Move, Crop and other tools' bars are unchanged unless they overflow at these sizes; if one does, apply the
   same rule and list it.

### C — Dialog leftovers

1. SAM 3.1 Object: the footer never covers a field; with three disabled actions it shows one line saying what is
   needed ("Pair a local worker to use SAM.") rather than three dead buttons, and one primary.
2. Keyboard Shortcuts: each shortcut appears in one section.
3. Open Documents: the key help is one short line or the list's accessible description.
4. Pixel Provenance: opens showing the answer for the clicked pixel (what produced it) in at most about 120 words;
   the remaining sections are closed disclosures, each one step away. No fact is dropped.

## Constraints for every lane

1. Presentation only: no change to commands, command ids, test ids, persisted records, shortcuts, tool behaviour or
   panel contents. Nothing that reports a failure or a pending question is hidden.
2. Work only in your worktree; `pwd` first. Never run `git stash`. Do not edit `PLAN.md`, `.codex/**`, the census
   baseline, `scripts/check-bundle-budget.ts` or `scripts/featureProjects/workingSet/editor-source.json`.
3. **Each lane proves its own surface, so integration stays small.** Measure in a real browser on a private Vite
   server in your port band (stop it when done). Find the `tests/e2e/**` spec files that pin your surface (grep copy
   constants, test ids and accessible names); repair those that pin ONLY your surface and run each on your private
   port band until it passes; do not edit shared files (`tests/e2e/helpers.ts`, fixtures, files that also cover
   another lane's surface) — list those with the exact change needed. No complete unit corpus, no full suites, no
   census, no gate.
4. Bundle discipline: install-precache has about 1 kB of headroom. End at or below your starting size; delete what
   you orphan; add no dependency or icon set.
5. Do not delete an `eslint-disable` comment or weaken a test; rewrite tests that pin removed presentation, in both
   directions where a rule decides visibility.
6. Spec-then-falsify: where the code disagrees, build what is true and report the deviation with file:line.
7. Commit on your lane branch with explicit paths after `npm run verify:quick` is green.

## Report (each lane)

Commits; what changed per item; deviations with file:line; measured before and after; the spec files you repaired
and ran (with results) and the shared ones you left (with the change needed); what you deleted as orphaned; anything
left undone.

## Integration (orchestrator) — small by design

Merge; typecheck, lint and the unit folders touched; the shared-file spec changes the lanes list and only those spec
files; one look at each changed surface in the browser; re-pin; PLAN entry. The full suites, the census, the
build-backed suites, the bundle budget and screenshot regeneration run as a background checkpoint every few rounds
and before any push, not per round.
