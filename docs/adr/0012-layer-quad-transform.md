# ADR 0012: Optional Non-Destructive Layer Quad (Perspective / Skew Transform)

- **Status:** Accepted
- **Date:** 2026-08-05
- **Decision owners:** GIMPshop Web maintainers (owner-authorized layer-model scope change)
- **Scope:** The document/layer model's geometry contract, the compositor's per-layer inverse
  mapping, and the transform tool's interaction surface. This ADR does not authorize a destructive
  bake command, group/adjustment-layer quads, or any new agent capability.

## Context

`AGENTS.md` has pinned the layer model to **offset / scale / rotation** since the first milestone.
The Free Transform tool matches that contract exactly: `TransformInteraction` carries
`mode: 'scale' | 'rotate'` and nothing else, so a drag can resize the whole box or spin it about its
center. There is no per-corner drag, no skew, and no perspective.

That is the most visible gap in the product's "Photoshop-class" claim. Every competing editor —
Photoshop's Free Transform, GIMP's Perspective/Shear tools, Affinity's corner handles — treats a
four-corner warp as table stakes for compositing a photo onto a screen, a wall, or a mockup.

IMP14 identified the gap and deliberately **did not** close it: extending the layer model is a
scope change on the same footing as the WASM guardrail amendment, and it was not authorized.
`PLAN.md`'s IMP14 closeout records it as "still owner-gated, deliberately not planned here."
The owner granted that authorization on 2026-08-05 (see the IMP16 header in `PLAN.md`), on the
condition that the model change be recorded as an ADR before any code lands.

Three facts about the existing engine shaped the decision:

1. **There is no vertex-stage layer transform.** Every layer draw is a fullscreen triangle, and
   `blendCompositeFragmentShader` maps each document pixel *backwards* into layer space
   (`rotatePoint(docPx - layerCenter, -uLayerRotation)`), rejects out-of-bounds fragments, and
   samples. A projective warp is therefore a change of one inverse mapping in one shader, not a new
   render path.
2. **Masks, layer styles, and clipping runs all reuse that same mapping.** The mask samples the
   identical `layerUv`; `LayerStyleRenderer.buildDocumentAlignedStyleSource` renders the style
   source *through* `drawTextureLayer`; clipping runs and the clip base sample in document space.
   A homography placed inside `drawTextureLayer` propagates to all three for free.
3. **Groups and adjustment layers never take that path.** They are drawn with
   `layerIsDocument = true`, which short-circuits the inverse mapping entirely — they already ignore
   their own `offset`/`rotation`/`size` fields in the compositor.

## Decision

### 1. Amend the layer-model contract with an optional quad

`Layer` gains an optional field:

```ts
quad?: LayerQuad;   // { corners: readonly [Point, Point, Point, Point] }
```

The four corners are **document-space** coordinates in **TL, TR, BR, BL** order, describing where
the layer's un-transformed display rect (`0,0 → size.w,size.h` in layer-local space) lands in the
document.

- **Absent/`undefined` is the norm and the fast path.** A layer without a quad renders, hit-tests,
  and serializes exactly as before — identical uniform values, identical shader branch, identical
  filtering choice. This is pinned by test, not by inspection.
- **When present, the quad supersedes `offset`, `size`, and `rotation`** for rendering, hit-testing,
  selection mapping, and paint targeting. Those fields are retained verbatim (not zeroed) so that
  clearing the quad restores the previous affine transform, and so that AABB-only consumers keep a
  meaningful box.
- The quad is created from `layerDocumentCorners(layer)` — i.e. the current rotated/scaled rect — so
  entering perspective mode is always a no-op on the first frame.
- `resetLayerTransform` clears the quad along with offset/rotation/size.

`AGENTS.md`'s layer-model sentence is amended to say "offset/scale/rotation **+ an optional
perspective quad**", citing this ADR.

### 2. Raster-family layers only; groups and adjustments excluded by design

Quads are permitted on `type: 'raster'` layers, which includes text layers (raster pixels plus a
`text` sidecar). Groups and adjustment layers are excluded, because the compositor draws them with
`layerIsDocument = true` and consequently ignores their transform fields already. Honoring a quad
there would mean building a *new* render path for group isolation targets — a materially larger
change with no user request behind it. Validation drops a quad found on a non-raster layer rather
than rendering something the compositor cannot express.

### 3. Rendering is an inverse homography in the existing fragment shader

`drawTextureLayer` computes the 3×3 inverse homography (document px → layer px) on the CPU, once per
draw, and uploads it as `uInverseHomography` alongside a `uUseHomography` flag. The shader takes the
projective branch only when the flag is set:

```glsl
vec3 h = uInverseHomography * vec3(docPx, 1.0);
if (h.z <= 1e-6) { outColor = base; return; }   // behind the horizon
vec2 layerPx = h.xy / h.z;
```

then continues into the unchanged bounds check and UV computation. Rotation-only and untransformed
layers keep the cheaper existing branch verbatim. The bilinear/nearest filtering switch, which today
trips on non-trivial rotation or scale, additionally trips on a present quad.

The solver is a closed-form 4-point DLT (adjugate inverse of an 8×8 system reduced by hand to the
standard 3×3 basis-mapping composition). No numeric library, no new dependency, no WASM.

### 4. Degenerate quads are unrepresentable in committed state

A quad whose corners are collinear, self-intersecting, or whose homography has a near-zero
determinant produces division by ~0 in the shader and NaN geometry on the CPU. The rule is
**refuse, never clamp**:

- The interactive drag validates each candidate quad and keeps the last valid one — a degenerate
  drag simply does not move the corner.
- The model validator runs on load/parse; a malformed or degenerate persisted quad is **dropped**
  (the layer falls back to its offset/rotation/size), never repaired into an arbitrary shape and
  never allowed to reach the GPU.

### 5. Alignment and fitting stay AABB-naive (consistent with the rotation precedent)

`layerAlign.ts`'s align/center/anchor/fit/fill already operate on the raw `offset`/`size` box and are
blind to `rotation`. Quad layers inherit exactly those semantics — this ADR does not change align
math. The one exception is `layerBoundsToSelection`, which is *already* transform-correct via
`layerDocumentCorners`; it becomes quad-correct for the same reason.

Inheriting those semantics has to mean something visible, though, or every repositioning command
becomes a no-op on the layers this feature exists for. The rule is: **an offset write translates the
quad by the same delta; a size write does not touch it.** Translation commutes with a homography, so
carrying the delta is exact rather than approximate, and it applies uniformly to Move, arrow-key
nudge, `setLayerOffset`, align, center, anchor, fit, fill, and the agent `set-position`. The
consequence to accept is that Fit and Fill *reposition* a warped layer without resizing it — the
honest reading of "the quad supersedes size". Resizing a warped layer is what its corner handles are
for, and Reset restores the affine box.

### 6. The agent surface is deliberately not extended

`agentLayerTransform.ts` exposes a closed six-operation geometry DTO (`set-position`, `rotate`,
`center`, `align`, `fit`, `fill`) over the active raster layer. This ADR does **not** add a
perspective operation to it. Granting an agent the authority to warp a layer projectively is a new
capability that would need its own closed grammar, invariant proof, and receipt — the ADR 0004–0008
pattern — and there is no request for it.

What this ADR *does* fix is the behavior of the existing six operations on a layer that already has
a quad. Silently applying an offset/rotation edit to a quad layer would either be ignored (the quad
supersedes those fields) or would have to drop the user's perspective without asking. Neither is
acceptable for a surface whose whole contract is "the next provider turn can observe what changed."
The rule shipped is:

| Operation | Behavior on a quad layer |
|---|---|
| `set-position` | **Allowed.** Translates all four corners by the same delta the offset moves. The quad is preserved; the observable position changes exactly as requested. |
| `rotate`, `center`, `align`, `fit`, `fill` | **Refused**, with the closed DTO's existing `handle-invalid` refusal reason. |

`set-position` is admitted because translation commutes with a homography: translating the quad and
translating the offset describe the same visual result, so the operation remains honest. The other
five are refusals rather than silent quad-drops because dropping a non-destructive transform the user
built by hand is a destructive act, and the destructive-bake rigor documented on
`agentRasterTransform.ts` is the standard this surface is held to. The refusal reuses
`handle-invalid` rather than introducing a new reason code so the closed refusal vocabulary — which
saved recipes and the agent-run journal both pin — does not grow.

### 7. Serialization is additive; interchange is lossy with a warning

- **`.gimpshop`**: `quad` is an additive, optional manifest field parsed with a default of "absent",
  following the `sourceSize` / `sourceProvenance` precedent. `PROJECT_VERSION` stays `1`: an older
  build reading a newer archive ignores the unknown key and renders the layer by its retained
  offset/size/rotation, which is a degraded but coherent document.
- **OpenRaster and PSD export**: neither format has a per-layer projective transform. Export emits a
  `perspective-not-exported` lossy warning beside the existing `rotation-not-exported` (ORA) and
  `display-transform-not-exported` (PSD) warnings. The flattened/merged composite in both formats
  stays visually correct — only transform *editability* is lost.
- **Import**: no source format carries a quad, so no reader changes.

## Consequences

**Positive**

- Corner-drag perspective and edge-drag skew become available on every raster and text layer, without
  baking pixels and without a new layer type.
- Masks, layer styles, clipping runs, and selection clipping follow the warp with no additional code,
  because they all reuse the one inverse mapping.
- The change is opt-in per layer: documents that never touch the transform tool are byte-identical.

**Negative / accepted**

- The layer model is no longer a pure affine box. Every consumer that reasons about layer geometry
  must go through `layerTransform.ts` rather than reading `offset`/`size` directly; consumers that
  read the raw box (align/fit) are now doubly approximate.
- Round-tripping through ORA or PSD loses the perspective as an editable transform.
- A strongly foreshortened edge can still alias: a quad is averaged for its longest edges, and there is no anisotropic
  sampling. (Amended 2026-12-16; v1 had no averaging at all. See the amendment below.)
- GLSL is invisible to `tsc`. The projective branch can only be verified in a browser, so it carries
  a mandatory manual verification checklist (quad + mask + layer style + inside a clipping run +
  under an active selection).

**Deliberately deferred**

- Per-corner numeric fields in the Properties panel (the panel shows presence + Reset only).
- A destructive "bake perspective into pixels" command.
- Group and adjustment-layer quads.
- Any agent capability to create or edit a quad.

## Alternatives considered

- **Destructive bake on commit** — resample the layer's pixels through the warp and write a new
  source texture. Rejected: it contradicts the non-destructive guardrail, is unrecoverable after a
  history purge, and compounds resampling loss on every adjustment.
- **A new `perspective` layer type** — rejected: it would fork the compositor, the Layers panel, the
  serializer, and every tool's targeting logic to express what is fundamentally a geometry field.
- **A general 3×3 matrix field instead of four corners** — rejected for the editing surface: corners
  are what the user drags, are trivially validated for degeneracy, serialize legibly, and cannot
  encode a non-invertible matrix by construction the way raw coefficients can. The matrix is derived
  from the corners at draw time and never persisted.
- **Vertex-stage transform (draw a warped quad instead of a fullscreen triangle)** — rejected: it
  would bypass the inverse mapping that masks, styles, and clipping all depend on, and would require
  each of those paths to grow its own transform.

## Amendment (2026-12-16): averaging when pixels are made smaller

Reading the four pixels beside each point skips the rest once a photo is drawn below half its size. Fine lines turned
into moiré and small lettering broke up.

### Image Size and crops to a set size

Both resize photos and masks with the export's filter: Lanczos over every source pixel, in linear light, with ringing
held to the range under the pixel. Enlarging still interpolates. `resampleWeights` gives the weights to the export, to
`resampleSnapshot` (small layers, on the CPU) and to `SeparableResampler` (the GPU, in strips of at most 8 MB), so the
three agree. A photo's colour counts by its alpha, so a cut-out edge takes nothing from the hidden colour beside it; a
mask's channels are filtered as they are. Turned crops and the nearest-pixel option are unchanged.

### Layers drawn smaller than their pixels

When a photo layer covers fewer document pixels than it has (by `size`, or by a quad's longest edges), the compositor
draws from an averaged copy of that size, made with the same filter. The mask is counted in the copy's alpha. A copy
whose edges fall on whole document pixels is drawn pixel for pixel; a turned or warped one is interpolated. Its colour
is kept multiplied by its alpha and divided after that, so a cut-out edge stays clean however the layer sits. Styles,
clipping and the export all draw from the copy, so they agree with the screen. Layers at their own size or larger are
drawn exactly as before, and nothing is written to the document.

One copy per layer is kept. Together they may hold as many bytes as the open photos do, at least 256 MB, and never more
than an eighth of the machine's memory or 1 GB; a browser that does not tell its memory counts as a 4 GB machine. Past
the limit a copy is made again for each composite, which is slower and looks the same. Closing a document drops them.

While a handle is dragged to resize or distort a layer, its copy would need a new size every frame, so the canvas draws
that one layer straight from its pixels and averages it again on release. Exports and readings made during the drag are
averaged. Turning and moving keep the copy they have.

A painted region grows by the filter's reach before it is replayed. Masks of groups and adjustment layers are
document-sized and need no copy.

Documents saved earlier look smoother where a layer is placed small, on screen and when exported. Saved Looks and method
results keep their pixels. Keep checks that a photo still draws as its saved picture, so
`readEarlierCompositePixelsSrgb` draws the old way for that check alone.

### The rim of a turned layer (2026-12-24)

A layer that is turned, skewed or set in perspective covers part of the pixels its edges cross. Each such edge fades over
one document pixel, by the distance of the pixel's centre from the edge, in the one place where a layer is drawn, so the
canvas, export, thumbnails, merge and flatten agree. Edges that run along the pixel grid have no steps and stay whole
pixels, between pixels too. So does an edge with every pixel of the photo inside it: a straightened photo stays opaque to
its border.

Two pixels covered in part never add up to a full one, so where two turned layers meet along one line (a cut-up photo
turned as one) each pixel there goes to one of them, as before. A layer's rim therefore depends on its neighbours, and
`sharedRimKey` belongs in the key of everything that keeps its drawing.

A picture made of several draws would show each one through the next at the rim: white paper around a red overlay or
around a photo clipped to it. `RimPainter` draws such a picture with the rim's pixels filled and fades it once. A clipping
run without styles, and a layer closed by an opaque outside stroke, need no more drawing than before. Other styles over
the layer cost one more pass, and a clipping base with a shadow, a glow or a stroke past its rim is drawn twice.

`readEarlierCompositePixelsSrgb` draws the stepped rim again for a document with a turned layer, and the sampling from
before 2026-12-16 for one without. A photo with a turned layer and a small one saved before 2026-12-16 had both: when
neither drawing matches, Keep asks for that one too (`beforeAveraging`), only for a result made before that change.
Every comparison is exact, so a photo that differs in any visible pixel is still refused.

### The canvas below 100%

Each screen pixel averages the document pixels beneath it, weighted by alpha. The average starts a fifth narrower just
below 100%, because a full-width one looks softer there. At 100% and above the canvas is unchanged. Previews that sample
the composite for statistics, thumbnails, and the mask view still read four pixels.
