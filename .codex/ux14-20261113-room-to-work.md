# UX14 — room to work

READ FIRST: `AGENTS.md`, `PLAN.md` (Open work, UX10–UX13 entries), `.codex/ux13-20261113-pro-that-fits.md`, and the
Architecture section for your surface.

Owner direction, 2026-11-13: keep running whole-app improvement rounds, with small checks. This round gives the work
its room back on the three surfaces not yet visited — the Pro Layers panel, the phone editor and the Project Hub —
and repairs two things the survey found broken.

## Why (measured in the running app, fresh storage; the survey's files and 62 screenshots are in the session scratchpad under `ux14-survey/`)

- **Ask did not make "Make it warmer".** On a single-layer PNG with no engine, Ask answered "This request includes a
  change this workflow cannot make yet.", applied nothing and left the words in the box. **Warmer** is one of Ask's
  five starting points, and Ask's own description lists warmth among what it does on the device.
- **Pro Layers has 268 px of fixed chrome** before its first row and after its last: group header "STACK, HISTORY &
  COLOR" 28, panel header "Layers 7" 36, padding 8, blend and opacity 45, a name-lock-Clip row 37 (the selected
  layer's name, also shown in its row and in the Inspector), Find Layers 28, Layer Tools 34, gaps 14, footer 38. At
  1280×720 the list gets about 102 px: one whole 53 px row of seven.
- **Phone editor (375×812):** 32 of 44 visible controls are under 44 px (the eye, rename and opacity thumb are
  24×24); the view bar overflows (491 px of content in 297) and so does it on a tablet (471 in 398); the Next strip
  overlaps the tool rail; the panel drawer and its button are called "Inspector" although the drawer holds Layers,
  Inspector, History and Color, and the button covers the ruler and the opening toast; nine menus sit in a 129 px
  window behind 24 px scroll arrows.
- **Project Hub:** a full-width 37 px row holds one 32×28 icon; the search placeholder is cut off ("Search projects
  and re"); the open action has four names (Open File, Open, Open File…, Pick File…); the Continue editing strip
  shows two identical chips when a document is open twice; on a project's page the first document starts at y 545 of
  720 under nine colour dots, six action buttons, a 1206×44 **Continue This Project** bar, a filter, a count line, a
  sort row and a **Select Documents** bar (47 controls); a recovery review dialog opens over a hub that also shows a
  **Review Recovery Checkpoints** button.
- **Bundle:** install-precached JavaScript is 1461.81 kB against a 1460.00 kB budget after four rounds.

## Lanes

| Lane | Surface | Owns |
| --- | --- | --- |
| **A** | Ask's on-device warmth request | `src/lib/automation/**` and `src/ui/automation/agentRun/creative/**` files the defect lives in — find it first |
| **B** | Pro Layers chrome | `src/ui/panels/LayersPanel.tsx` and its helper files; the group-header rendering in `src/ui/layout/PanelDock.tsx` |
| **C** | Phone and tablet editor | `src/ui/canvas/overlay/**` (view bar, corner seats, Next strip seat), the narrow drawer and its launcher (find them; not `PanelDock.tsx`'s group headers), touch sizing of layer-row controls via existing coarse-pointer rules |
| **D** | Project Hub | `src/ui/hub/**`, `src/ui/projects/**` (not the image-size and marketplace dialogs) |
| **E** | Bundle diet | deletions only, anywhere outside lanes A–D's files |

### A — "Make it warmer" works

1. Establish the truth before fixing: reproduce on `main`, then at the commit before these rounds (`04cf9a9dc`) in a
   throwaway worktree. Report whether this is a regression from ASK6/UX10 (which changed how Ask routes and answers a
   refusal) or older, with the commit that introduced it if it is recent.
2. A request the on-device route serves ("Make it warmer", "Brighter", each of the five starting points, and their
   plain-language variants the router already recognises) produces its draft on a single-layer photo with no engine
   connected. Unit tests for each starting point; one browser check of "Make it warmer" on a single-layer image.
3. If the router is right to refuse some phrasing, the refusal names what it can do instead in one sentence. No
   change to what requires an engine or to ADR 0097.

### B — Pro Layers gets its rows

1. The dock's group label does not cost its own 28 px row: it becomes part of the divider or handle, or the group's
   first panel header carries it (accessible names for the groups are kept).
2. The name-lock-Clip row goes: lock and **Clip** move into the blend-and-opacity row as compact controls with the
   same accessible names; the selected layer's name is not repeated above the list (rename stays where it is on the
   row and in the Inspector).
3. Target: at 1280×720 in Pro the list shows at least two whole rows more than today (one today), and at 1440×900
   at least five; Essentials gains the same rows from item 2. Measure both workspaces; do not shrink a control below
   the existing floors.

### C — Phone and tablet editor

1. Layer-row controls (eye, rename, the opacity thumb) and the editor's other 24 px controls meet 44 px on a coarse
   pointer through the existing coarse-pointer mechanism; fine-pointer sizes do not change.
2. The view bar never overflows its container at 375 or 768 px: it keeps zoom out, the zoom value, zoom in and Fit,
   and moves the rest into its existing overflow or a **More** control.
3. The Next strip and the tool rail do not intersect at 375 px; the drawer launcher does not cover the ruler or a
   toast; no pair among the floating controls intersects at 375×812 or 768×1024.
4. The drawer and its launcher are named for what they hold ("Panels"), with the tabs unchanged.
5. The phone menu bar is out of scope this round; report what you would do.

### D — Project Hub

1. The one-icon row goes; **Find an open document** joins the header beside the search field. The search
   placeholder fits ("Search").
2. The open action has one name on every hub surface (**Open File**; the trailing ellipsis only where a dialog
   follows).
3. The Continue editing strip shows each open document once, and tells two tabs of one document apart if both exist.
4. On a project's page the first document row starts no lower than y 330 at 1280×720: colour label, rename, delete
   and the secondary actions move into one **Project options** menu; **Continue This Project** becomes a normal
   primary button in the title row; filter, count and sort share one row; **Select Documents** appears as a button in
   that row. Every action keeps its accessible name.
5. While the recovery review dialog is open, the hub's own **Review Recovery Checkpoints** button is not shown.

### E — Bundle diet

1. Find source modules that no shipped entry point can reach: modules imported only by test files (the unmounted
   component deleted in UX10 was one), exports of shipped modules read only by tests where the module is otherwise
   side-effect free, and assets nothing references. Build the module graph from the real entry points (including
   lazy imports and string-built paths) with the TypeScript compiler API; a reference count is a candidate
   generator, not proof.
2. Delete what is provably unreachable, with its tests and its documentation mentions, largest first, until
   install-precached JavaScript is at or below 1459.0 kB on two consecutive production builds under Node 24.20.0, or
   you run out. Never delete something kept deliberately (an ADR or a contract test names it): list it instead.
3. If the target is not reached, report the exact numbers and the next-largest candidates; do not change a budget
   constant.

## Constraints for every lane

1. Lanes B–D: presentation only — no change to commands, command ids, test ids, persisted records or what a control
   does. Lane A fixes behaviour that is supposed to exist; it adds none. Lane E deletes only.
2. Work only in your worktree (outside the repo folder; `pwd` first). Never run `git stash`. Do not edit `PLAN.md`,
   `.codex/**`, the census baseline, `scripts/check-bundle-budget.ts` or
   `scripts/featureProjects/workingSet/editor-source.json`.
3. Each lane proves its own surface: measure in a real browser on a private Vite server in your port band (stop it
   when done); repair and run the `tests/e2e/**` files that pin ONLY your surface; list shared files with the exact
   change needed instead of editing them. No full suites, no census, no gate.
4. Bundle: the tree is 1.81 kB over on install-precache. Lanes A–D end at or below their starting size (delete what
   you orphan; no new dependency or icon set) and say how they know.
5. Do not delete an `eslint-disable` comment or weaken a test. Spec-then-falsify: where the code disagrees, build
   what is true and report the deviation with file:line.
6. Commit on your lane branch with explicit paths after `npm run verify:quick` is green.

## Report (each lane)

Commits; what changed per item; deviations with file:line; measured before and after; spec files repaired and run,
and shared ones left with the change needed; what was deleted; anything left undone.

## Integration (orchestrator) — small by design

Merge; typecheck, lint and the unit folders touched; the shared-file spec changes the lanes list; one look at each
changed surface; the bundle budget (this round only, because it is over); re-pin; PLAN entry.
