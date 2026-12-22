# ADR 0326 — Draft ADR: project templates keep references, and the Projects list keeps its view

Decided by: the project-templates lane (product and design decisions are delegated), 2026-12-22.

## Context

A person who shoots new products every month set each project up again by hand, and the Projects page showed sixty
projects only as tiles to scroll through. ADR 0194 keeps how a list is browsed for the session only.

## Decision

- A template holds a project's setup: which saved looks it used, its brand kit, Instructions for Ask, photo grid, color
  label and export presets. It holds no photo, thumbnail, file name or folder.
- A look, a brand kit and an export preset are named by reference. When one is gone, the template says so by name and
  the rest still works. A template never brings back something the person deleted.
- A new project from a template does not run a look. It offers the look, and the person tries it on samples first.
- Notes, filters, the watched folder and scheduled runs are left out. A watched folder is one granted folder, so a copy
  would have two projects taking the same files. A scheduled run is one moment in time. A filter would hide new photos.
- Ready-made templates set only the grid and Instructions for Ask, and the picker shows the instruction before it is used.
- Tiles or list, and pinned projects, are now remembered on this device. This narrows ADR 0194 for the Projects list
  only: they are choices about the list, not a place in it. Find, filters and selection stay with the session.
- Templates, pins and the view are in no backup or export.

## Consequences

Four new keys on this device: `gimpshop.projectTemplates.v1`, `gimpshop.projectPins.v1`, `gimpshop.projectsView.v1` and
`gimpshop.projectStart.v1:<project>`. Older versions ignore them. Deleting a project for good removes its pin and its
start record.
