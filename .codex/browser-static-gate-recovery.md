# Browser static-gate recovery

Status: in progress. The browser-side diagnostic digest, feedback formatting,
and lint repairs are isolated from the worker-side gate work.

## Scope

Share the two diagnostic raster digest implementations while preserving their
independent domains, validation, opaque-pixel rule, byte encoding, and clearing
of temporary buffers. Format human-readable dimension feedback consistently.
Remove unused bindings and attach the preview-crop comment to its declaration.
No execution authority, verdict thresholds, or original image pixels change.

## Verification

Compare both public digest functions against frozen legacy implementations for
varied and maximum-size rasters. Check known hashes, domain separation, invalid
inputs and source preservation. Run focused pixel, quality evidence, controller,
and marketplace checker tests, followed by both typechecks and relevant lint and
static checks. Full builds, combined integration and UI qualification remain with
the coordinating checkout.
