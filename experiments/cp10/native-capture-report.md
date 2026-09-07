# CP10 real compositor capture and exact raw SHA parity

Observed 2026-09-07 02:45–02:46 UTC on ANGLE Metal, Apple M5 Pro. Product seam
`dcd50b60` plus `84ff84bd`; experimental census added immediately before the run.
Command:

```sh
npx playwright test --config experiments/cp10/playwright.cp10.config.ts experiments/cp10/cp10-tile.agent-run.browser.spec.ts --grep 'captured compositor'
```

**2/2 passed, 10.2 seconds total.** Each backend tested a nonuniform opaque uploaded
257×259 image with partial edge tiles, then 2000×1500 (3 MP). Each case captured the
actual source document and an actual native exposure adjustment document. Complete
streamed source SHA exactly matched historical raw source-layer SHA; the identity
composite matched that source SHA. Complete candidate SHA exactly matched an
independent full native snapshot hashed with WebCrypto. No tolerance was added.

Two complete hashes required exactly two compositor calls: one per retained graph,
none per tile. The first captured source remained valid through composition and
capture of the second graph. Cloned tickets failed. Explicit release, invalidation,
AbortSignal cancellation and renderer disposal removed captured ownership. The
fixture observed all texture allocations being deleted after renderer disposal.

GL sentinels verified independent READ/DRAW framebuffers, VAO, active texture unit,
viewport, scissor and enable state, color mask, unpack/pack buffers, alignments,
row lengths and row/pixel skips across capture and reads. The guard also restores
program and 2D/3D bindings; explicit non-default texture/program sentinels and actual
context-loss browser dispatch remain additional tests (unit context loss passes).

| Backend / extent | Two captures ms | Source SHA ms | Candidate SHA ms | Stream reservation bytes | Peak tracked native texture bytes |
|---|---:|---:|---:|---:|---:|
| RGBA16F / 257×259 | 107.6 | 103.4 | 18.4 | 2,102,272 | 2,662,520 |
| RGBA16F / 3 MP | 8.8 | 609.3 | 490.5 | 9,241,600 | 120,000,000 |
| RGBA8 / 257×259 | 13.0 | 54.2 | 28.6 | 526,336 | 1,331,260 |
| RGBA8 / 3 MP | 4.3 | 225.4 | 206.4 | 2,311,168 | 60,000,000 |

These are single observations, with initial lazy-import/JIT effects in the first
extent. Capture timings enqueue GPU work; readback timings include synchronization.
They are not stable latency percentiles or a causal comparison with old stage time.
No GPU finish is inserted to manufacture a separate device-only render time.

At 3 MP float, the captured-stage main allocation estimate was 24 MB source, 24 MB
idle pool, 48 MB two captures and 24 MB remaining accumulator: 120 MB total. There
was no effect cache, mask or selection in this source fixture. Forced RGBA8 uses
half those texture bytes. A pass-through census of actual texImage2D/texImage3D and
deleteTexture calls independently observed the same five-texture peak and no
unclassified allocation calls. Receipt `textureCensus.allocatedBytes` is the later
post-release/post-abort state (three textures); `allocation` is the two-capture
state. These are dimension/format-derived storage estimates, not VRAM/RSS or driver
overhead telemetry. History/mask/selection counters have focused unit coverage;
the fixture does not claim history or regional accounting qualification.

The stream itself reserves one full-width 256-row strip, one 256×256 native tile
and fixed hash-state allowance. It never asks for a full native CPU snapshot.
The parity test deliberately does allocate full native oracle snapshots and a
12 MB sRGB upload fixture at 3 MP; those oracle allocations and WebCrypto copies
are outside `peakReservedCpuBytes`. Thus the measured reservation is not a total
CPU-memory measurement of the fixture or a measured full application memory peak.

The canonical algorithm remains `sha256-native-source-v1`: standard raw-byte SHA,
not a new tiled domain. Both native storage formats were byte-identical to the old
route at both tested extents. The SHA unit vectors independently match Node crypto,
including partial-block boundaries and a million-byte vector.

**Remaining product gate:** CP02 must integrate the private capture/stream route
with actual source, graph/frame/mask witnesses, proof, Keep and resource lifetime.
This report does not promote the 3 MP admission cap or qualify 12/24 MP whole-photo
or regional product tiers. It does not prove public-photo aesthetic quality,
provider behavior, progressive display or the universal 50 ms task target.
