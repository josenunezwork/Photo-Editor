# ADR draft — A broken dialog fails inside its own frame, not as the whole editor

Status: draft (lane fx-recovery, 2026-12-07). Decided by the lane under the delegated product rule.

## Context

`LazySurfaceBoundary` kept one failure class at its seat: a lazily loaded surface whose script could not
be downloaded. Any other throw from inside the surface was rethrown on purpose, so that
`AppErrorBoundary` owned every rendering defect. In the running app that meant one dialog with a defect
(reproduced with Export) replaced the whole editor, open photos included, with "Something went wrong",
and the only way on was a reload that drops Undo history.

## Decision

A surface that can be closed keeps its own rendering defects. It shows the surface's name, one sentence
(what happened, that the work is still open, what to do) and one action, Close. Closing clears the
failure, so the next open renders the surface again. The defect is recorded in the local diagnostic
log as before.

What still reaches `AppErrorBoundary`: a defect in a surface with no Close (toolbar, tool options, tab
strip, status bar, panel dock) and anything outside a lazy surface. The person cannot work without
those, so the honest message there is still the application one.

Reload is not offered on a kept defect: the editor behind the dialog is working, and a reload costs more
than the dialog is worth.

## Consequences

A dialog that threw after starting a preview or session may leave that state behind until it is opened
again or the tab is reloaded. Nothing a dialog does while rendering writes History, so the document
itself is not at risk from being kept open.
