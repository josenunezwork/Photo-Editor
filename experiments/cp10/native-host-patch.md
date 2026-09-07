# CP10 private native capture join

The earlier per-tile recomposition proposal is superseded and must not be used.
Commit dcd50b60 implements one real composition per private captured frame, then
bounded readback into caller-owned buffers. No full-frame CPU carrier is created.

`Compositor.openCreativeNativeCapture(document, { signal, isCurrent,
maxRetainedBytes })` asynchronously loads the engine-private capture implementation,
settles the graph once and transfers ownership of its exact accumulator FBO. The
compositor creates its missing accumulator only when later rendering requires it.
The ticket exposes dimensions, native storage and retained allocation bytes, never
a texture or framebuffer. Capture state is restored around composition.

`readCreativeNativeCaptureTileInto(ticket, { tile, target, pool, lease, signal,
isCurrent })` restores READ framebuffer and pixel pack state, reads an exact tile
of at most 256 by 256 into reused storage, and erases rejected output. It performs
no composition. The registry checks exact ticket identity, native texture mutation,
source witness, context and caller currentness. Abort, compositor invalidation,
clear and disposal revoke captured allocations; explicit release is idempotent.
Intentional graph-role compositions must not invalidate between held captures.

At most four captures and 512 MiB of captured texture storage may be retained.
This independent capture bound is not a total GPU ceiling. Existing document/tab
512 MiB, session/history 1 GiB and proof CPU 512 MiB admission remain separate.
Four 24 MP float captures need 768 MB and are refused. Whole-photo and regional
qualification must remain separate; the adapter owns exact actual resource joins.

The lazy Agent module `resources/nativeSourceDigest.ts` streams standard SHA-256
in the existing native global lower-left byte order. It reassembles each grid row
into one full-width strip, hashes bounded chunks, yields cooperatively and checks
cancellation/currentness around every await. No metadata framing or tile checksum
is substituted: the algorithm remains `sha256-native-source-v1`. At 6000 by 4000
float readback the explicit strip, tile and hash-state reservations total
25,625,600 bytes. This is allocation accounting, not process RSS or GPU telemetry.
Opaque alpha and finite native values are checked exhaustively. Negative finite
source HDR values remain supported; regional numerical proof retains its separate
closed envelope.

`creativeNativeAllocationStats()` reports main resource/history textures, masks,
selection, pool, remaining accumulators, effect cache and retained captures without
exposing handles. Estimates use dimensions and native formats and are queried only
on demand. Driver overhead and incidental presentation allocations remain separate.

35 focused unit tests pass for capture ownership, independent SHA vectors, partial
tile byte order, cancellation, allocation admission and accounting. Real compositor
parity and product 3/12/24 MP lifecycle proof are subsequent qualification gates.
CP02 owns source/frame/mask witnesses and final native proof/Keep tickets; CP10
numerical correlation is never source SHA or native candidate SHA.
