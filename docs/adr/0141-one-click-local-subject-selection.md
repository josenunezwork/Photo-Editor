# 0141 — One-Click Local Subject and Background Selection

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
cache and inference helpers stay in the existing segmentation chunk, outside the Agent aggregate, and retain a single module
instance for Ask and the editor. These explicit source assignments prevent Rollup from promoting the shared
coordinator into install-precached assets through its cross-workspace imports. No bundle limit increases.

Repeated selections also reuse immutable normalized coverage while History retains it (weak references, the current
visual version only). Marching ants retain at most four recent mask/view boundary results, keyed by coverage plane,
dimensions, bounds, viewport, overlay size and appearance; mask references are weak. Selecting again still creates
one independent History command, while these caches avoid converting and rescanning the same full-size plane.

The working-grid arithmetic and visual photo key are UI-neutral leaves shared through the existing segmentation chunk.
The ordinary editor does not import Ask's source classifier, planner or selection-context adapter. Existing Ask
exports delegate to these leaves, preserving their public symbols and the exact key grammar. Cached masks match
visual key, renderer and dimensions across source-tier labels; each caller still enforces its own source admission
before consulting the cache. In particular, Ask's unsupported-tier, opacity and local-route gates are unchanged.

## Verification and limits

On a 24.4 MP photograph in the built standalone artifact, a new document version with the local model ready takes
474–493 ms, including a fresh inference and full-size GPU refinement. The first complement takes 124–131 ms; subsequent
Subject and Background commands take 9–11 ms. These are completed command receipts, not scheduled work. No Agent
bundle is requested by the ordinary GPU path. The first-ever model asset load and compilation remains slower:
1.00–2.60 seconds in measured runs. The 700 ms target is therefore met for this per-photo cache miss, not first use.

Ten local real photographs at 12–45.4 MP are inspected at fit and, for selections, at 100%. Seven produce selections,
two have no admitted subject, and a transparent product image is unsupported by the existing opaque-source cutout.
The worst semantic edge cuts inside a headwrap; a studio product selection includes a broad cast shadow. Full-size
refinement preserves the shared algorithm's limitations rather than proving these masks good. A broader foreground
model and first-ever model readiness remain unqualified.

The browser spec exercises menu and search invocation, both options-bar actions, modifiers, invert and exact
selection-reference Undo at both desktop widths; feather, stored selections and masks also run at 1440 × 900.
A real 45.4 MP photo also produces one selection History step and restores the original document/selection on Undo. A deliberately disabled current-source guard
makes the stale-publication test fail; restoring it returns the scoped tests to green. Bundle ceilings are unchanged.
