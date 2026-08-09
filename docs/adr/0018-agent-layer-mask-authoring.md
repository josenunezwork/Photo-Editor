# ADR 0018: Agent Layer-Mask Authoring

## Status

Accepted.

## Decision

`gimpshop.manage_layer_mask` may add a white, black, or existing-selection-shaped mask to the active unlocked layer and set an existing mask's enabled state with an explicit boolean. Each mutation is reviewed and checkpointed; this ADR adds no allowlistable class.

The pinned command catalog classifies the three creation commands as `reversible-edit`, not destructive. `editorStore.addLayerMask` performs the admission check before allocating mask resources and its Undo releases the resource, restores the prior document, and restores the prior edit target. Creation is therefore a reversible edit, unlike applying a mask (which alters raster ownership) or deleting one (which discards mask content). Apply and delete remain manual-only; revisiting that decision requires an independently evidenced destructive-authority proposal.

The enable operation accepts `enabled: boolean`, never a blind toggle. The observed state is checked first and an equal requested state skips, so a stale plan cannot invert a mask accidentally.

This grants no pixel-targeting authority. White and black masks are uniform; a selection-shaped mask only consumes the local document selection that an existing reviewed path produced. No coordinates, mask bytes, or provider-selected target travel through this tool.
