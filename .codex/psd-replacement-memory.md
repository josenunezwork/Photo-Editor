# Bounded native verification for replacement history

The existing 1 GiB session admission limit refused a same-size unmasked pouch replacement before decode or staging. The source was 1,238 × 2,124 px; its retained session estimate was 386,752,289 bytes. Full before and after native history snapshots remain required.

Checked native restoration and both publication verifications compare the complete source and mask against the expected native snapshot using a single scratch buffer per texture. Its dimensions are the texture dimensions capped at 256 × 64, so even a tiny source uses no more scratch bytes than a full native carrier. The comparison preserves native storage, role, dimensions, row order and bytes, refuses context or GL errors, and preserves the prior GPU resource until the replacement verifies. Owner and method fences remain in force. Masked and resized replacement admission keeps its prior conservative estimate.

For same-size, unmasked, unscaled input, admission retains 20 bytes per old and new pixel for command history. The initial working envelope is 64 bytes per old and new pixel, plus four maximum float tile buffers, four encoded-file sizes and a scanline allowance. This conservatively covers the original native snapshot, probe and decoder surfaces, stage texture and sRGB check, retained replacement snapshot, candidate texture and possible rollback; buffers that may await collection are not credited. Replay reserves 32 bytes per old and new pixel plus four tile buffers for restoration, verification and compensation. The existing session limit is unchanged. Browser and driver internal allocation remains an estimate, as in the existing policy.

Focused tests must check complete odd-sized native source and mask coverage, late mismatches, scratch reuse, context-loss rollback, state restoration, capacity refusal before decoding, and existing replay and ownership recovery. The original pouch completed two prescribed same-size unmasked replacement cycles,
Undo/Redo and version 7 reopens in a 218.835-second verification workflow. Its
recorded document estimate was 386,752,289 bytes and history grew from zero to
105,180,480 and 210,360,960 bytes. These are not peak-memory or isolated latency
measurements; the 1 GiB limit is unchanged. Independent saved-archive and mechanics
and prescribed reflection visual review passed. Flat-color reflections remove
mirrored print and are not finished client artwork. Broader capacity and
masked/resized controls remain separate qualification work.
