# ADR 2187 — Draft ADR: The start page stands beside the canvas, and the canvas loads after the first picture

Status: accepted (lane u5-bootsplit, 2026-12-28), decided by the lane under the owner's delegation, after the study u5-qboot.

## Context

The start page was drawn by `CanvasView`, so nobody could press anything before all of the canvas's code had come: 946.6 kB
of 950 kB allowed. Every wave stalled on that limit.

## Decision

- `EditorStage` draws the start page. It loads the canvas by `import()` right after the first frame, on every visit, and the
  canvas then stays mounted for the visit as before.
- What a person does before the canvas has come waits and then runs there, in order: `earlyCanvasActions` stands in for the
  canvas's actions. A file window opens during the press itself, because a browser allows it only then. Drops and pastes are
  taken too. An action whose answer is read at once says "nothing open"; the compiler asks for that answer for each new one.
- Not later than before: the error page and log, Retry, the update check, the recovery notice, its window and its writer,
  the closing warning, the refusals when storage is full, and the net for lost graphics.
- Code fetched ahead of its first use (the editor's bars, the dialogs, the automation bridge) waits until the canvas has
  come, as it did when the canvas was part of the start: otherwise it takes the line and the processor from the first photo.
- The canvas's own sources travel in one file, `canvas-core`, found by the import graph: `CanvasView` imports them, and
  nothing else the start can reach does. A source that recovery or the project page reads too stays out of it.
- The start limit falls from `950 kB` to `655 kB`, the new size and 10 kB, so the room stays won.

## What may now happen, and what may not

- If the canvas's file cannot be fetched, the start page works on and says nothing until somebody needs the canvas; then it
  says so and offers Try Again. What was asked for waits meanwhile. The file is tried again when the connection returns.
- A browser client never meets an automation bridge without a canvas that can answer it.
- `EditorStage` and the start page may not import from the canvas's own files except by `import()`.
