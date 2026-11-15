# ADR 0111 — Ask Gives the Photo the Stage

Status: Accepted

Decided by the planning session under the owner's delegation.

## Decision

At desktop widths where Ask and the dock share a row, opening Ask seats the dock
as a narrow rail with Layers, Inspector, History and Color actions in Essentials
and Pro. Opening a panel expands the dock for that Ask session. Closing Ask
restores the ordinary dock. Folding never changes its width, active panel,
collapsed panels or stored layout; the temporary expanded choice lives in memory.
This supersedes the full-dock entry layout of the shared row.

Ask's open and close transitions refit the photo after measuring the new stage.
Ordinary document edits and panel choices do not trigger that fit. The existing
fit-insets behavior for a draft remains independent.

While Ask is visible, the contextual action strip steps aside. In the desktop
shared row, zoom, notifications and Jobs use one bottom row inside the canvas;
Jobs retains its accessible name and visible status badge. Reduced motion uses
the existing global motion rules. Ask's composer and return-focus handoff remain
owned by the existing workspace shell.

## Consequences

The saved dock preference and persisted formats are unchanged. No document,
History, upload, provider, cost or automation authority changes. Below the shared
row breakpoint, the existing sheet and manual-panel escape remain in use.
