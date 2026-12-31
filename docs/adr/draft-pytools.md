# ADR draft — A program at the Python desk may call more of the app's own tools

Decided by the lead, 31 December 2026; the form of the calls was decided by the lane that built them.
Off: as with the desk itself, no part of the app starts it.

**What may now happen.**
- Whoever opens the desk may bring tools beside `find` and `cutout`, in a closed table (`DeskTools.more`, `desktop/scripts/pydesk/deskToolsPort.ts`). A cell reaches one only by its own name. Each tool reads the
  values and counts the pictures itself, and says how large each part of its answer is.

**What still may not happen.**
- A name that is not in the table, other values, another number of pictures, or an answer of another size is refused. The print of every picture is counted again by the app, as before.
