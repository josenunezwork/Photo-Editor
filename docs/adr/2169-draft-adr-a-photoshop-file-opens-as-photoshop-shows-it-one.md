# ADR 2169 — Draft ADR: A Photoshop file opens as Photoshop shows it, one layer in memory at a time

Status: accepted (lanes u5-psdmap, u5-psdbig, u5-psdadjust and u5-joinpsd, 2026-12-28), decided by the lanes under the owner's delegation.

## Context

Photoshop mixes layers in the picture's own values, this editor in linear light, so soft shadows came out too light. Every
adjustment but plain Levels was left out. All layers together had to fit in 512 MB, so 30 layers at 24 megapixels were refused.

## Decision

- **We stay with ag-psd.** psd-tools is only a judge in our tests: in the Mac app it would add about 126 MB for rare color modes.
- **A layer takes a Legacy blend mode where the everyday one would look different.** What still looks different is told with
  `loses: 'look'`, and work that saves a photo nobody has seen leaves such a file alone.
- **A file this app saved keeps our own mixing**, so those saved before this change open as before. Such a file names the app as
  writer and as reader. One with a layer mixed as in Photoshop now names Adobe Photoshop as its reader and is read like any other.
- **Levels, Curves, Invert, Posterize and Channel Mixer come in as adjustments** where the difference stays below 1 of 255. The
  others are left out and told, because our effect of the same name has another formula.
- **Layers are unpacked one at a time**, once to read the file and again to draw it. 512 MB holds for the masks, the embedded
  sources and the largest single picture together, 2 GB for all layers of a file added up, against files made to exhaust memory.
  `layerAssets[id].data` unpacks at each reading: read it once.

## Consequences

- Masks are still held together, 4 bytes a pixel: with five full masks a file of 24 megapixels is refused in plain words.
- Saving as a Photoshop file keeps its own limit of 1 GB, so a file can open that is too large to be saved as one. Saving it as
  a project works.
- These limits are the browser's. The Mac app shares them until it reads files outside the page; then both must still draw a file
  the same way.
