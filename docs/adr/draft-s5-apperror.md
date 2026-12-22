# ADR draft — A broken part of the editor fails in its own place, not as the whole app

Status: draft (lane s5-apperror, 2026-12-21). Decided by the lane under the delegated product rule.
Amends ADR 0227.

## Context

ADR 0227 kept a rendering defect inside a surface only when that surface had a Close. The menu bar, tool
options, toolbar, tab strip, status bar, Ask, the Projects pages and the small overlays had none, so a
defect in any of them still replaced the editor and every open photo, and the way on was a reload that drops
Undo history. Its reason was that a person cannot work without those surfaces. They can: the canvas, the
shortcuts and the other bars still work, and Try Again usually brings the broken one back.

## Decision

Every one of those surfaces keeps its own defect. The notice says what stopped, that the open work is
unchanged, and gives one action: Close where there is one, otherwise Try Again. If a bar or a whole page
breaks a second time, the notice writes a recovery copy and offers Reload, using the same wording and the
same refusal to call unsaved work safe as a failed download.

The Menu Bar owns the editor's keymap. While its notice shows, a stand-in keeps the shortcuts working, Save and
Undo included; only the keys that open one of the Menu Bar's dialogs do nothing.

The five editing-chrome surfaces arrive in one file, so when that file is missing they show one notice and
retry together.

Two things still reach `AppErrorBoundary` on purpose:

- **The canvas.** It owns the live pixels and the recovery writer. Mounting it again without those pixels
  could write an empty document over a good recovery copy.
- **The automation root.** It owns document isolation. If it broke while a photo was isolated, the editor
  would stay blocked with nothing left to unblock it.

## Consequences

Ask loses a result that was not kept if it breaks; its notice says so. Nothing is sent again by Try Again: it
draws the surface afresh and starts no run.
