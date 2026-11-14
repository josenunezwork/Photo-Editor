# ASK3 — the engine's result shown on the photo

Owner direction, 2026-11-12: a finished engine task shows its result as a small preview in the side panel. Show it
where the person is looking — over the photo — with the three things they can do.

## Rule

Presentation only. The layer is a DOM overlay inside the canvas area; it draws nothing into the document, the
renderer or history, and adds no canvas port. What is under it is the live, unchanged document, so "before" is the
real photo and "after" is the result image clipped by a slider. Keeping still goes through the existing Keep path
and the browser integrity conditions. [ADR 0107](../docs/adr/0107-engine-result-is-keepable-on-arrival.md) makes model review advice, with one Keep gesture cancelling ongoing work before checked publication.

## Behaviour

- Shown as soon as a task holds a selected result, including while checking or held, and the result's source is the
  open document at the size it was captured. Hidden otherwise, and never after Keep.
- The result image is positioned by the editor viewport (`pan + document × zoom`) and follows pan and zoom. A range
  slider appears only through Compare and starts at the edge; Before temporarily reveals the original.
- One compact bar at the top of the canvas area: **Before**, **Compare**, **Keep This Result**, **Try Again** and **Discard**.
  While checking, Keep is enabled and the line says **Checking it — you can keep it now**. After review, one **Checked:**
  advice line preserves the model’s concern without disabling Keep. Browser integrity failures still block publication.
- **Try Again** opens reason chips — edges look rough, colour is off, too strong, too subtle, changed something it
  should not have — plus the panel's own correction box. A chip sends that sentence as a direction to the running
  task, exactly as typing it and choosing Send would.
- **Discard** hides the layer for that result and stops the task. The result stays in the panel's list.
- The side panel keeps its own compare view; nothing is removed.

## Not in this slice

A canvas preview after reload. The checked publication machinery and one-command Undo remain unchanged.

## Proof

Unit tests for placement from the viewport, the slider, Keep/Try Again/Discard wiring, the reason chips, and the
conditions that hide it. The fake-worker engine journeys cover Keep before review and after acceptance or a concern, with one native History command and Undo. No live provider call qualifies image quality.
