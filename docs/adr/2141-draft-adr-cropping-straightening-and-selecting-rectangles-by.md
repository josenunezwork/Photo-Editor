# ADR 2141 — Draft ADR: cropping, straightening and selecting rectangles by numbers

Date: 2026-12-26. Status: accepted; decided in lane `neon133` on the owner's order that cropping, straightening and selecting by numbers are `reversible-edit`.

## Decision

A program running commands on the open photo may now call `editor.image.crop-to-shape`, `editor.image.crop-to-box`, `editor.image.rotate-by-angle` and `editor.select.rectangle` as `reversible-edit` (no confirmation prompt), matching `editor.image.canvas-size`.

- **Limits.** Every parameter is declared in `commandValues/canvas.ts` or `commandValues/sel.ts`, bounded and never clamped: out-of-range numbers, unknown keys, missing fields, boxes outside the photo's dimensions, 0° angles, and empty subtraction/intersection selections are refused in plain words with nothing changed.
- **Why one Undo is enough.** All four commit through the same checked History transactions as the interactive tools (`executeManualDocumentGeometry` for crop/rotate and `applySelection` for rectangle selection). Every run is one History step that retains exact source resources and restores the exact prior pixels, dimensions, layers and selection on one Undo.
- **Unchanged.** `editor.image.crop-to-selection` stays `destructive` and requires confirmation. The nine `editor.tool-options.crop.*` preview commands stay `view` for people and tell callers that nothing is cut yet. No file leaves the device, no paid call is made, and Agent Run's typed provider tool surface (`AGENT_TOOL_NAMES`) gains no new authority (`reviewed-local`).
