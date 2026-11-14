# 0106 — A Draft Previews; Keep Applies at Full Size

## Status

Accepted 2026-11-14, decided by the planning session under the owner's delegation, after the owner asked for the
project's rules to be rewritten where they stand in the way of the best AI photo-editing experience. Implemented for on-device native drafts in the accompanying change. Model-origin release qualifications retain
their existing envelopes; native source identity, kept-result alpha and regional complement checks remain exhaustive. It **amends** [0082](0082-creative-partner-operations-and-regions.md), [0099](0099-on-device-ask-uses-native-ranges.md)
and [0102](0102-on-device-ask-finishing-operations.md) where they keep "explicit Keep on the exact frame shown" and its
megapixel qualification, and the CP specifications under `.codex/` that state the same. Existing-graph and masked-region native qualifications (`cp11ExistingGraph`, `cp11MaskedRegions`) verify draft-to-kept operation correspondence and full-size kept/Undo pixel parity rather than preview-versus-kept byte equality.

## Context

Ask's regional and finishing drafts are admitted only up to 3,000,000 pixels (`maximumPolicyPixels`), because each
draft is proven pixel-identical to what Keep will write. A phone photograph is 12 to 48 megapixels. The proof protects
a property nobody asked for at the price of the feature not working on real photographs.

## Decision

1. **What a draft promises.** A draft shows what the listed operations do to this photo. Keep applies **the same
   operations, with the same values and region target (refining its mask against the full photo), to the full-resolution document** as ordinary non-destructive
   nodes. The promise is the operations, not the pixels of the preview.
2. **A draft may be rendered at preview size.** Screen-sized rendering (at least the fitted canvas size at device
   pixel ratio) is enough for a draft. No megapixel policy limit applies to an operation that maps to a native
   non-destructive effect; the only limits are what the device can render (texture size, memory), stated plainly when
   reached.
3. **Scale-dependent values travel in document units.** A blur radius, a grain size, a vignette or a feather is stored
   relative to the document so the kept result matches the draft's appearance at full size. A mask computed at a lower
   resolution is refined against the full-resolution photo before Keep, off the interaction path, and Keep waits for
   it with a visible state rather than refusing.
4. **Proofs that stay.** Nothing changes the document before Keep; one History command per Keep; exact Undo; areas
   outside a region are untouched; alpha is preserved; a model may not propose beyond its own limits. These are tested
   on the kept result at full size.
5. **Proofs that go.** Byte-equality between the on-screen draft and the kept result, and the megapixel envelope that
   existed to make that equality affordable.

## Consequences

A draft on a large photo can differ from the kept result by resampling. That is accepted; a difference a person would
notice at fit-to-window is a defect to fix in the operation's scaling, not a reason to refuse the photo.


## Implementation

On-device draft rendering uses an isolated, GPU-resampled document graph. Native nodes retain document pixel
units based on a 1500 px reference edge; normalized vignette parameters retain their native meaning. The host retains
operation unit provenance across steering, and changed model values retain the original model pixel bounds.
The local draft receipt names `native-operations`; it claims node and value correspondence, rather than pixel equality.
The existing exact-frame proof remains reachable by model and series paths and is not orphaned machinery.

Large subject masks infer and refine against a bounded preview. Keep refines the same inferred seed against the
full source in a worker and waits before publication. The region descriptor retains the proposed seed's identity;
the private native resource independently binds the refined mask's actual bytes. Refinement does not grant a new
semantic target. Full refined masks are retained with their admitted region for subsequent Keeps and exact Undo.

Keep recompiles the same operations and values, verifies native resource ownership and the installed mask bytes,
streams the actual kept graph to verify alpha, and compares every regional zero-coverage pixel against its preceding
native stage. These checks run after the explicit Keep action and before the one History command. They never compare
preview pixels with kept pixels. Native captures retain actual SHA-256 source identities; they do not substitute an
operations hash for a native-pixel digest. Provider transport limits, budgets, recipients and model proposal ranges
are unchanged.

Verification and measured limits are recorded in the [implementation report](../../experiments/bigphoto/report.md). Procedural fixtures alone
do not qualify photographic or natural-hair quality.
