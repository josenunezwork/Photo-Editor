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

## Fresh matched packed-word run

The same command passed both backends in 36.7 seconds on
2026-09-07T02:02Z (September 6 local), with the coordinated GPU slot exclusive.
The implementation checkpoint is 49576434 (product through 54b2229c); relative to
the baseline, packed-word correlation and the documented owner/count/reentrancy
hardening changed. Fixture geometry, shader, capture path and yield strategy match.
Raw results are receipts/native-tiles-v2-*.json. No failed or slow sample was removed.

| Storage | Pixels | Total ms | Read ms | Numeric proof ms | Max tile stage ms | Reserved CPU peak bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| rgba8 | 92,160 | 43.0 | 17.5 | 18.9 | 24.8 | 2,088,960 |
| rgba8 | 3,000,000 | 944.0 | 461.7 | 262.5 | 42.1 | 2,228,224 |
| rgba8 | 12,000,000 | 3,111.1 | 1,218.8 | 972.7 | 18.7 | 2,228,224 |
| rgba8 | 24,000,000 | 6,352.1 | 2,583.8 | 1,932.1 | 22.0 | 2,228,224 |
| rgba16f-float32 | 92,160 | 60.4 | 15.0 | 33.1 | 34.1 | 7,987,200 |
| rgba16f-float32 | 3,000,000 | 1,439.8 | 422.5 | 796.4 | 33.1 | 8,519,680 |
| rgba16f-float32 | 12,000,000 | 5,872.6 | 1,799.0 | 3,151.1 | 35.9 | 8,519,680 |
| rgba16f-float32 | 24,000,000 | 11,917.6 | 3,828.8 | 6,246.8 | 69.7 | 8,519,680 |

The 24 MP float fixture total fell 51.4% (24,523.3 → 11,917.6 ms); its numerical
proof phase fell 66.9% (18,882.5 → 6,246.8 ms). Native read time changed from
3,685.0 to 3,828.8 ms, so the improvement is not a claim that readback became faster.
The 24 MP byte fixture total fell 39.7% and its proof phase fell 62.1%.
These are matched observations from one run per implementation, not stable device
percentiles or a whole-application latency measurement.

Seven of eight size/backend samples now have maximum observed tile stages below
50 ms. **The 24 MP float maximum remains 69.7 ms, so the universal 50 ms stage target
is still unqualified.** No cause is assigned to that long stage. Per-tile distribution,
more repetitions, CPU worker qualification and real compositor workload measurement
remain follow-ups; lowering tile dimensions casually could multiply native readback
and recomposition overhead. Explicit buffer reservation peaks are unchanged.


## Native integration still required

The W1 measurements above are historical analytical native-tile measurements.
They do not qualify the application's full graph or effect catalog. The earlier
per-tile recomposition proposal is superseded by the private retained FBO capture
seam in dcd50b60; see native-host-patch.md. It composes once per role and streams
exact legacy raw SHA with a bounded row strip. Focused unit proof is complete;
real compositor parity and the CP02 product lifecycle join are still pending.

CP02 must bind graph-role captures, source/mask/context witnesses, exact display and
private evidence tickets. Numerical `correlationDigest` is never `sourceDigest` or
`nativeDigest`; the raw `sha256-native-source-v1` algorithm remains unchanged.

24MP whole-photo pointwise qualification remains separate from regional tiers.
A copied 24 MP regional graph's estimated 772,435,456 resident bytes fails the 512 MiB
per-tab lifecycle allowance, although existing Keep's 1 GiB growth gate alone may
admit it. The new preflight retains both that distinction and the 512 MiB proof ceiling.

The current numeric HDR profiles intentionally retain the existing finite [0,16]
channel envelope and opaque alpha. CP02's later native sharpen regression identified
negative HDR values as an additional catalog question; these helpers do not silently
widen that envelope. A filter-specific bound needs explicit native algorithm/parity
qualification. Shape/format support in the fixture is not full filter-catalog support.
