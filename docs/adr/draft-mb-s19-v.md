# ADR DRAFT — Set Keep can crop and straighten

Status: accepted (lane mb-s19-v, 2026-12-22). Decided by the lane, on a brief asking for real crops across a set.

## Context

A set draft was a stack of adjustments, and Keep refused anything else, so "crop them all square" was refused on this
device or handed to the image engine. A crop is work this device does exactly.

## Decision

A set draft may hold crop and straighten operations. One function (`askSetFrame`) turns them into a frame for the tile,
the 100% view and Keep, so Keep cuts what the draft showed. The crop is centered on the product when one is found with
confidence, otherwise on the photo, and each tile says which.

Keep writes the crop through the same document geometry plan as the editor's own crop: layer pixels stay whole and only
the frame changes. Crop, straighten and any adjustment land as one History command per photo, so one Undo removes them.
Keep still refuses a crop together with a new background or a regional tone, and a photo whose mask would have to be
redrawn.

Words that ask only for a crop or a straighten now stay on this device, even with the image engine connected. Words that
mix one with work for the engine still go to it unchanged.

## Consequences

- A photo already that shape reports no change and gets no History entry.
- A straightened tile is drawn on the CPU, so its edges can differ from the kept photo by rounding; an unturned crop is
  an exact copy.
