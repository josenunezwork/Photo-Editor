# ADR 2138 — Draft ADR: layer opacity, blend mode, placement and rotation commands

Date: 2026-12-26. Status: accepted; decided in lane `neon132`.

## Context

Programs could not set the active layer's opacity or blend mode, move and proportionally resize it by pixels, or rotate it to an angle other than 90° through the editor command surface.

## Decision

Four palette-only `reversible-edit` commands act on the chosen layer, each in one History step with a `document` receipt:

- `editor.layer.set-opacity`: `percent` (0 to 100) via `setLayerOpacity(id, percent / 100, { includeSelection: false })`.
- `editor.layer.set-blend-mode`: `mode` (one of `BLEND_MODES`) via `setLayerBlendMode(id, mode, false)`. Adjustment layers refuse; `pass-through` is admitted on groups only.
- `editor.layer.place-layer`: `x`, `y` (-1,000,000 to 1,000,000) and `width` (0 keeps size, positive up to 100,000 keeps proportions) via the Transform tool's sharp-scale and placement path.
- `editor.layer.turn-layer`: `degrees` (-180 to 180, clockwise from upright around the layer's middle) via `setLayerRotation`.

**Limits.** Only bounded scalars and closed mode names are accepted; invalid or out-of-range values are refused rather than clamped. Locked layers (or layers inside a locked group) refuse `place-layer` and `turn-layer` and name Unlock Layer. Nothing is sent, stored, or downloaded.

## Consequences

Each command is local, non-destructive, and one step in History, so one Undo restores the exact prior layer state and pixels.
