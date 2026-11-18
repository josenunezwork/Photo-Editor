# ADR 0033: Multi-Image Verify Turns, Preview Manifest, And 1:1 Crops

## Status

The editor's checkpoint heatmap path is retired and is described below for historical context.

Accepted. This ADR extends ADR 0023 (Standing Preview Consent) and the
ADR 0004/0009 preview lineage. It changes what a consented visual observation
may *contain* (multiple labeled parts, higher fidelity, an optional crop) and
makes the contents *self-describing* (`previewManifest`). Consent tempo
(ADR 0023), receipts (sha+dims only), and the bounded-bytes discipline are
unchanged. The data layer lands in Phase A; capture, assembly, and the consent
copy change land in Phase B.

## Context

Verification today fights the model's actual perception (research principles
5–7, VOILA / V* / SEAL):

- A verify turn carries at most **one** ≤768px `detail:'low'` preview. There
  is no before/after pair, so subtle deltas are left to unaided single-image
  vision — the modality VLMs are worst at. The harness *computes* an amplified
  diff heatmap (`agentCheckpointDiffImage.ts`) and shows it only to the human.
- Nothing states what image is attached or how its pixels map to document
  coordinates: preview presence is invisible in the JSON (defect D6), and
  `inspect_rect` coordinates must be derived from a downscaled preview whose
  scale mapping is never stated (defect D11).
- Detail beyond ~1–3 MP effective is invisible to the model; a zoomed 1:1
  crop is the human editor's first move and has no analogue (G-list).

## Decision

1. **Multi-part verify turns.** A verify turn may carry up to 3 labeled image
   parts — `before`, `after`, and an amplified `diff` heatmap (the existing
   locally-computed raster, now provider-visible under the same consent) — as
   sequential labeled images, never a collage. Non-verify observation turns
   keep their single `current` part.
2. **`observation.previewManifest`** — a new optional, harness-computed
   observation field stating, in order, exactly which parts ride this request:
   `parts: [{ role: 'current'|'before'|'after'|'diff'|'crop', width, height }]`
   (≤4 parts, roles unique), plus `document: { width, height }` — the
   coordinate mapping, stated — and `cropRect` (document-space) exactly when a
   `crop` part is present. The manifest is bound into the observation digest
   whenever present; manifest-free observations keep their digest bytes.
3. **Optional 1:1 crop via review rect.** `request_agent_review` gains an
   optional `rect`; the next observation may then include a `crop` part — a
   1:1 (or capped) capture of that document rect, reusing the
   `captureCompositeRectSample`-style bounded capture. The crop obeys the same
   ceilings as every part: ≤1024 edge, ≤1 MiB PNG.
4. **Fidelity raise.** `MAX_PREVIEW_EDGE` 768 → **1024** (data-layer bound in
   `agentRunProtocol.ts`/`agentObservation.ts`; capture follows in Phase B)
   and provider image detail `'low'` → `'high'` (Gemini
   `media_resolution: high`). Per-part byte ceiling stays 1 MiB; receipts
   still record sha+dims only.

### Consent semantics (extends ADR 0023)

ADR 0023's scopes, lifetime, chip, and revocation are unchanged. What a
consent click *covers* is restated honestly: **the consent copy must name what
rides** — "bounded preview**s** (before/after, difference view, and any
requested close-up crop)" rather than the singular "a preview". Every part is
consumed by the same single visual-observation budget unit and the same
generation counter; a multi-part observation is one consented observation, not
several. The copy change itself lands in Phase B with the assembly wiring; no
multi-part observation may ship before the copy that names it.

Threat surface: the diff heatmap and crop are derived from the same document
pixels the operator already consented to share, computed locally, and bounded
identically. What changes is fidelity and framing of a disclosure the
operator explicitly opened, can see, and can close — not the class of data
disclosed.

## Options considered

**Collages / annotated composites** (stitch before/after/diff into one
image): rejected — measured ~40% comprehension drop versus sequential labeled
images (VOILA), and a composite hides per-part dimensions from the manifest.

**Unlimited parts**: rejected — 3 verify parts + 1 crop is the measured
useful maximum; each part costs tokens (a cost budget, ADR 0025) and the cap
keeps the manifest and receipts small and legible.

**Implicit parts (no manifest)**: rejected — presence-invisible images are
defect D6; a self-describing request is also what makes the parity/receipt
story testable and the coordinate mapping explicit (research principle 7).

**Crop as a new spatial tool**: rejected — `request_agent_review` already
exists, already carries the human-review disposition, and a rect that only
*frames a closer look* grants no selection or mutation authority; a new tool
would widen the declared surface for nothing (ADR 0032 direction).

## Consequences

- Verify prompts can present measurements first, then labeled
  before/after/diff parts, and ask the model to reconcile numbers with pixels
  (research principle 10); subtle deltas are never left to unaided vision.
- Rect coordinates gain a stated mapping (`document` in the manifest), fixing
  the D11 derivation guesswork.
- Bytes per consented observation rise (up to ~4 MiB worst case vs 1 MiB) —
  a provider-cost change under ADR 0025, not an authority change; the
  per-part and per-request ceilings are pinned by parser tests.
- Tests must prove: manifest shape fail-closed (unknown roles, duplicate
  roles, crop⁄cropRect mismatch, out-of-bounds rects), 1024-edge acceptance
  and rejection above it, digest stability for manifest-free observations,
  and receipt redaction unchanged.
