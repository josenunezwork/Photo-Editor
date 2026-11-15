# 0130 — Page Inactive Photo Sources Locally for Ask Sets

## Status

Accepted, decided by the planning session under the owner's delegation.

## Decision

Amend ADR 0114's residency limitation: entering Apply to Other Photos enables local resource paging for
that editor session. Inactive layer sources and masks move to private IndexedDB scratch pages using the
engine's existing exact raster History tiles in strips of at most 4 MiB. A completed write precedes texture release. A failed write
retains the source and its memory charge. Activating a tab loads its sources before publishing the document;
preview and recovery visits release them again before processing another inactive photo.

The visible photo and one photo being processed may have full-size source textures. Each finished photo
retains its document graph and the existing History commands, including any pre-existing History-owned
backup textures. Applying the look adds one adjustment layer and one ordinary document History command;
no flattened result or additional full-size pixel Undo copy is created. Effect caches for paged layers are
invalidated. Selection arrays, embedded assets, profiles and History allocations keep their existing charges.

The 512 MiB per-tab and 1 GiB session admission limits remain unchanged. Their retained-memory estimates
exclude source/mask textures and invalidated effect caches that have actually been released to local scratch
storage. Native Blobs hold the exact strip payloads. These estimates do not measure browser RSS, graphics-driver overhead,
the existing context-recovery checkpoint, bounded float32 strip readback buffers or
IndexedDB disk use. The existing 24-tab usability cap remains in force. Storage failure can still prevent a
large set from opening; it must not discard a photo to make room.

Stop prevents further look publication, including after an awaited activation. Finished photos remain
independently undoable, untouched photos remain unchanged, progress names the photo being processed, and
the final summary lists skipped photos and their reasons. Nothing is exported or sent to a provider.

Scratch pages are removed after successful hydration, when their owning resource is disposed, or when the
page leaves permanently. They are transient working storage, separate from the existing tiled crash-recovery
format. The default raw snapshot refuses while cold pages exist. Context recovery explicitly pairs a
resident checkpoint with the matching cold-source registry, transferring its ownership to the replacement
renderer without decoding the set. Capture waits for a completed resource visit and retries failed releases.
A changed residency signature refuses an incomplete restore, including when paging has only just started. The ordinary
per-tab recovery writer visits paged photos sequentially.
