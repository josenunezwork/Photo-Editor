# CP10 native join proposal (root-owned Compositor; no shared edit)

Pure helpers: f025b787. The bounded native readback module exports
`readCreativePartnerNativeTileV1(input): boolean` with `gl`, private `texture`, exact
256-grid `tile`, caller-owned `target`, shared `pool`/exact `lease`, `signal`, and
`isCurrent`. It allocates an FBO but no pixels. Destination bytes are erased on
failure. It keeps READ/DRAW framebuffer state separate and restores PACK alignment,
row length, row/pixel skips and pixel pack buffer. It checks texture generation,
context, exact storage and currentness around synchronous readback.

The minimal root-owned Compositor patch is an **async, lazy-imported** method next
to captureCreativeNativeSnapshot. Its shape is:

```ts
async captureCreativeNativeTileInto(
  document: Document,
  input: Omit<CreativePartnerTileReadbackInputV1, 'gl' | 'texture'>,
  sourceLayerId?: string,
): Promise<boolean> {
  const { readCreativePartnerNativeTileV1 } = await import('./gl/creativePartnerTileReadback');
  if (input.signal.aborted || !input.isCurrent() || this.isContextLost()) return false;
  const texture = sourceLayerId ? this.resources.getTexture(sourceLayerId) : this.composite(document).texture;
  return texture !== null && readCreativePartnerNativeTileV1({ ...input, gl: this.gl, texture });
}
```

`CreativePartnerTileReadbackInputV1` is a type-only import. Catch native failures
at this method or the existing CP02 refusal boundary. The exact type of a missing
composite texture should be reflected in the boolean branch. Root must check that
the async entry remains lazy in the installed artifact graph.

This minimal seam safely recomposites before each requested tile. **It is not a
performance claim:** four roles across384 tiles can mean1536 full composites on
a24MP document. Qualification must measure that cost. The performant follow-up
needs private retained role targets with concrete GPU reservations, or bounded
native scissor/region compositing proved equivalent to the full compositor. A
retained Texture reference alone does not prevent FBO-pool reuse; resource
ownership must prevent release/reuse until every tile finishes, aborting on
context/source/graph drift. Do not hold four24MP copied textures opportunistically.

CP02 owns role provenance, accepted mask identity and final frame/evidence ticket.
The numerical helper's `cp-numerical-tiles-v2` correlation is neither a source SHA
nor native candidate SHA. Existing full-buffer sha256-native-source-v1 cannot be
replaced with a tile checksum. Options needing explicit follow-up ownership are
an additive canonical tiled SHA domain or a proven incremental raw SHA reader in
exact global native byte order. A bounded row strip can preserve raw SHA ordering,
but its bytes and conversion/scratch must be charged to the same working pool.

Native browser experiment planned here qualifies actual tile readback and numeric
coverage only. Source/graph publication,24MP full editor lifecycle, Keep/Undo/Redo,
new source algorithms and resource-tier promotion remain separate release gates.
