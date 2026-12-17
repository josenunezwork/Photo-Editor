# 0119 — Area Edits Send a Padded Crop and Composite Back Through a Feathered Mask

## Status

Accepted 2026-11-14, decided by the planning session under the owner's delegation. Implemented across `src/lib/automation/generalImage/areaEdit.ts`, `src/ui/canvas/agent/generalImage/generalImageCanvasHost.ts`, `src/ui/automation/agentRun/generalImage/GeneralImageCanvasResult.tsx`, and `src/ui/automation/agentRun/creative/partner/area/`. It **amends** [0091](0091-general-image-native-candidates.md) where engine candidates had to cover and replace the full document dimensions, and **amends** the pre-request Ask composer visibility rule so the two lightweight in-place marking gestures (`Point at Object` and `Brush Area`) sit in the composer's footer row without switching away to the manual dock.

## Context

Image providers return bounded canvases (for example 1024 to 1536 px for OpenAI `images/edits` and up to 4096 px for Gemini), and generative responses re-encode unmasked pixels with compression or decoder drift. Sending a whole 24 to 48 MP photograph shrinks the marked area to a fraction of the provider's budget and risks subtle shifts outside the requested edit. Meanwhile, marking an area previously required opening `More Options` and leaving Ask for the manual selection dock.

## Decision

1. **Mark directly from Ask.** When a photo is open, Ask offers `Point at Object` (one click isolates the object or background under the pointer using the on-device cutout and connected-colour runtime) and `Brush Area` (a quick rough stroke) in the composer's existing footer row, alongside any active editor selection. While composing, the marked area appears on the photo as a soft `--ask` wash with a feathered edge and is named by the `"This area"` chip above the input; neither gesture writes History.
2. **Crop to a padded box at the provider's best size.** When an area is marked, the browser plans a context-padded crop around the feathered support at the highest resolution the paired provider and the masked task pixel budget (`floor(maxTotalPixels / 3)`, or `floor(maxTotalPixels / 5)` when requesting three human candidates) admit, and attaches the area as `role: 'mask'` (`id: 'selection'`) in the permission format the worker's OpenAI (`alpha = 0` editable) and Gemini (`alpha > 0` white editable guide) adapters consume. Photos up to WebGL texture limits (including 48 MP documents) are captured by reading only the crop region from the linear-light compositor.
3. **Tab-side pixel-identity guarantee.** Whatever bytes the provider or worker returns, the browser clamps out-of-mask service drift and composites the returned candidate back into the full-resolution crop in linear light through the compact-support feathered mask. Every pixel outside the feather (`mask === 0`) is bit-identical (`maxDelta === 0`) to the original before and after **Keep**, verified by a fail-closed check before History publication.
4. **Result presentation, Keep, and Undo.** The canvas result view previews the feathered crop in place (downsampled to a bounded screen-stage preview edge per ADR 0106 while Keep applies at full document resolution), states `"Only the marked area changed"`, and supports hold-to-see `Before`. One **Keep** commits one positioned raster layer History command; one **Undo** restores the exact original document.
5. **Unchanged boundaries.** Nothing changes before Keep; previews and area gestures write zero History; provider consent, spending limits, recipient bindings and token handling are unchanged.

## Amendment 2026-12-08: removals on Nano Banana 3 send a neighbour-safe hard mask by default

Owner decision, 2026-12-08: regional removals on Nano Banana 3 use the model's tagged hard mask by default, on the
condition that it is not worse than the envelope. The first version was deferred the same day on evidence. Its mask
was the whole write zone grown by a margin, and the model erases every object under the sent mask: on 6 demo scenes x
3 runs judged by eye it delivered 12 of 18 good results against the envelope's 15 of 18, cutting a brush beside a
removed dish in 3 of 3 runs and drawing 5 refusals in 6 replies on a wood-grain scene.

The default is the neighbour-safe version. The mask is the target, its thin growth and its attached cast shadow, with
a margin of at least 16 px (1/64 of the crop's long side) and whatever that outline encloses; a neighbouring object the
margin reaches is left out with a 4 px keep-out. When a neighbour touches the target, or the target wraps something it
does not enclose, the call goes as the envelope. On the same scenes it sent the hard mask for the two isolated targets
(6 of 6 good, as the envelope) and the envelope for the other four (4 of 4 good, one run each).
A call whose write zone holds a cast shadow lying apart from the target also goes as the envelope, because the model
leaves shadows outside the mask. The default rests on those six hard-mask runs on two scenes: it equals the envelope
there and is not shown to be better. Re-score it when a larger set is run.

What leaves the device on a hard-mask removal call, compared with the envelope:

- The same planned crop, grown with real surrounding photo to at least 512 px a side when it is smaller. A small mark
  in a large photo therefore sends more surround.
- The crop at its own resolution as a PNG, up to 2048 x 2048 px, where the envelope sends a 1K (or 2K) JPEG canvas.
- A black and white mask picture on every such call. It carries no photo content.

The whole photo still never leaves on this path. The crop goes as the envelope, unchanged, when a neighbour overlaps
the target, the photo is under 512 px a side, the grown crop exceeds 2048 x 2048 px or 8:1, any pixel in it is not
opaque, or its price bound is above the call's hold. Holds, consent, spending limits and the per-call ceiling are
unchanged. `--gemini-regional-mask envelope` forces the envelope; `hard-mask` also sends clean plates and repairs with
the mask. The default service reports the execution revision suffix `-mask-remove-v1` after `-nb3-v1` (forced hard
mask `-mask-v1`, forced envelope neither), so receipts tell the three apart.

