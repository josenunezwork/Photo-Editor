# 0106 — A Draft Previews; Keep Applies at Full Size

## Status

Accepted 2026-11-14, decided by the planning session under the owner's delegation, after the owner asked for the
project's rules to be rewritten where they stand in the way of the best AI photo-editing experience. Not yet
implemented: the 3 MP policy envelope in `capabilityRelease.ts` and the proofs that depend on it are still in force in
code until the implementing lane lands. It **amends** [0082](0082-creative-partner-operations-and-regions.md), [0099](0099-on-device-ask-uses-native-ranges.md)
and [0102](0102-on-device-ask-finishing-operations.md) where they keep "explicit Keep on the exact frame shown" and its
megapixel qualification, and the CP specifications under `.codex/` that state the same.

## Context

Ask's regional and finishing drafts are admitted only up to 3,000,000 pixels (`maximumPolicyPixels`), because each
draft is proven pixel-identical to what Keep will write. A phone photograph is 12 to 48 megapixels. The proof protects
a property nobody asked for at the price of the feature not working on real photographs.

## Decision

1. **What a draft promises.** A draft shows what the listed operations do to this photo. Keep applies **the same
   operations, with the same values and the same mask, to the full-resolution document** as ordinary non-destructive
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
