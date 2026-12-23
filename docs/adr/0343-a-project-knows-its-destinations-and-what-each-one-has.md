# ADR 0343 — A project knows its destinations, and what each one has

Status: accepted (number at landing)

## Context

An export was one event for a whole project. The delivery ledger answered "changed since the last export" for the
project, not for the web shop or the marketplace, and the person set size, shape and names again for each place.

## Decision

- A **destination** belongs to a project: a name and a recipe (shape, format, quality, background, file name pattern,
  file-size limit). Starting points are named for their use and state no site's rules.
- A **ledger row** per destination and photo holds the version exported and a fingerprint of the recipe. A photo is
  *changed* when either differs from now. The version is the saved document's own id, so putting that version back makes
  the photo up to date again. The version count is not part of the key, because an undo adds to it.
- A row is written only for files known to be out: in a folder as each destination ends, in a ZIP once the archive is
  saved, as downloads once the run completes. A crash writes nothing, so the ledger can only ask for a file again.
- Destinations export through the project's existing export: one review, or several parts in the shape a several-preset
  export already has, where each part may take its own photos. Folder, ZIP, receipts and conflict choices are unchanged.
- Export settings gain an optional exact canvas and background color. Neither is offered by the Export Photos dialog, and
  settings without them produce the same bytes as before.
- Rows live in their own database, `gimpshop-project-deliveries`, read one by one: an unreadable or newer row is skipped.
  They go with the project, and with an erase of the local workspace: that erase keeps only saved projects, and already
  takes export presets, the project's last-export record and other typed settings kept beside a project. Its dialog names them.

## Consequences

- Photos with a result nobody has kept stay out, as they do elsewhere. Rejected photos start left out.
  **Amended 2026-12-22** (draft-mb-er-originals): such a photo is `held`, not "to export"; Use the Original goes out, and
  Leave Out never does, whatever the destination's own choice says.
- A linked file another app saved over reads as changed when its own time is later than the export's start. The browser
  must already allow reading it: a file waiting for permission, or one in a desktop folder grant (which gives no time),
  still reads as it was exported.
- The report of a run is kept in memory only; saving it is the person's own action.
