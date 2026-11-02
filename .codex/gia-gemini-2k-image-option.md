# Trusted Gemini 2K image option

Accepted scope: trusted factory `imageSize?: '1K' | '2K'`; default 1K unchanged. No task-wire, CLI, global pixel, transport quota or budget expansion. 2K has separate execution identity and only the exact 2528 × 1696 3:2 carrier. Logical source 2400 × 1600 is centered at (64, 48), then cropped back with original protected RGBA and alpha.

Primary evidence checked 2026-11-01: https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-2.1 (131072 input / 32768 output); https://ai.google.dev/gemini-api/docs/image-generation (2K 3:2 2528 × 1696, 1680 image tokens); https://ai.google.dev/gemini-api/docs/pricing (standard input $1.50/M, image output $30/M, text/thought $7.50/M; 2K image $0.0504). Conservative ceiling: 131072*1.5 +32768*30 +32768*7.5 +1680*30 = 1475808 micros, below unchanged 1500000 hold. Tools/grounding remain disabled; uncertainty retains full hold.

The private JPEG profile checks exact carrier geometry before allocation and independently inside the worker. Existing 1K 2MP/64MiB codec limits remain unchanged. 2K uses a 4.3MP codec ceiling behind exact 4287488-pixel geometry checks, and 128MiB tracked codec memory: worst four-component coefficient/plane/interleave/RGBA allocations are approximately 28 bytes/pixel = 120049664 bytes plus block rounding/tables; exceeding the bound fails closed. This is a codec allocation bound, not an RSS guarantee. Existing parent worker heap/time/encoded-byte limits remain unchanged.

Only focused mocked adapter and real JPEG codec tests are authorized; no provider dispatch or credential access. Campaign guard must separately opt into exact 2K before any live canary. No quality claim follows from offline checks.

Validation: Node 24 existing binary `/Users/josenunez/.npm/_npx/387698761821791d/node_modules/node/bin/node`, Vitest exact two focused files: 14/14 passed (4.02 seconds). `git diff --check` passed. Initial existing PATH Node 26 run found decimal-megapixel floating rounding at exact 4.287488; the 4.3 codec bound plus exact carrier guards fixes it. A subsequent Node 26 run was interrupted while a large generic deep-equality assertion consumed time; the full-pixel assertion now uses byte-buffer equality. Accepted proof is the completed Node 24 run. No provider calls, key access, long suite or browser checks.

## Documented 1K carrier audit

On 2026-11-02 the API evidence owner checked the complete Nano Banana 2.1 1K
aspect-ratio table in Google's primary [image-generation documentation](https://ai.google.dev/gemini-api/docs/image-generation)
and [generate-content image-generation documentation](https://ai.google.dev/gemini-api/docs/generate-content/image-generation).
All 14 entries match the adapter's existing CANVASES table, including 4:1 at
2048 × 512 and 1:4 at 512 × 2048. This audit supports no table correction or
symmetric dimension drift. The default 1K execution revision and isolated 2K
profile remain unchanged.

The evidence owner's ordinal 41 response is a completed HTTP 200 JPEG from the
correct model with an observed 2064 × 512 frame. Its raw image SHA-256 is
`c8b0792141492529e0e624d88b769d4bd334eaf190a5294b33840a11d971693e`.
That is an off-table provider response, not proof of documented 2064-pixel output,
source alignment, or matching portrait behavior. Historical failed outputs and
full reservations stay retained; they are not reinterpreted as admitted results.
Any alternate transport profile requires a separate explicit policy decision.

Focused regression coverage uses the complete 1704 × 365 logical source centered
at (172, 73) in the documented 2048 × 512 carrier, plus the symmetric documented
portrait case. It verifies exact padded source and mask-guide coordinates, native
crop restoration and protected alpha, actual JPEG header admission, and rejection
of off-table geometry. Existing exact-fit, padded and isolated 2K cases remain.
No tolerance, rescaling, crop-alignment guess, cost change or provider call is
introduced by these regressions.
