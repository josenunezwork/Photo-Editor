# 0130 — One-Click Local Subject and Background Selection

## Status

Accepted, decided by the planning session under the owner's delegation.

## Context

Select > Subject and Select > Background open a second review workflow and refuse ordinary large photographs,
although the editor already computes and caches subject cutouts for Ask under ADR 0129.

## Decision

The existing Subject and Background command ids directly apply a normal selection after the person's invocation.
They share ADR 0129's renderer-scoped visual-version cache, local inference, fallback and full-size edge refinement.
The selection tools expose the same actions, including their current combine mode and Shift/Alt modifiers.
Sky retains its existing review workflow. No provider or image engine participates.

Command invocation is the explicit action accepting this selection, as with Select All or Color Range. Inference
publishes nothing until the source is checked again; a changed document, active edit, disposal or absent subject
leaves selection and History unchanged. Success creates one ordinary selection History command with exact Undo.
The closed run-editor-command automation transport can invoke these existing ids without opening UI.

## Consequences

Large photos use bounded working inference followed by full-resolution refinement. Selection commands do not need
Ask open. Local model assets still load on first use; cold and warm latency and edge quality require measurement
on real photographs, rather than being implied by the shared cache or the model's presence.

The ordinary selection coordinator stays in the existing segmentation first-use chunk. The shared preparation
cache stays with the existing marketplace cutout chunk, outside the Agent aggregate, and retains a single module
instance for Ask and the editor. These explicit source assignments prevent Rollup from promoting the shared
coordinator into install-precached assets through its cross-workspace imports. No bundle limit increases.

Repeated selections also reuse immutable normalized coverage while History retains it (weak references, the current
visual version only). Marching ants retain at most four recent mask/view boundary results, keyed by coverage plane,
dimensions, bounds, viewport, overlay size and appearance; mask references are weak. Selecting again still creates
one independent History command, while these caches avoid converting and rescanning the same full-size plane.
