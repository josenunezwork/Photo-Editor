# ADR 2190 — Draft ADR — Destinations width sizing and persisted over-cap status

Status: draft (decided by lane xnlimits)

## Context

Two saved records in `gimpshop-project-deliveries` (ADR 0343) could not express real export needs:

1. `DestinationRecipe` with `shape: 'fit'` always constrained the longer side (`longEdge`), so a shop needing every
   photo to be 2000 px wide produced 1600 px-wide portrait files and `preflight` only flagged photos whose longer side
   was too small.
2. `DeliveryRow` recorded only that a photo was delivered, not whether it missed the destination's `maxFileKb` limit.
   After closing the export report or restarting the app, over-cap photos appeared simply as "Up to date".

## Decision

Both additions are additive optional fields on the existing `v: 1` records, with no database version bump:

- **`DestinationRecipe.fitBy?: 'long-edge' | 'width'`** (and matching `BatchExportSettings.fitBy?: 'width'`):
  - Absent means `'long-edge'`, so every previously saved destination keeps its exact behavior and `recipeFingerprint`.
  - Switching to `'width'` and back to `'long-edge'` stores `fitBy: 'long-edge'` (so `deliveryStore`'s merge does not
    retain a stale `'width'`), while `recipeFingerprint` hashes `'long-edge'` identically to absent so existing ledger
    rows stay current.
  - `parseRecipe` rejects any value other than `undefined`, `'long-edge'`, or `'width'`.
  - An older build ignores `fitBy` on read and preserves it on write through `deliveryStore`'s unknown-field merge.

- **`DeliveryRow.overCap?: true`**:
  - Stored only when `true` (exported despite missing the destination's `maxFileKb` limit). Absent when within limit or
    when no limit applies.
  - Carries no file names, folder names, or pixels, preserving ADR 0343's privacy invariant.
  - `parseDeliveryRow` rejects any value other than `undefined` or `true`.
  - An older build ignores `overCap` on read; re-exporting a photo within limit writes a new row without `overCap`.

## Consequences

- Existing destinations keep their exact fingerprints and ledger states without migration.
- The Destinations strip, overview table, and destination pane surface over-limit deliveries across sessions until
  those photos are re-exported within the limit or settings change.
