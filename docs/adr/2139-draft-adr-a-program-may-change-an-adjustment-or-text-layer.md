# ADR 2139 — Draft ADR: a program may change an adjustment or text layer that is already there

Date: 2026-12-26. Status: accepted; decided in lane `neon134` on the owner's order that programs edit steps already on the photo.

## Context

A program could add adjustments and text layers through commands, but could not dial back an adjustment's strength, remove a specific adjustment, or change the words and basic style of an existing text layer.

## Decision

Three `reversible-edit` commands join the Layer catalog, each running headlessly when given valid bounded parameters:

- `editor.layer.set-adjustment-strength`: `number` (whole 1–1000, 1 is the newest adjustment on the active layer) and `percent` (whole 0–100), updating the adjustment node's `opacity`.
- `editor.layer.remove-adjustment`: `number` (whole 1–1000, 1 is the newest adjustment on the active layer), removing that node from the active layer.
- `editor.layer.change-text`: required `text` (using `vallayer`'s `text` value, up to 1024 characters, multiline allowed, no hidden control/bidi characters) and optional `size` (6–2000), `color` (`#rrggbb`), and `alignment` (`left | center | right | justify`), applied via `setTextContent`.

**Limits and what still may not happen.** Every parameter is validated without clamping; optional fields are checked identically when supplied. Locked layers, layers inside locked groups, unavailable or unknown adjustments (for strength changes), and edits while an on-canvas text draft is still open are refused. Text layers with per-run styling (or per-paragraph alignment when changing alignment) are refused so mixed formatting is never silently overwritten. Nothing leaves the device, no confirmation prompt is bypassed, and no file, path, or script authority is added.

## Consequences

Every run is one step in History with a `sideEffect: 'document'` receipt, and one Undo restores the prior adjustment stack or text layer cleanly.
