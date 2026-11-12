# ASK3 — the engine's result shown on the photo

Owner direction, 2026-11-12: a finished engine task shows its result as a small preview in the side panel. Show it
where the person is looking — over the photo — with the three things they can do.

## Rule

Presentation only. The layer is a DOM overlay inside the canvas area; it draws nothing into the document, the
renderer or history, and adds no canvas port. What is under it is the live, unchanged document, so "before" is the
real photo and "after" is the result image clipped by a slider. Keeping still goes through the existing Keep path
and its existing conditions.

## Behaviour

- Shown while a task holds a selected result in a result phase (`ready`, `partial`) and the result's source is the
  open document at the size it was captured. Hidden otherwise, and never after Keep.
- The result image is positioned by the editor viewport (`pan + document × zoom`) and follows pan and zoom. A range
  slider reveals result (right) against photo (left); it starts in the middle.
- One card at the bottom of the canvas area: the plain delivery headline, **Keep** (the action bar's own label and
  conditions), **Try Again** and **Discard**.
- **Try Again** opens reason chips — edges look rough, colour is off, too strong, too subtle, changed something it
  should not have — plus the panel's own correction box. A chip sends that sentence as a direction to the running
  task, exactly as typing it and choosing Send would.
- **Discard** hides the layer for that result and stops the task. The result stays in the panel's list.
- The side panel keeps its own compare view; nothing is removed.

## Not in this slice

Showing attempts on the canvas while the task runs, a canvas preview after reload, and any change to how Keep
publishes.

## Proof

Unit tests for placement from the viewport, the slider, Keep/Try Again/Discard wiring, the reason chips, and the
conditions that hide it. No live task has been run through it.
