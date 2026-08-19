# ADR 0045: Smart Objects — an embedded source, not a second transform model

- **Status:** Accepted — stages A, B, and C shipped 2026-08-19; the persisted nested layer stack is explicitly deferred (see Consequences)
- **Date:** 2026-08-19
- **Decision owners:** GIMPshop Web maintainers (owner-authorized: "build it all, raise the budget")
- **Scope:** The layer model's source contract, a replace-contents command, a destructive-edit guard,
  and a nested editing surface. This ADR does **not** authorize a second geometry model, a linked
  file-system handle, or PSD smart-object round-trip.

## Context

A Photoshop-parity review named Smart Objects as one of the three absences "a compositing retoucher
would feel on day one", alongside Blend If (shipped, IMP48) and a Channels panel (shipped, IMP51).
The obvious reading of that gap is "this editor transforms destructively and Photoshop does not."

**That reading is wrong, and checking it first changes the whole milestone.**

### What this editor already does non-destructively

| Photoshop reaches for a Smart Object to get… | Already true here? | Evidence |
| --- | --- | --- |
| Transform without degrading pixels | **Yes** | `Layer.sourceSize` is the texture's canonical size and `Layer.size` is the *displayed* size. `resetLayerTransform` restores `size` to `sourceSize` and never touches the texture; `commitDocumentChange('Free transform', …)` commits a model change only. The compositor maps document pixels backwards into layer space per fragment, so scale lives entirely at sample time |
| Filters that stay editable | **Yes** | Every layer carries `effects: AdjustmentNode[]`, each with its own permanent Fade — strictly better than Photoshop, where Fade is a one-shot |
| Warp / perspective without baking | **Yes** | `Layer.quad`, ADR 0012 |
| Knowing where a placed image came from | **Partly** | `RasterSourceProvenance` already records the original name, type, byte size, modified time, and a fingerprint, and documents that pixels are embedded, original bytes are not retained, and refresh needs a re-import |

Scale a layer to 10% and back to 100% in this editor today and the pixels are pristine, because the
texture was never rewritten. A Smart Object would add nothing there.

### What is actually missing

1. **Replace Contents** — swapping the pixels behind a layer while keeping its transform, mask,
   styles, effects, and stacking. The provenance record exists; the ability to act on it does not.
2. **Edit Contents** — a smart object whose source is a whole *layer stack*, opened and edited on its
   own and re-rasterized into the parent. This is the only genuinely new structural capability, and
   it is the one that makes the model recursive.
3. **A destructive-edit guard** — Photoshop refuses a brush stroke on a smart object and offers to
   rasterize. Without it, "smart object" is a label rather than a contract.

Naming this precisely matters because the expensive part of the feature (a `Document` nested inside a
`Layer`) is justified **only** by item 2. Items 1 and 3 do not need nesting at all.

## Decision

Ship in three stages, each independently green and committed, smallest genuine gap first.

### Stage A — Replace Contents (no nesting)

A command that decodes a new image into an existing raster layer, preserving `size`, `offset`,
`rotation`, `quad`, mask, styles, effects, blend mode, opacity, clipping, and stack position, and
refreshing `sourceProvenance`. The new content is displayed at the layer's existing displayed size,
which is what Photoshop's Replace Contents does.

This is a combined model + resource mutation (`sourceSize` and the texture both change), so it goes
through the existing resource-command contract rather than a plain document command.

### Stage B — Smart-object identity and the destructive-edit guard

A `smartObject` marker on a raster layer, with **Convert to Smart Object** and **Rasterize**. While
set, destructive pixel tools refuse the layer and say why, exactly as Photoshop does. Adjustments,
transforms, masks, styles, opacity, and blend mode remain fully available — they are already
non-destructive here, so nothing is lost by the guard.

### Stage C — Edit Contents (shipped without the nested source)

**Edit Contents** opens the smart object's pixels as their own document tab; **Commit Contents**
flattens that tab back into the parent layer as one undo step and closes it. The link lives on the
child tab and every part of it is re-verified at commit, because the parent can be closed, replaced,
rasterized, or lose the layer while the contents tab is open.

What was NOT built is the persisted nested layer stack — the contents are the layer's own pixels, so
layers added while editing are flattened on commit. That is the deferral, and the reason is below.

**The recursion is the risk, not the editing** — and the editing turned out not to need it. Opening
the contents as an ordinary document tab gives the user every tool and every layer while the model
stays flat, which is why stage C shipped without touching any of the following.

A persisted `Document` inside a `Layer` would be seen by `createDocument`, `replaceLayers`, the
normalizer chain, the `.gimpshop` writer and parser, recovery metadata, and the byte-admission gate.
Four measured constraints make that its own decision rather than a stage:

1. `estimateDocumentRetainedBytes` counts `text` and `vector` sidecars as **zero bytes**. An embedded
   source modelled on them inherits that zero, so the 1 GiB session ceiling silently stops being
   true and the first symptom is a WebGL context loss.
2. Four 4K smart objects at 16 B/px is **exactly 1 GiB** — the refusal line to the byte, on an
   ordinary layered comp rather than a contrived case.
3. History transitions are strictly non-reentrant, and `assertDocumentReplacementAllowed` refuses to
   publish an isolated document even with a valid token, so a nested surface cannot reuse the
   automation isolation path.
4. `MAX_RECOVERY_METADATA_BYTES` is 4 MiB and the estimator bills typed arrays at ~30 bytes before
   structured-cloning them at full size, so a source needs a tile-reference slot, not a field.

## Consequences

- **The capability matrix must not claim Smart Objects add non-destructive transform.** They do not,
  here. Saying so would be marketing rather than documentation, and it would mislead a Photoshop user
  into converting layers for a benefit they already have.
- **Bundle budgets did NOT need to rise.** The owner authorized a raise, and none was spent: opening
  the contents as an ordinary document tab reuses machinery that already ships, so all three stages
  landed inside the existing fences. Recording this because an authorization is not a licence to
  spend one.
- **PSD stays where IMP49/IMP50 left it.** An imported smart-object layer remains a flat raster
  preview with its existing `smart-object-preview-only` warning, and export stays raster. Round-trip
  would require reading and writing the embedded source document, which is a separate decision.

## Alternatives considered

- **Model a smart object as a second geometry system** — rejected. The geometry is already
  non-destructive; a second one would be redundant and would contradict ADR 0012.
- **Ship only Replace Contents and call it Smart Objects** — rejected as dishonest labelling, though
  Replace Contents is shipped first because it is the largest real gap per unit of risk.
- **Linked (file-handle) smart objects** — out of scope. `RasterSourceProvenance` deliberately
  records `linkedFile: 'not-linked'` and `refresh: 'reimport-required'`; retaining a permission-bearing
  handle is a privacy-surface change, not a layer-model change.
