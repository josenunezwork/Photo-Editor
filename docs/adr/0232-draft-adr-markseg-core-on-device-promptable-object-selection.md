# ADR 0232 — Draft ADR (markseg-core): on-device promptable object selection for Ask marks

Status: draft, decided by the lane under the owner's delegation of product and architecture choices (2026-11-14).
The integrator numbers it.

## Context

Ask's Point and Brush marks lose multi-part objects (a lamp's shade without its arm, one sneaker panel, one
earcup). A real-browser spike on this Mac (2026-12-08) measured SAM 2.1 Hiera-Tiny on the LiteRT runtime the editor
already ships: both models fully WebGPU-accelerated, warm encode 135 ms per photo, decode about 6 ms per prompt,
GPU and CPU masks identical. It found that the published constants file holds no box or negative-point token, and
that the plan's "largest valid candidate" rule picked a part on most clicks.

## Decision

1. **Model.** SAM 2.1 Hiera-Tiny, LiteRT FP16, Apache-2.0, as published by litert-community. Three files, pinned
   by revision, byte length and SHA-256 in `src/lib/segmentation/promptObjectModel.ts`:
   image encoder (80,278,528 B), mask decoder (16,968,160 B), prompt constants (3,072 B). Total 97,249,760 B.
   No new npm package and no new WASM binary.
2. **Prompts.** One positive point plus padding, or two positive points; nothing else exists in the file. A click
   is one decode. A brush stroke is one decode per sampled point (evenly by arc length, at most 8). Brush erase
   stays the deterministic pixel erase; there is no negative token to send.
3. **Selection** (`sam2MaskSelection.ts`). Click: candidate 0 when it holds the click and covers at most 0.65 of
   the frame; otherwise the largest object-sized candidate that holds the click, touches fewer than three frame
   edges and has a competitive predicted IoU; otherwise no answer, and the caller falls back to the existing
   classical pick. Stroke: the click rule per point, dropping points whose mask is frame-sized, touches three edges
   or covers more than three times the median, then the union. Both: fill enclosed holes under 1 % of the mask,
   remove loose islands under 1 % that hold no prompt point. This replaces the plan's ranking, which scored 2 of 8
   demo photos on clicks against 6 of 8 for this rule (7 of 8 on strokes).
4. **Network boundary.** `connect-src` gains exactly the three file URLs above (path-pinned, revision-pinned). No
   new origin: each file answers one 302 to `https://us.aws.cdn.hf.co`, which ADR 0157 already allows. The build
   allowlist (`scripts/remote-model-artifacts.ts`) gains the same three URL-to-hash entries, now also checks `.bin`
   URLs, and still admits them only from the `segmentation-lazy/` chunk root.

## What the browser contacts, and what leaves the device

Amended by [ADR 0317](0317-ask-s-object-finder-asks-before-it-downloads-its-model.md): the download starts only after the person presses Download, or on their
saved yes.

- Only once the person hovers, focuses or arms Point or Brush, or makes the first Point or Brush object mark (never
  at boot, never in the PWA precache, never just because Ask has a photo open, and never while the browser asks to
  save data), the browser requests
  the three fixed file URLs from `https://huggingface.co` and follows each redirect to `https://us.aws.cdn.hf.co`.
  The requests carry no photo data, no prompt, no user identifier and no cookies (`credentials: 'omit'`, no
  referrer); they are the same three URLs for every person.
- After the download is verified and cached on the device, marking makes no network request at all.
- **No photo data leaves the device.** Encoding, decoding and mask finishing run in the browser.

## What still may not happen

- No box prompts, negative clicks or multi-point prompts through the model (the file does not support them).
- No other model file, revision or host can be fetched: a moving `resolve/main`, a sibling file in the same repo,
  another repo or another CDN host is refused by CSP and by the build allowlist (tests in `cspPolicy.test.ts` and
  `check-bundle-budget.remoteModel.test.ts`, including a break-and-restore check per pinned file).

## Caveats

- Both selection rules were chosen after seeing the 8 demo photos; on 8 untuned cross-check photos each scored 6/8.
- JSPI was present in the spike's browser; running without JSPI and real CDN download time are for the runtime lane
  to measure.
