# MAGIC2 — asking, wherever you are

READ FIRST: `AGENTS.md`, `PLAN.md` (Open work), `.codex/magic1-20261113-the-photo-answers.md` (its "What does not
change" binds this round too), `.codex/cp1-ask-experience.md`, and the Architecture section for your surface. Lanes
that add or re-key an editor command also read `docs/agents/spec-authoring.md` §4 and
`docs/agents/automation-contracts.md`.

Owner direction, 2026-11-13: make the AI side feel magical; "the best feeling editor that integrates AI amazingly";
desktop; move fast and in parallel. MAGIC1 is rebuilding Ask's own panel and the engine path. This round is the
editor around it: **the way Ask behaves — a draft on the photo at once, steer with more and less, nothing changes
until Keep, Undo right there — should be how the rest of the editor behaves, and asking should be offered where a
person already is.**

## Why (a survey of every AI or assistant-like surface in the running app, 1440×900; its notes and screenshots are in the session scratchpad under `magic2-survey/`)

- **The contextual Next strip never mentions Ask and does not react to what you just did.** It is a fixed rule table
  (`src/lib/shell/contextualCommands.ts`), shown only in Essentials. It offers Auto Contrast again right after you ran
  it, offers Content-Aware Fill on Select All (which then fails with a toast), applies its suggestions at once with no
  preview, and sits beside an unkept Ask draft offering "Auto Contrast | Apply Vivid Look | Save Project".
- **Instant operations are silent.** Image > Auto Contrast, Auto Levels, Auto Color and Auto White Balance, and
  filters such as Gaussian Blur, apply at default values in two or three clicks with no preview, no message and no
  way to say "less" except finding the new effect in the Inspector.
- **Search Commands half-knows Ask.** Typing "make it warmer" offers "Continue in Ask… Draft only · Enter to draft in
  Ask" and one more click. Typing "remove the background" offers only Ask, which cannot do it on the device, and hides
  Select > Background and Remove Background. "marketplace" finds nothing.
- **Ask replaces the whole dock.** With Ask open you cannot see Layers; **Show Editor Panels** hides Ask. At 1440 px
  there is room for both.
- Two larger findings wait for MAGIC1's lanes to land because they share files: with an active selection Ask's own
  starting points are refused (the header still says "This Photo"), and layered documents are refused with a
  Flatten offer that loses editable text.

## Lanes (parallel; none touches `src/ui/automation/agentRun/creative/**`, `src/lib/automation/agent/creativePartner/**`, `src/automationRuntime/**` or the engine worker, which MAGIC1 lanes own right now)

| Lane | Work | Owns |
| --- | --- | --- |
| **N — Next strip** | below | `src/lib/shell/contextualCommands.ts`, `src/lib/shell/contextualActionBar.ts`, `src/ui/canvas/overlay/ContextualActionBar.tsx` and its tests |
| **I — instant operations** | below | a new `src/ui/canvas/overlay/` component for the pill, the shell helper that tracks the last applied effect, and the lines the auto and filter commands need to announce what they added |
| **P — Search Commands** | below | `src/ui/layout/CommandPalette.tsx`, the palette's ranking and alias helpers under `src/lib/shell/`, command keywords |
| **W — Ask beside the panels** | below | `src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx`, `src/lib/shell/agentWorkspaceLayout.ts`, the shell lines in `src/ui/layout/AppShell.tsx` that seat them |

### N — a Next strip that pays attention

1. **It reacts.** A suggestion that was just run is not offered again while its effect is the newest change; in its
   place the strip offers what follows naturally (after an auto correction or a look: **More**, **Less**, **Undo**,
   acting on that effect's strength, if lane I's helper is present — otherwise omit them and report). A suggestion
   that would fail in the current state (Content-Aware Fill on a selection covering the whole canvas) is not offered.
2. **It previews.** Hovering a suggestion that changes the photo for 120 ms auditions it on the canvas and leaving
   restores, exactly as the Looks list does (reuse `previewLookPreset` or the mechanism the Looks hover uses; a
   suggestion that cannot be previewed safely simply does not preview). Click applies as today.
3. **It offers Ask.** The strip's last slot is **Ask…**, opening Ask with the current target (through the existing
   Ask entry, `openAskEntry`); with a selection active its label is **Ask About This Area…**. No new command id unless
   one is needed; if one is, record its parity tier.
4. **It steps aside.** While an Ask draft or an engine result is showing on the photo, the strip is not rendered
   (find the existing signal that hides it while Ask's canvas card is up — UX10 added one — and extend it; if the
   draft-showing state is only known inside Ask's files, report the exact signal you need).
5. The strip also appears in Pro if nothing forbids it (find why it is Essentials-only; if that is a recorded
   decision, leave it and say so).

### I — instant operations answer back

1. After Image > Auto Levels / Auto Color / Auto Contrast / Auto White Balance and after a filter or adjustment
   applied from a menu or the Next strip at default values, a small pill appears over the photo for that one new
   effect: its name, **Less** and **More** (stepping the effect's own strength or opacity through the existing effect
   controls — the Inspector has effect opacity and "Reset Strength"), **Undo** (the editor's undo of that one History
   command, offered only while it is the newest — follow `useInspectorEffectUndo`), and a way to open it in the
   Inspector. The pill leaves on the next unrelated edit, on Escape, or after the person moves on; it never blocks the
   canvas and never takes focus.
2. Each step of Less and More is one History command, or coalesces with the previous step if the editor's history
   already coalesces slider drags — do what dragging the effect's own slider does, and say which.
3. The pill's seat does not intersect the view bar, the Jobs and bell buttons, the Next strip or Ask's canvas card
   at 1440×900 and 1280×720 (measure); use `canvasCornerSeats.ts`'s existing seat mechanism.
4. Export a tiny helper other lanes can read ("the newest change is effect X on layer Y, and here is how to step
   it") so the Next strip can offer the same More / Less / Undo.

### P — Search Commands understands requests

1. A request the on-device planner can serve, typed into Search Commands ("make it warmer", "brighter", "more
   contrast"), shows as the first result with its plain reply line and drafts on the photo on Enter — one step, not
   "Continue in Ask" then another — by opening Ask with the request already sent (the existing route, with the send).
   Nothing is kept: the draft waits for Keep in Ask as always.
2. A phrase that names something the editor has a command for shows the command first and Ask second: "remove the
   background" → Select > Background and Remove Background…; "marketplace" → Make Marketplace-Ready Images; "straighten",
   "resize for", "select the subject", "blur the background". Add the aliases in the palette's keyword table; do not
   rename commands.
3. Make Marketplace-Ready Images is reachable from Search Commands and the File menu (it is Start-screen-only today);
   adding the menu item follows the command manifest rules (parity tier recorded, artifacts regenerated).
4. Each palette row that would change the photo says in a word whether it previews or applies ("Draft", "Applies").

### W — Ask beside the panels

1. At window widths of 1440 px and above, opening Ask does not replace the panel dock: Ask takes a column beside it
   (the canvas keeps at least 640 px; below that width, or when the canvas would be narrower, today's behaviour
   stays). **Show Editor Panels** becomes a toggle for the dock that leaves Ask open; the choice is remembered.
2. Ask's column is narrower when it shares the row (about 360 px, its content must not clip — measure the first
   screen, a draft, and the engine's send card) and resizable as today.
3. Nothing about Ask's content changes; this lane moves seats. The canvas-corner seats (view bar, Jobs, bell, Next
   strip, Ask's canvas card) stay clear of everything at 1440×900 and 1680×1050; the census's desktop tours must not
   gain an overlap.

## Constraints for every lane

1. Desktop first (1440×900 and 1280×720, fine pointer); existing narrow-layout specs keep passing.
2. Nothing changes the document without the person's own click on the thing that changes it; previews write no
   History. Command ids, persisted records and shortcuts do not change; a new command id records its parity tier.
3. Work only in your worktree (outside the repo folder; `pwd` first). Never run `git stash`. Commit early and per
   item. Do not edit `PLAN.md`, `.codex/**`, the census baseline, `scripts/check-bundle-budget.ts` or
   `scripts/featureProjects/workingSet/editor-source.json`.
4. Each lane proves its own work: unit tests both directions, mutation-audited guards; a real-browser measurement on
   a private Vite server in your port band (stop it when done); repair and run the `tests/e2e/**` files that pin only
   your surface; list shared files with the exact change needed. No full suites, no census, no gate.
5. Bundle: install-precache has about 0.6 kB of headroom. Add no dependency or icon set; reuse what exists; delete
   what you orphan; build and report the five budget numbers before and after. If your item cannot fit, say what it
   costs rather than trimming the feature silently.
6. Spec-then-falsify; if a written rule forbids an item as specified, stop on it, quote the rule, and build the
   nearest thing it allows.
7. Commit on your lane branch with explicit paths after `npm run verify:quick` is green.

## Report (each lane)

Commits; what changed per item with file:line; measured before and after (clicks, times, bounding boxes); the names
and contracts of anything another lane reads; deviations and any rule that stopped an item; spec files repaired and
run, shared ones left with the change needed; bundle numbers; what you did not verify.
