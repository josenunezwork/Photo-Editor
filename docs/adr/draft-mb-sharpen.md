# ADR — Draft — Sharpen and Clarity draw no coloured or dark outlines

## Status

Proposed. Decided by the lane (product decisions are delegated). Amends how Ask's sharpening and clarity render
([0099](0099-on-device-ask-uses-native-ranges.md)); keeps Unsharp Mask as GIMP's filter (`GIMP_ALGORITHMS.md` §4.2).

## Context

Sharpen and Clarity added `amount × (pixel − blurred)` to red, green and blue separately, with no limit. Each channel
overshot on its own, so dark grey print turned black or navy, coloured edges changed hue, bright edges got a glowing
rim, and flat areas gained noise. Ask's "make it sharper" (scale 0.9 at 1.5 px per 1500 px of long edge) and every
Clarity slider value showed it plainly at 100 %.

Saved work holds these nodes: documents, History, saved Looks, built-in Looks (presets), project methods, kept Ask Looks
and engine programs. They must keep rendering byte for byte.

## Decision

**One rule for both effects** (`src/engine/ops/edgeSafeDetail.ts`, GPU twin `src/engine/shaders/ops/edgeSafeDetail.ts`):

- Work on lightness only: the sRGB-encoded luminance of the pixel and of the same Gaussian blur as before. The new
  luminance scales the pixel's linear RGB, so hue and colourfulness stay. A pixel pushed past white moves towards grey
  at the same luminance instead of clipping one channel.
- Keep each pixel within 0.002 lightness (about 0.2 L*) of the lightest and darkest of its eight neighbours; transparent
  neighbours do not count.
- Ease off detail under about 1 % of lightness (`d² / (d² + 0.01²)`), so flat areas gain less noise. Threshold still
  gates on lightness detail.
- The slider value is multiplied by 1.5: lightness detail is smaller than the per-channel difference, and the rim that
  made the old result look crisp is gone.
- Clarity keeps its mid-tone weighting and its radius; it uses the same function with the same 3x3 limit.

**Versioning follows the hidden-parameter precedent** (`finishLayers`, `subjectSafeMask`): a node with
`params.edgeSafe === 1` uses the rule; a node without it (every saved node) runs the old shader and the old CPU loop,
whose code is unchanged.

- `createNewAdjustmentNode` adds `edgeSafe: 1` for Sharpen and Clarity. The menu commands, Add Adjustment Layer and the
  menu preview use it. Reset keeps the parameter.
- Ask's live compiler (`ownedGraphCompiler`) adds it to the Sharpen and Clarity nodes it writes.
- `createAdjustmentNode` and `mapCreativeAssignmentTreatmentV1` do not add it, because built-in Looks, recipes, saved
  methods, kept Ask Looks without captured nodes, and engine programs rebuild their nodes through them. The
  layer-program contract does not admit the key, so engine planners cannot ask for it.
- Unsharp Mask is unchanged for new nodes too: it is GIMP's per-channel filter.

Screen, export, the Ask draft and Keep run the GPU executor; the CPU path in `layerProgramAdjustments.ts` (CLI and
worker renders) has the same rule. The browser test holds the GPU within half-float precision (≤ 5e-4) of the CPU.

## Evidence

Nine photos (print on a label, dark engraving on grey metal, coloured print, linen, suede, a knife blade, a face, a
plant, a noisy print), Sharpen at 0.3 / 0.6 / 1.5, Ask's "make it sharper" values, Clarity at 0.15 / 0.3 / 0.7, each
rendered and exported by the editor in a browser, old node against new node, 360 px at 100 %. Measured in CIELAB:

- Colour change at edges (a*b* distance): lower in 62 of 63 cases; Ask on label print 12.3 → 4.1, Clarity 0.3 on
  coloured print 9.4 → 1.1. The exception is linen with Ask (0.20 → 0.24, near-neutral, not visible).
- Overshoot past the 7x7 neighbourhood: lower in all 63, typically to 0.01–0.05 L* (from up to 13 L* on average and
  42 L* at the 99th percentile).
- Noise in flat areas: lower in all 63.
- Edge steepness (gradient over the local 7x7 range, which a halo does not inflate): equal or higher in 53 of 63. Lower
  for Clarity on the label print, the knife and the noisy print, Clarity 0.3 on the face, and Ask on the knife.

## Consequences

- Clarity is now much subtler: it no longer darkens text to black, saturates colours or darkens whole regions near
  edges. A person who liked the old punch gets less at the same value.
- Out-of-range channels no longer come from Ask's sharpening; one masked-region parity fixture relied on them and now
  asserts the range instead.
- The CPU preview for Ask on a set of photos (`askSetWorkerOps.ts`) still approximates the old per-channel sharpening;
  the full-size Keep uses whatever node the kept Look captured.
- Old documents keep the old look until the node is replaced; there is no in-place upgrade.
