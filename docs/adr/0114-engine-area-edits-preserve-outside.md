# 0114 — Area Edits Send a Padded Crop and Composite Back Through a Feathered Mask

## Status

Accepted 2026-11-14, decided by the planning session under the owner's delegation. Implemented across `src/lib/automation/generalImage/areaEdit.ts`, `src/ui/canvas/agent/generalImage/generalImageCanvasHost.ts`, `src/ui/automation/agentRun/generalImage/GeneralImageCanvasResult.tsx`, and `src/ui/automation/agentRun/creative/partner/area/`. It **amends** [0091](0091-general-image-native-candidates.md) where engine candidates had to cover and replace the full document dimensions, and **amends** the pre-request Ask composer visibility rule so the two lightweight in-place marking gestures (`Point at Object` and `Brush Area`) sit in the composer's footer row without switching away to the manual dock.

## Context

Image providers return bounded canvases (for example 1024 to 1536 px for OpenAI `images/edits` and up to 4096 px for Gemini), and generative responses re-encode unmasked pixels with compression or decoder drift. Sending a whole 24 to 48 MP photograph shrinks the marked area to a fraction of the provider's budget and risks subtle shifts outside the requested edit. Meanwhile, marking an area previously required opening `More Options` and leaving Ask for the manual selection dock.

## Decision

1. **Mark directly from Ask.** When a photo is open, Ask offers `Point at Object` (one click isolates the object or background under the pointer using the on-device cutout and connected-colour runtime) and `Brush Area` (a quick rough stroke) in the composer's existing footer row, alongside any active editor selection. While composing, the marked area appears on the photo as a soft `--ask` wash with a feathered edge and is named by the `"This area"` chip above the input; neither gesture writes History.
2. **Crop to a padded box at the provider's best size.** When an area is marked, the browser plans a context-padded crop around the feathered support at the highest resolution the paired provider admits, and attaches the area as `role: 'mask'` (`id: 'selection'`) in the permission format the worker's OpenAI (`alpha = 0` editable) and Gemini (`alpha > 0` white editable guide) adapters consume. Photos up to WebGL texture limits (including 48 MP documents) are captured by reading only the crop region from the linear-light compositor.
3. **Tab-side pixel-identity guarantee.** Whatever bytes the provider or worker returns, the browser clamps out-of-mask service drift and composites the returned candidate back into the full-resolution crop in linear light through the compact-support feathered mask. Every pixel outside the feather (`mask === 0`) is bit-identical (`maxDelta === 0`) to the original before and after **Keep**, verified by a fail-closed check before History publication.
4. **Result presentation, Keep, and Undo.** The canvas result view previews the full-resolution feathered crop in place, states `"Only the marked area changed"`, and supports hold-to-see `Before`. One **Keep** commits one positioned raster layer History command; one **Undo** restores the exact original document.
5. **Unchanged boundaries.** Nothing changes before Keep; previews and area gestures write zero History; provider consent, spending limits, recipient bindings and token handling are unchanged.
