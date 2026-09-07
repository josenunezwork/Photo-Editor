# CP10 native tile evidence — implementation checkpoint

## Delivery boundary

Pure resource helpers are f025b787. Native readback and same-candidate preview
cadence ports are 153bfea3. Packed-word numeric correlation is d72da267. Metadata limits and original owner/callback snapshots are 136227f7. Reentrant cancellation/currentness checks are 54b2229c. These are
unmounted modules pending CP02/CP19 native host integration. They grant no publication
and do not promote the current source tier.

Focused source tests: 50/50 in 7 files; scoped ESLint and `npm run typecheck` pass.
The new tests cover strict256-grid coverage/edges, duplicate/missing tiles, native
format/alpha/finite envelopes, protected exact equality, fractional blend bounds,
mask orientation/polarity, private input copies, cancellation/currentness, cache
aliases/LRU accounting, 128-entry/256-lease metadata caps, original owner snapshots, exact reservation identity, independent proof/tab/session
ceilings, GL pack/read-framebuffer restoration and progressive/exact scheduling.

## Fresh native browser baseline

Command: `npx playwright test --config experiments/cp10/playwright.cp10.config.ts experiments/cp10/cp10-tile.agent-run.browser.spec.ts`.
Two serial backend cases passed in approximately 65 seconds on 2026-09-07T01:41–01:42Z
(September 6 local). Test implementation 153bfea3 plus the local diagnostic fixture.
GPU slot was exclusive among coordinated lanes; root continued CPU static checks.
Renderer reported ANGLE Metal, Apple M5 Pro. This is one observation per size/backend,
not a percentile, portable hardware claim or matched editor-lifecycle benchmark.

| Storage | Pixels | Total ms | Read ms | Numeric proof ms | Max tile stage ms | Reserved CPU peak bytes | Texture bytes estimate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| RGBA8 |92,160|90.3|49.1|28.0|61.6|2,088,960|368,640|
| RGBA8 |3,000,000|1,286.1|405.7|647.0|26.9|2,228,224|12,000,000|
| RGBA8 |12,000,000|5,302.3|1,761.4|2,560.8|27.2|2,228,224|48,000,000|
| RGBA8 |24,000,000|10,531.2|3,474.9|5,099.3|32.1|2,228,224|96,000,000|
| RGBA16F/Float32 |92,160|144.6|34.1|83.5|81.1|7,987,200|737,280|
| RGBA16F/Float32 |3,000,000|3,139.9|565.1|2,341.6|68.9|8,519,680|24,000,000|
| RGBA16F/Float32 |12,000,000|12,655.1|2,164.8|9,508.5|71.4|8,519,680|96,000,000|
| RGBA16F/Float32 |24,000,000|24,523.3|3,685.0|18,882.5|82.3|8,519,680|192,000,000|

The source of these values is retained under receipts/native-tiles-v1-*.json.
Each size proves every output channel: 24 MP means96million candidate channels,
plus validation/correlation of all four role carriers. The fixture renders an
opaque analytic outside/inside blend into one actual native texture, with a hard
horizontal protected boundary and a fractional mask column. Every tile is read
through the new GL helper, then consumed by the actual streamed numeric helper.
It uses one texture, scissored native draws, four reusable producer tile buffers,
a mask and the consumer's private copies. It does not allocate four full frames.

CPU peak is exact explicit reservation accounting, not measured RSS; driver/GL
and browser allocations are not included. Texture bytes are format×pixel estimates,
not measured VRAM. JavaScript `totalMs` includes allocation, rendering, readback,
proof, mask construction and cooperative timer yields; Playwright setup is outside
that value. `readMs` includes native synchronizing readback. `maxStageMs` spans one
tile's four draws/reads plus mask construction and proof, before yielding.

**The float browser stage target was not met in this baseline.** W0's Node-only
<=50ms hypothesis did not transfer to the actual browser byte-hash implementation.
The small first samples also include cold work and exceed 50 ms. No sample was removed.

## Bounded response to the observed bottleneck

d72da267 keeps every native byte covered but hashes four bytes at a time as explicit
little-endian words. Its non-authoritative correlation domain is now
`cp-numerical-tiles-v2`. Numeric bounds, role copies, exact protected comparisons,
coverage, cancellation and native source SHA semantics are unchanged. The added
regression changes reference/parent words in otherwise editable samples and requires
separate correlations. The old byte-domain receipts remain preserved above.

A matched native rerun is queued behind CP18/CP04. Until that completes, no browser
speedup or <=50ms stage qualification is claimed for this optimization.

## Native integration still required

See native-host-patch.md for the root-owned Compositor patch. A minimal per-tile
capture safely recomposites each role but does not qualify its performance. Efficient
role capture requires private retained targets under real GPU reservations or
proven region/scissor compositor semantics. The diagnostic's analytic shader is not
the application's full graph or effect catalog.

CP02 must bind actual graph-role captures, source/mask/context witnesses, final exact
display and private evidence tickets. `correlationDigest` is never sourceDigest or
nativeDigest; raw sha256-native-source-v1 remains unchanged. The full-buffer native
SHA allocation/order problem still needs its own qualified native solution.

24MP whole-photo pointwise qualification remains separate from regional tiers.
A copied 24 MP regional graph's estimated 772,435,456 resident bytes fails the 512 MiB
per-tab lifecycle allowance, although existing Keep's 1 GiB growth gate alone may
admit it. The new preflight retains both that distinction and the 512 MiB proof ceiling.
