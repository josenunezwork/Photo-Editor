# ADR 0149 — Core project-grid interaction is installed

Status: Accepted — decided by the planning session under the owner's delegation.

## Decision

The install-precache fence moves from 1,515 kB to 1,520 kB gzip (measured 1,517.3 kB on Node 24.20.0). Entry, boot,
Agent Run and on-demand fences are unchanged.

## Reason

The growth is ordinary project-grid interaction in the installed Project Detail screen: Shift-click and Shift+Arrow
range selection with Cmd/Ctrl-click toggling, keyboard browsing that keeps working while Quick Look is open, and the
check that shows "Edited" and an original-or-edited export choice only when a real original file was kept. A person
uses these whenever they open a project, including offline, so they belong with the screen rather than behind a
first-use fetch. The optional review and export dialogs already load on first use (ADR 0148).

## Consequences

The ADR 0145 rule stands: dormant or optional code never joins boot or install precache to fit a raised fence.

## Amendment (2026-11-17)

The fence moves to 1,525 kB gzip (measured 1,521.4 kB). The growth is again core project work a person uses on every
visit, offline included: the sticky selection bar with Select Shown, a visible Add Photos in a populated project,
Cull keys queued in order while a mark saves, job outcomes that count skipped and needs-a-check photos, and the
read-only Original in Versions after a first edit. Decided by the planning session under the owner's delegation.
