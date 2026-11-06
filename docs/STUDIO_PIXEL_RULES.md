# Studio pixel rules

`scripts/studioAssets/pixels/index.ts` exports synchronous, deterministic byte
transforms for the batch wrapper. Inputs are straight-alpha, sRGB RGBA8 rasters:
`{ width, height, data: Uint8Array }`. The functions allocate new output buffers
and never mutate either input. They have no filesystem, network, project,
database, decoder, encoder or canvas authority.

## Transparent artwork

`trimAsset(source, { padding, canvas? })` returns `image`, `sourceBox`,
`placement`, `discardedTransparentPixels` and `discardedHiddenRgbPixels`.
Both boxes use `{ x, y, width, height }` and integer pixel coordinates.
`sourceBox` locates retained artwork in the original; `placement` locates that
same rectangle in the output.

The extent includes **every alpha greater than zero**, including alpha-1 shadows.
Every RGBA byte inside the bounding rectangle survives exactly, including hidden
RGB in transparent interior holes. No pixels are resampled or color-converted.
New padding is transparent black: all four bytes zero. Exterior transparent
pixels are discarded; `discardedHiddenRgbPixels` counts discarded pixels with
any nonzero RGB channel. This is lossless for retained bytes and visible content,
not for hidden RGB outside the bounding rectangle.

Without `canvas`, output dimensions are the bounding dimensions plus twice the
nonnegative integer padding. With `canvas: { width, height }`, both dimensions
must fit that minimum. Placement is `floor((canvasDimension - extent)/2)`;
an odd spare pixel goes on the right or bottom. A fully transparent image is held
as `empty-asset`; a fully opaque image is held as `opaque-asset` because it gives
no alpha trim signal. Background color is never inferred. A partially transparent
image whose bounds cover the full source remains eligible.

## Supplied native logo

`markPhoto(source, mark, { anchor, inset, opacity })` returns `image`,
`placement` and `visibleChangedPixels`. `anchor` is `top-left`, `top-right`,
`bottom-left` or `bottom-right`; `inset` is a nonnegative integer; `opacity` is a
finite percentage from 1 through 100, including fractional percentages.
The full original logo rectangle must fit at that corner inset, including its
transparent borders. There is no trimming, resizing, clipping or automatic
repositioning. The photograph must be fully opaque, including pixels outside
the logo rectangle. An empty logo is held.

For each nonzero-alpha logo pixel, effective alpha is
`(logoAlpha / 255) * (opacity / 100)`. Each channel is decoded with the existing
`srgbToLinearChannel`, blended as
`logoLinear * alpha + photoLinear * (1 - alpha)`, encoded with
`linearToSrgbChannel`, then rounded **once** using `Math.round(255 * encoded)`.
The established encoder clamps to [0, 1]; output alpha remains 255. The lookup
table and blend use double precision. No intermediate byte or alpha rounding
occurs. These are the existing sRGB color functions in `src/lib/color/color.ts`.

Zero-alpha logo pixels are skipped, so their hidden RGB cannot leak. Every
source byte outside the logo's actual nonzero-alpha coverage stays identical,
including transparent holes inside the rectangular placement.

`visibleChangedPixels` counts output pixels whose maximum absolute RGB byte
change is at least 8. Admission requires at least
`max(1, ceil(nonzeroAlphaLogoPixels * 0.01))` such pixels. A result with no byte
change is held as `no-realized-change`; a changed result below this floor is
held as `insufficient-visible-change`. This fixed, reproducible numeric floor
can accept one changed pixel out of 100 covered pixels. It does **not** certify
legibility, brand suitability, subject placement or human perception; the
operator's native-resolution proof remains necessary for those decisions.

## Admission and failure boundary

Each input and output is bounded to 8,192 pixels per side and 16,000,000 pixels
total, matching the existing strict source primitive's limits. A transform
allocates at most one 64 MB output plus a fixed 2 KB color table; callers own
source buffers, batch totals, codecs and their separate memory bounds. Pixels
are processed without per-pixel allocation.

Only `AssetHold` is a recoverable row exception. Its stable `code` is one of:

| Code | Row condition |
| --- | --- |
| `empty-asset` | No nonzero-alpha artwork |
| `opaque-asset` | All artwork alpha bytes are 255 |
| `canvas-too-small` | Canvas cannot fit the retained rectangle plus all margins |
| `resource-limit` | Input or requested output exceeds transform limits |
| `nonopaque-photo` | A photograph alpha byte differs from 255 |
| `empty-mark` | No nonzero-alpha logo pixels |
| `placement-out-of-bounds` | Full native logo rectangle cannot fit the requested placement |
| `no-realized-change` | Rounded output equals the source |
| `insufficient-visible-change` | Output changes miss the declared visibility floor |

Malformed dimensions, buffers, options or anchors are hard `TypeError`s.
Dimensions must be positive safe integers and buffer length exactly
`width * height * 4`; shared buffers are rejected. Allocation and unexpected
runtime errors remain hard failures. Callers catch only `AssetHold` for row
accounting and propagate all other errors. The batch wrapper owns format/color
admission, approved source identity, PNG roundtrip checks, delivery reporting
and verification against the actual supplied originals.

Run the focused regression suite with Node 24:

```sh
npm test -- scripts/studioAssets/pixels/index.test.ts
```

The batch lane owns CLI registration and documents `studio:assets` trim, mark
and verify commands. These pixel helpers alone do not provide a completed
folder delivery or client proof workflow.
