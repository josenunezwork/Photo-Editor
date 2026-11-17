# Native editing above the GPU texture limit (plan, 2026-11-17)

Status: deferred. Report-only lane `tiledplan` (Codex gpt-6.1-sol) against 257f29b91; no product code. Kept verbatim below as the handoff for a future programme.

```text

Branch: cx/tiledplan
Inspected revision: 257f29b915ade263c4641c9b34022bdc71e828ec
Report date: 2026-11-17
Changes / commits: none. Worktree was clean before and after the investigation.
This is a design and a throwaway measurement, not a completed native editor.

1. Recommendation and scope

Make the raster backing paged, then make rendering a bounded region request. Keep
Document dimensions, layer transforms, adjustment nodes, command ids, recipes,
History semantics and the existing image math. A full-size document must never
require a full-size GPU texture, render target, selection texture or backup.

Use 256 x 256 canonical pages, matching the storage/History grid already present.
Coalesce work into at most 1024 x 1024 output jobs when the dependency budget permits;
these are two different sizes. Use the current executor's shaders and pass ordering,
with an explicit global coordinate frame and a common source-sampling abstraction.
Do not write a second independent implementation of all the effects.

Bounded local filters can initially gather a padded rectangle into a temporary
texture and reuse most of the executor. For a footprint that does not fit, execute
individual passes against paged sources instead. Warps use mapped page access;
forcing a whole-image source texture for those eight operations is not an acceptable
fallback. The final native feature is not ready until all 62 registered adjustment
operations, masks, groups, clipping, layer styles, paint/select, compare and export
use this path end to end.

Display uses an on-device source pyramid and scaled operations below native detail.
At 100% / greater detail, paint footprints, pixel inspections and export use native
pages. Fitted rendering is a preview approximation, especially for nonlinear and
procedural effects; it is not a promise that applying an operation to a downsampled
image equals downsampling its native result. Keep stores native-unit operations,
not the fitted pixels. Exports and native detail execute the native graph.

2. What the current code actually does

- src/engine/Compositor.ts:960-1044 uploads the entire TexImageSource into RGBA8,
  converts it into one full-size linear RGBA16F layer, and deletes the upload
  texture. uploadPixelsToLayer has the same whole-source allocation assumption.
- src/engine/ResourceManager.ts:293 returns one Texture per layer. Masks are also
  whole textures. updateSelectionTexture at :547 allocates a whole R16F selection
  on float-capable devices; the live model in src/model/Selection.ts:37 stores one
  whole Float32Array. Merely tiling the layer upload leaves both of these blockers.
- src/engine/Compositor.ts:2086 and :6600 allocate document-sized accumulators.
  The existing incremental region path scissors/reuses those full-sized targets;
  it does not permit a document larger than a texture. Group, adjustment, clipping
  and style intermediates likewise need region-sized targets.
- src/engine/ops/opSpatialClass.ts already exhaustively classifies all 62 ops and
  sums bounded reaches for dirty-region invalidation. Its unbounded result means
  “fall back to a full composite” today, not “impossible to tile.” Its Gaussian
  reach follows the interactive pyramid, not the exact-export kernel.
- src/engine/ops/executor.ts:1147 selects the exact direct Gaussian when
  exactSpatialOps is set; otherwise it uses the pyramid above sigma 8. The plan
  must carry quality mode through dependency calculation and cache identity.
- src/engine/askDraftPreview.ts has useful pixel-parameter scaling, viewport
  windows, and explicit NON_WINDOWABLE_UV_OPS. It also proves that a global origin
  is not consistently supported by all shaders yet. A tile-local uResolution or
  gl_FragCoord would restart noise, dither, pixel blocks, centers and patterns.
- src/engine/Compositor.ts:1889 comparison retains a screen-size before capture,
  but still obtains it through full-size composites. The screen capture is useful;
  it does not remove the native source/composite allocation.
- src/engine/gl/rawTextureTileSnapshot.ts:1-36 and
  src/ui/canvas/pixelOps/regionTileHistory.ts already retain exact raw tile pairs
  with storage discriminators and top-left coordinates plus glY. History can spill
  and hydrate them. Capture/restore still addresses a full backing texture, and
  beginLazyLayerBackup / beginLazyMaskBackup still allocate full backup resources.
- src/lib/platform/tileStore.ts:20 uses 256 px RGBA8 RasterTiles. scanLayerTiles at
  :1194 bounds decoded chunks to 64 tiles but scans the whole manifest. A region
  reader needs address-indexed fetches, not a full scan per visible tile.
- src/lib/library/projectDocuments.ts:1317 limits a comparison crop to 1600 px.
  With resourceRefs present, :1339 calls loadResourceBuffer, which at :884 loads
  and decompresses the entire content-addressed resource before cropping. Only
  the legacy tile-manifest branch streams tiles, and it still scans all of them.
- src/lib/platform/recoveryResourceHash.ts:3 currently supports rgba8 / mask8,
  not native half-float resources. Existing Library snapshots are not by themselves
  a ready-made exact RGBA16F live page store.
- src/ui/canvas/snapshot/exportRegions.ts:281 reads strips asynchronously but
  allocates a whole RGBA8 result at :287. Compositor regional readback still first
  composites a full document. PNG and TIFF writers currently take whole buffers;
  TIFF is single-strip. These paths must become streaming to bound export memory.
- src/lib/image/open.ts:154 fits decoded dimensions to the texture limit.
  Full-resolution import and geometry admission have further texture-size checks
  in CanvasView. src/lib/dimensions.ts:3 caps projects at 16384 px independently
  of device capabilities. It is not enough to remove one upload refusal.
- src/engine/gl/fboPool.ts:22 caps old idle allocations, with a 128-acquisition
  exemption for recent work. That is not a global cap on live plus cached GPU
  memory; the measurement below reaches 474 MiB on 2048 px padded blur jobs.

3. Measurements on this Mac

Files retained beside this report: probe.mjs, results.json, probe.log.
No photograph, screenshot, decoded crop or fixture filename was retained. The script
locates a real photograph by its dimensions and reads it in place. Network access
from the probe page is restricted to the local Vite server. No provider is involved.

Browser: Chromium 149.0.7827.55, headless, one browser/context/page, 1440 x 900.
Renderer: ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified Version).
MAX_TEXTURE_SIZE = 16384.
MAX_RENDERBUFFER_SIZE = 16384.
MAX_VIEWPORT_DIMS = [16384, 16384].
MAX_ARRAY_TEXTURE_LAYERS = 2048.
EXT_color_buffer_float and EXT_disjoint_timer_query_webgl2 are available.
GMAN_webgl_memory is not available.

Real JPEG dimensions after decode: 5792 x 8688 = 50,320,896 pixels.
One native createImageBitmap decode: 208.8 ms.
This photo exceeds an 8192 px machine's limit, but does NOT exceed this Mac's
16384 px limit. None of the inspected open-photo fixtures exceeds 16384 px.
This is a real 50 MP tiled workload, not an actual beyond-hardware-limit editor run.

The script uses production Compositor.uploadImageToLayer and OpExecutor.applyEffects.
It crops decoded bitmaps without Canvas 2D, converts each to linear RGBA16F through
the production shader, then executes the named op. Source and intermediates are
released/reused as the job advances. Three full-photo traversals per case; entries
below are medians. The first traversal includes per-executor program compilation;
the later two use warm programs. No claim of isolated machine load or portable speed.

Core  Halo  Op / parameters                  Tiles  GPU upload  GPU op    Peak textures
1024     0  Exposure +0.5                       54     22.0 ms    7.3 ms      31.7 MiB
2048     0  Exposure +0.5                       15     27.0 ms    6.7 ms     120.7 MiB
1024    27  Gaussian sigma X=Y=8                54     24.8 ms  188.5 ms     127.7 MiB
2048    27  Gaussian sigma X=Y=8                15     38.1 ms   97.4 ms     473.7 MiB
1024   131  Exact unsharp sigma=40, scale=.5    54     27.1 ms  347.8 ms     170.8 MiB

Median CPU bitmap-crop totals: 25.5, 17.8, 26.5, 18.5, 34.0 ms respectively.
Median CPU upload submission totals: 32.7, 28.5, 34.0, 25.5, 43.1 ms.
Median CPU op submission totals: 2.5, 0.6, 2.5, 0.9, 2.3 ms.

GPU values are EXT timer queries collected separately after EACH upload and op,
with a GPU fence between stages. This avoids overlapping queued Metal query
intervals, which produced misleading summed elapsed times in an initial probe.
Profiling wall totals including crop, submission, fence/query polling and scheduling
were 618.5, 247.2, 796.9, 337.3 and 916.7 ms. These intentionally serialized profiling
times are not estimates of production pan/zoom latency. Timer scopes include upload
conversion and the executor's passes; they do not include decode, full layer-tree
composition, export readback, compression, History or IDB persistence.

Padded input work is 1.000x, 1.000x, 1.099x, 1.044x and 1.522x the photo area.
The last figure shows why summing every effect's halo into one giant tile is costly.
GPU op timer ranges (three passes):
- 1024 exposure: 6.95–9.96 ms.
- 2048 exposure: 6.11–7.68 ms.
- 1024 Gaussian: 179.19–189.31 ms.
- 2048 Gaussian: 96.99–99.90 ms.
- 1024 exact unsharp: 337.17–348.40 ms.

“Peak textures” is instrumented WebGL 2D texture allocation accounting: dimensions
x bytes per internal format, including source, temporary upload, pooled targets and
small compositor textures, updated on allocation/reallocation/deletion. It is NOT
physical VRAM residency, driver padding, browser-decoder memory, or total unified
memory. The GPU process RSS sampled 125.2–189.2 MiB; that is a separate process-memory
observation and must not be presented as VRAM. Physical driver residency is not
exposed by this WebGL context. Final accounted textures: zero; GL error: zero;
context lost: false. Browser and private Vite server were stopped.

One full 50.32 MP RGBA16F source alone is 383.9 MiB. A source plus two accumulators
is about 1.125 GiB before masks/effects/upload/History. A 100 MP source alone is
762.9 MiB. Native paging is necessary even when the maximum edge fits this GPU.

Seam proof: on a 2048 x 1536 real-photo window, four 1024-core crops with 27 px
padding, Gaussian sigma=8, compared to one larger padded production render.
12,582,912 native float channel values compared; maximum absolute difference = 0,
including the horizontal/vertical tile joins. This tests one opaque-photo operation,
not all 62 ops, transparency, pyramid filtering, export encoding or an editor UI.
An initial mismatch was a probe bug: GPU rows are bottom-up after the production
upload's Y flip. The final probe reads the correct glY and reverses readback rows.

4. Runtime and data contract

Introduce a logical RasterBacking handle rather than exposing a Texture as the only
possible source. A backing identifies document/layer/role, native dimensions, format,
immutable content version, typed 256 px pages, and a complete manifest. It offers
bounded readRegion/readPages and transactional writePages. All coordinates at public
boundaries are integer top-left source pixels. Convert to lower-left GL coordinates
in one helper; do not distribute ad-hoc flips through tools and shaders.

Canonical source pixels are linear, straight-alpha RGBA16F. Evict them as exact half
words, never by re-encoding sRGB8 or taking a browser canvas screenshot. Keep the
original compressed file/provenance where the current model requires it, but decode
and normalize it once; the native backing is the editing truth. Resource masks keep
their existing RGBA8 precision/semantics (compact mask8 storage is possible when the
channels are provably redundant). CPU selections remain exact Float32 values with
uniform empty/full defaults and sparse typed pages; the GPU mirror keeps current
R16F precision. Do not silently quantize selection History to 8-bit.

Reuse the storage transaction/integrity/spill mechanisms, with a typed paged resource
manifest and a region index. New format identifiers and checksums include format,
byte order, dimensions and content. A manifest commit follows successful page writes;
a missing page, stale revision, bad checksum, storage failure or context loss never
counts as a completed resource. Old Library/recovery/project formats continue to
read. Do not relabel an existing version or reinterpret existing rgba8 CAS payloads.
Select the next supported project format version deliberately; project versions are
already greater than 2, so do not hard-code an assumed “v2 migration.”

Expose a renderRegion(graphRevision, quality, level, docRect, signal) service.
It returns region pixels/texture plus exact region, level, version and completeness.
A result is not a mutable document resource. The model still has full dimensions;
no fake smaller Document or layer source is published during native import.

Cache key: document identity + immutable raster/selection/mask revisions + source
page versions + enabled node hashes/opacity/LUT digest + graph stage + region + LOD
+ full coordinate frame/transform + preview/exact mode. Context generation belongs
in GPU handles. A stale job may populate an immutable old cache entry but cannot
publish into the current viewport/document or become a current export witness.

5. Dependency planning and all operations

Give every registered op a tile contract with source domains, pass graph, edge rule,
coordinate needs and quality-dependent support. Keep the type-key exhaustiveness
that opSpatialClass and registry already enforce. Dirty influence and backward input
demand are related but different contracts; warps need both. An old null reach must
never fall back to allocating a full native image.

For bounded filters, build each output from the upstream graph INCLUDING neighbouring
pages. Discard the apron and write only the non-overlapping output core. Overlapping
output writes or blending tile edges hides mistakes rather than producing the same
math. Preserve current abyss rules at the true image boundary only: Gaussian and
most neighbourhood filters clamp, Distort-family operations return transparent black
outside their domain, while kaleidoscope/spread/radial/glitch retain their own clamp
behavior. A page border is never an image boundary.

Support below is a conservative isotropic halo in source pixels unless stated.
The extra 1 px is the existing conservative rounding/bilinear guard. A zero-radius
identity can use zero support explicitly. Use per-axis rectangles internally.

Gaussian helpers:
  n(s) = ceil(6.5*s), then increment n if it is even, h(s) = (n-1)/2.
  Current exact export uses min(1024,h(s)).
  At a reduced pyramid axis with L levels and residual sigma r,
  existing conservative reach is 2^L * (gaussianHalf(r) + 3).
  At L=0 it is gaussianHalf(s). Add 1 for conservative planning.
  Plan L, residual sigma, global level origins and padded dimensions from the FULL
  logical source, not the dimensions of whichever edge tile happened to run.

Operations / support / parameters:
- Gaussian blur: per-axis Gaussian support for stdDevX/Y. sigma=8 needs 27 px;
  sigma=300 exact needs 976 px; existing pyramid bound at sigma=300 is 1153 px on
  ordinary large dimensions. Do not reuse the preview bound as the export kernel.
- Sharpen: Gaussian support for stdDev (default .75 => 3 px).
- Unsharp mask: Gaussian support for stdDev (default 3 => 11 px; max 40 exact =>
  131 px; preview pyramid bound at 40 => 153 px).
- Glow: Gaussian support for radius; bright-pass and final mix are pointwise.
- High pass: Gaussian support for max(.5,radius).
- Clarity: Gaussian support for max(1,radius).
- Tilt shift: Gaussian support for max(0,blur); focus-band coordinates stay global.
- Shadows/highlights: Gaussian support for shadowsHighlightsRadius(node,FULL w,h).
  Auto sigma is min(w,h)*.05, clamped to [.1,1500], evaluated once before tiling.
- Subject-safe masked Gaussian: identical spatial support on source AND mask-weight
  branches, including the transparency branch; its resolve is pointwise. The fixed
  regional sigma=8 primitive uses the same 27 px conservative support.
- Box blur: max(clamp(round(radiusX),0,50),clamp(round(radiusY),0,50))+1; max 51 px.
  Its strided implementation needs globally phased sub-blocks and real-axis edges.
- Motion blur: ceil(max(0,distance)/2)+1; max 51 px at registered distance 100.
  Preserve sample phase/order and its strided prepass; do not restart at tile origin.
- Spread: ceil(max(0,amountX,amountY))+1; max 51 px. Hash uses global position/seed.
- Pixelize: max(clamp(round(sizeX),1,96),clamp(round(sizeY),1,96))+1; max 97 px.
  Better request the exact global blocks intersecting the output core, including
  fractional offsets and ratio margins. Local block origins produce visible joins.
- Emboss: ceil(max(0,depth))+1; max 11 px.
- Edge detect, comic, sketch: 2 px conservative support (3x3/Sobel reach + guard).
- Ripple, waves: ceil(max(0,amplitude))+1. Wavelength, phase, center and aspect
  refer to the full source, even though only a local displaced input is needed.
- Chromatic aberration: ceil(max(0,amount))+1; max 31 px. Fetch all channel taps.
- Oil paint: clamp(round(radius),1,6)+1; max 7 px. Carry the global axis position
  through the quadrant-statistics stages and their true-edge fallback strips.
- Scanlines: ceil(max(0,rgbOffset))+1; max 7 px; line phase is global.

The other 33 ops need no image halo: brightness-contrast, levels, curves, exposure,
threshold, invert-perceptual, invert-linear, desaturate, posterize, hue-saturation,
color-balance, selective-color, noise-rgb, noise-hsv, vibrance, color-temperature,
black-white, channel-mixer, solarize, vignette, gradient-map, 3d-lut, tritone, sepia,
photo-filter, color-fill, split-toning, film-grain, halftone, dither, lens-flare,
light-leak and clouds. Zero halo does not mean position independent: preserve native
pixel indices, normalized full-layer coordinates, global seed, aspect, resolution
and LUT identity. Histogram/auto-level commands use one streamed global reduction,
never a separate auto adjustment per tile.

The eight remaining ops are mapped-demand operations, not fixed local halos:
- Twirl, pinch, lens distortion, lens correction, polar coordinates, kaleidoscope:
  backward-map each output domain into upstream source pages. Lens correction
  requests red/green/blue domains where CA differs. Split polar angular wrap
  intervals and include branch cuts/extrema; four output corners are not a safe
  input bound for a nonlinear map. A conservative full-domain dependency is
  correct for scheduling, but must still be fetched in bounded jobs.
- Radial blur: demand the union of all 24 spin/zoom sample paths, preserving
  current tap order, aspect correction and alpha handling. The current shader
  uses the source's nearest sampling; do not silently replace it with a different
  interpolation just because a virtual sampler is introduced.
- Glitch: can be reclassified as a wide horizontal bounded demand. Per row band,
  reach <= ceil(.15*clamp(amount,0,1)*fullWidth + 1.5*max(0,rgbShift)) + 1.
  Fetch exact band offsets where possible; a width-proportional local apron can
  be much larger than the useful source-page set.

Use a bounded WebGL2 texture-array page cache for mapped sources, plus a compact
integer page table. A sampler converts logical full-source pixels/UV into page and
local texel coordinates. Reproduce current exact-center, hidden-RGB and alpha-aware
bilinear branches, fetching all four taps even when they cross page edges. Pin every
page required by a job before submission; an unmapped page cannot sample zero and
masquerade as transparent image content. Distinguish “outside source” from “not
resident.” LUT samplers are not raster page samplers.

Limit the initially resident native source array to 192 canonical RGBA16F pages
(96 MiB), below WebGL2's minimum 256 array layers; use smaller slabs when the device's
per-allocation behavior requires it. Split output jobs when their mapped dependencies
do not fit, recursively down to tiny output regions. A single radial output pixel
needs only 24 nearest source pages; a single multi-channel bilinear remap needs at
most 12. This gives the mapped operations a bounded base case without loading the
whole source. When an analytic bound remains too broad at a small output region,
compute conservative per-output-pixel/tap addresses with a float-rounding margin;
shrinking the job must shrink its demand, rather than repeatedly returning the
entire image at the base case. Tests cover coordinates on source-page boundaries.
Slab selection uses explicit sampler branches compatible with GLSL ES 3, and job
admission also checks texture-unit limits for source/mask/selection/LUT bindings.
Pin pages through GPU completion before recycling their slots or table generations.
Materialize upstream stage pages and release their transient dependencies before
descending into another maximum-sized stage; graph depth must not multiply the
reservation invisibly. Separable filters are separate directional graph stages; a single
Gaussian output sample must not demand a huge square of input pages.

For ordinary small halos, a gathered rectangle and the old shaders are the low-risk
fast path. For very large halos, use those directional/global page stages; do not
reject sigma=300 because a naive 1024+2*halo square exceeds the cache. The chain's
mathematical support composes across stages, but its entire summed halo need not be
materialized in one allocation. Preserve intermediate RGBA16F rounding and each
pass's premultiply/unpremultiply placement, not just the continuous formula.

Pyramids require one global grid per level. Downsample/upsample phase, border pads,
axis level count and anisotropic paths are full-source properties. Per-tile mipmap
generation or independently restarted padded pyramids are not seam-safe. Reuse
[1,3,3,1]/8 and the current Chaikin upsample; do not invent a new large-radius blur.

Layer styles also need tile support, although they are outside the 62-op registry:
- Drop shadow: abs(offset) plus Gaussian support for size*.5.
- Outer glow: Gaussian support for size*.5.
- Stroke: ceil(width)+1.
- Inner shadow: ceil(abs(distance)+size)+1.
- Inner glow / bevel-emboss: ceil(max(.5,size))+1.
- Color/gradient overlay: zero image halo; gradients retain global coordinates.
Transform these bounds conservatively into document space. For rotated/projective
layers use the inverse map, including clip/mask demand and projective singularities.
Groups preserve pass-through/isolation, clipping adjacency, Blend If and alpha math.
A near-singular homography splits/culls bounded output; it never requests infinity.

6. View, open, Keep, paint, selections and compare

Open: probe native dimensions and budget first. Decode into one bounded import phase
(one native ImageBitmap when the browser supports it, or the existing format decoder
feeding row/page chunks); normalize color using the current profile path. Build
native typed backing plus a linear-light, alpha-correct display pyramid. Publish
only a complete source manifest. A fitted image can be shown as an explicitly pending
import, never installed as a silently reduced canonical source. Close the decoder
bitmap as soon as pages are durably available. Do not keep a full decoded bitmap,
a full CPU RGBA copy and all native GPU pages simultaneously.

Display: choose a pyramid level for the current physical zoom and DPR, restrict
native source requests to native-detail inspection/painting/export, and prioritize
visible regions over prefetch/export. Keep a screen-fit level ready (initial target
long edge <=1536 physical pixels, cache permitting), with tiled higher levels for
larger displays. Cache results per graph generation. Cancel/coalesce slider and pan
work, yield between bounded jobs, and cap interactive submission slices at an initial
4–8 ms target to be validated after implementation. This is a prospective target,
not measured product performance. Late native detail can replace the exact same
region's lower-resolution preview; never flash a smaller document or an old edit.

Ask: reuse the region renderer for drafts and thumbnails, with params retained in
native units. Do not scale the stored nodes. Keep validates the operation plan and
complete source backing, publishes one non-destructive node command at native size,
and invalidates relevant derived pages. A fit-sized rendered preview is never the
Keep payload. Extend native admission, whole-layer stage preparation and branded
resource witnesses to page manifests; never simply bypass full-resolution or
publication guards. A new versioned witness must distinguish complete native data
from the subset currently in the GPU cache. “Keep Smaller Version” remains a
visible person-chosen reduction for genuinely unsupported imports, not the automatic
path for ordinary 48–100 MP photographs.

Batch: the existing typed command ids dispatch into the same region service and
transactional paged resources. Iterate native outputs with backpressure and explicit
cancellation/checkpoint status. Do not introduce script authority or provider uploads.
An unattended job needs a durable complete manifest and final encoded output receipt,
not just a task-start log or a fitted preview. Provider replacements, if already
chosen by the person, enter through the same native import staging path.

Paint: address dabs/coverage in native source coordinates and split at page boundaries.
Capture first-before and latest-after only once per touched 256 px page (or existing
64 px subtiles where useful). Keep the stroke source immutable for clone/heal/smudge
reads; do not let tile scheduling change feedback/dab order. Brush blur/sharpen and
selection feather request their true neighbourhood from neighbouring pages. Merged
sampling is a native composite-region request. Coverage textures, backup copies and
clone-merged sources must all become bounded. One drag remains one History command.

Selection: keep public size and semantic bounds, but add a sparse immutable selection
backing with Float32 pages and uniform empty/full spans. Adapt value lookup, combine,
invert, feather, grow/shrink/border, outlines, saved selections, hit tests, masks and
serialization. Full Select All is a default value, not a 400 MB allocation. Feather's
support follows its actual kernel; morphology uses its radius and current edge-lock
policy. Retain exact Float32 values in History; only the GPU mirror is R16F. Lazy
hydration may be asynchronous before publication; never convert a missing tile into
“no selection.” Do not publish until the command has the data it needs.
Select by color is a streamed per-page comparison to one fixed reference color.
Contiguous wand/bucket selection requires a cross-page frontier and visited state,
with deterministic connectivity/tolerance and cancellation; independent tile flood
fills are wrong. Retain frontier/visited data in bounded bitset pages, and publish
only the completed selection. Adapt every direct selection.data consumer, including
automation and saved-selection paths, rather than adding a sparse type beside
callers that still allocate or scan a whole array.

Compare: fitted before/after render at the same LOD and region; native detail compares
matching native crops. Reuse the existing 1600 px comparison request ceiling where
appropriate, but replace full CAS reconstruction and whole-layer scans with indexed
paged region reads in both current and legacy-compatible storage paths. Screen-size
before captures remain useful and bounded. Tie comparison keys to content, graph,
viewport, DPR and quality so one pane does not show a different revision or scale.

7. Exact Undo and persistence

Non-destructive changes retain node lists/native-unit params and publish once.
Undo restores those model values and invalidates derived pages; no full-photo GPU
snapshot is needed. Native cache eviction is not a History operation.

Destructive writes stage immutable changed page versions, preserve exact before/after
half words or mask/selection words, then atomically swap the backing's manifest root
inside the existing History command. Before and after must survive GPU eviction,
IDB/OPFS spilling and context recreation. Resolve the current renderer/storage port
on replay as regionTileHistory already does. A no-op page is pruned by exact typed
bytes, not an sRGB screenshot or a perceptual threshold.

Verify all touched expected-current pages before swapping ANY page for undo/redo.
On failed hydration, quota exhaustion, stale source or verification failure, leave
both document and history cursor unchanged. For large strokes/fills, spill the pair
incrementally before publication; if exact undo cannot be retained, refuse that edit
before it changes the document. Do not replace a large edit with the current
full-layer GPU fallback. Selection commands get the same immutable page-root approach.

Recovery and editable project save stream the native manifests/resources and the
node graph, preserving complete masks/selections. Keep legacy readers, version the
new representation deliberately, and prove clean/recovery reopen with evicted caches.
Do not mark a paged photo editable merely because a flattened composite was saved.
Unsaved dirty pages are evictable only after a verified durable page write.

8. Export and memory policy

Export freezes the graph/source revision and requests native regions through the
same exact-quality pass graph. It must not call the old full-document composite
first. Read bounded row bands by joining region cores in image order. Run exact
spatial mode explicitly for EVERY asynchronous tile job; the current synchronous
withExactSpatialOps wrapper cannot safely cover an awaited job by accident.

Stream PNG rows using the already installed fflate machinery and explicit PNG chunk
writing. Stream TIFF8 / TIFF16 as multiple strips with correct IFD offsets, metadata,
resolution, profile, alpha and endian handling; spool to OPFS/File System Access and
finalize only when complete. Return a file-backed Blob for the existing download
fallback. No whole RGBA buffer or full-width GPU target is necessary; even a row
band wider than MAX_TEXTURE_SIZE is assembled from bounded GPU regions on the CPU.
Bound strip/PBO/encoder buffers and backpressure downstream writes.

The smallest complete native export promise is PNG plus 8/16-bit TIFF. Existing
JPEG/WebP/AVIF browser encoders can still be used when their canvas/format geometry
and explicitly admitted CPU memory fit. Above that bound, refuse that FORMAT and
offer native PNG/TIFF; do not silently reduce dimensions or add a new dependency.
A universal streaming JPEG/WebP encoder would be a separate larger implementation.
Editable .gimpshop save/reopen belongs to the persistence lane, not to flattened export.

Freeze the source revision for the export; keep edits possible through copy-on-write
or clearly cancel/restart on source change using the existing export-source fence.
Cancellation or disk failure removes only the new staged output and never the photo.
Batch and screen export use the same contract and completeness checks.

Proposed initial limits (implementation defaults to validate, not claims of existing
support or empirically proven safe device capacity):
- Native document <=100,000,000 pixels, each side <=32767. Raising the project-side
  cap from 16384 to 32767 is deliberate; the pixel cap makes this useful for long
  panoramas too. Keep actual GPU allocations <= queried device limits. Reject
  non-finite/unsafe products, impossible page-table geometry and unsupported format
  dimensions before decode/allocation. Do not conflate logical dimensions with caps.
- Require WebGL2 float render targets for the new native path. An allocation failure
  shrinks jobs/evicts caches before refusing the pending operation. It never turns
  the native source into an RGBA8 fallback or silently resizes it.
- One shared 256 MiB GPU allocation budget initially: <=96 MiB native input/page
  array, <=64 MiB working/idle FBOs, <=64 MiB display/compare/pyramid pages, <=16 MiB
  readback buffers, <=16 MiB other textures/LUTs/program-related reserve. These are
  reservations within ONE cap, not independent caches that all exempt recent use.
  Small devices can use 128 MiB with fewer cached pages/smaller jobs. Account actual
  texture formats, array depth, PBOs, masks, selection mirrors and all live targets.
  Driver memory remains uncertain, so checked allocation/context-loss handling is
  required even below the accounting cap. Do not promise every device fits this cap.
- Evict/reuse before allocating; reserve a whole job's worst peak first. No single
  allocation initially above 64 MiB: split the 96 MiB source array into slabs and
  retain fixed small framebuffer buckets. A 1024 px core is a maximum, not a minimum.
  The measurement's 127.7/170.8 MiB existing pool peaks are NOT proof of the proposed
  budget; its stricter pool is implementation work still to be done.
- Keep combined resident editing resources inside the existing 512 MiB per-document
  calibration / 1 GiB session envelope. Initially reserve <=256 MiB hot CPU data,
  including page cache, selections, codec/strip buffers and hot History, alongside
  <=256 MiB GPU resources; page inactive tabs out. Change estimates to count resident
  native pages and reserved jobs, plus logical durable storage separately. An
  estimate of width*height*8 for every virtual layer would defeat paging.
- Import is a separate bounded phase: a 100 MP RGBA decode alone is 381.5 MiB.
  Reserve its decoded size, compressed/header/hash workspace and a small page/pyramid
  staging set before decoding; evict old derivable caches and release the bitmap
  promptly. Do not assume createImageBitmap is a streaming decoder or that its
  cropped bitmaps never retain the parent. Validate browser process memory for the
  100 MP case before qualifying it; if the browser cannot decode within the import
  reservation, fail that import clearly and preserve the original file.
- Query local storage and reserve dirty source + changed-page History + export
  spool worst cases, not the entire virtual photo in RAM. Refuse an edit/export
  that cannot retain exact data within available quota; do not delete existing
  projects or History to force it through. Existing storage admission/integrity
  transactions should enforce the reservation and handle races.

9. Ordered implementation lanes and first failing proof

Use separate worktrees and one writer per checkout. This is a dependency order,
not an instruction to run all writers on the same files concurrently. “Proposed”
test files below do not exist yet. Shared integration files have explicit handoffs.

A. Typed page contract, indexed storage and integrity (foundation).
Own: new src/lib/platform/rasterTileManifest.ts; tileStore.ts and its focused tests;
recoveryResourceHash/Codec and associated workers; projectDocuments.ts and region
reader tests. Keep all writes to these files here until this lane lands.
First red test: proposed rasterTileManifest.test.ts stores half words, corrupts or
omits one page, and proves that no complete manifest can publish; indexed region
read fetches only intersecting pages and does not call loadResourceBuffer.
Also: mixed legacy/current reads; edge pages; sparse masks; interrupted writes.

B. GPU virtual backing, cache budgets and exact residency.
After A's contract. Own: ResourceManager.ts, documentResourcePage.ts, new
src/engine/tiledRaster.ts and src/engine/gl/virtualTexture.ts, fboPool.ts,
rawTextureTileSnapshot.ts, resource witnesses and focused engine tests.
First red test: proposed tiledRaster.test.ts with a deliberately tiny fake texture
cap opens a larger logical backing, requests an edge region, and asserts every GPU
allocation is bounded. Proposed virtualTexture.browser.test.ts checks sampling across
all four page corners, true abyss, missing residency, exact half-word eviction/restore,
and that peak reservation rejects/evicts before exceeding its cap.

C. All-op demand planning and executor coordinates.
After A/B interfaces. Sole owner: ops/executor.ts, opSpatialClass.ts,
gaussianPyramid.ts, shader ops/common/shared code and their focused tests; new
src/engine/tiledGraph.ts. B must not edit these files concurrently.
First red test: proposed tiledGraph.test.ts exhaustively requires contracts for all
62 registry types and checks exact vs preview support. Proposed
ops/tiledOps.parity.browser.test.ts compares tiled and monolithic reference output
for every op, default/extreme/disabled/opacity cases, nonzero global origins, odd
edges, partial tiles, anisotropic blur, wide halos and multi-op order.
Exercise Gaussian sigma 8/8.1/40/300 and shadows/highlights 0/1500; preserve alpha,
hidden RGB, constant channels, LUTs, selection clips and mask branches. Include
polar branch cuts, lens CA, radial taps and the globally seeded procedural ops.
Require byte identity for identities/Undo; declare numerical tolerance deliberately
for any existing preview approximation, never only a screenshot seam metric.

D. Region compositor, groups/styles, display pyramid and comparison.
After B/C. Own: Compositor.ts, CompositorReadback.ts, LayerStyleRenderer.ts,
groupCompositing/compositeDirtyRegion adaptation, askDraftPreview.ts and focused
engine tests. Sole engine integration writer until this lane releases these files.
First red test: proposed Compositor.tiled.browser.test.ts sets an effective 8192 cap
on logical dimensions above it, renders fit/native crops of layered/masked/grouped
content, and proves no full-size accumulator is created. Compare transformed layers,
clipping/Blend If, style halos, before/after and context recreation to under-limit
monolithic references. A repeated pan changes only visible region requests; fit
slider changes do not pull all native source pages.

E. Native paint, sparse selections and exact History.
After B/C/D interfaces. Own: gpuPaint.ts; model/Selection.ts, selection summaries,
SavedSelection and tests; tools/ paint/select call paths; ui/canvas/pixelOps/;
state/history.ts adaptations and related tests. D releases Compositor before E's
bounded paint/capture/restore adapter edits there; never overlap those writers.
First red test: proposed pixelOps/tiledStrokeHistory.test.ts paints across four
pages, evicts/spills them, recreates the context, and compares exact before/after
words after undo/redo with one command per drag. Inject missing before-page, stale
expected-current page and failed quota: no page or history cursor changes.
Selection proof: proposed Selection.paged.test.ts selects/inverts a 100 MP logical
surface without a whole Float32Array; feather/morphology joins match existing math;
saved selection and undo retain exact Float32 samples across spill/reopen.
Deliberately break/restore the publication and storage guards to observe their
new tests fail; retain the current fail-closed tests.

F. Native import, editable persistence, Ask and automation publication.
After A–E interfaces. Own: lib/image/open.ts / decoding worker clients,
lib/project/gimpshop.ts and archive helpers, platform/sessionRecovery.ts,
lib/document/documentTabs.ts, dimensions.ts and native admission, automation
native-resource/Keep adapters, and open/save hook call paths. A hands off
projectDocuments.ts before F's streamed writer integration. B hands off ResourceManager
and witnesses before any required final publication integration there.
First red test: extend image/open.test.ts to prove native source dimensions survive
an effective cap smaller than the image and no fit preview becomes canonical.
Proposed nativeKeep.authority.test.ts: a large native draft adds one node command,
previews write no History, one Undo restores exact source/graph, partial/stale
manifests fail before any model publication. Break/restore the publication guard.
Persistence proof: new native project/recovery round-trip tests retain adjustment
nodes, exact typed source/mask/selection pages and legacy format readability with
all GPU caches empty. Batch and screen must agree on dimensions and receipts.

G. Native streaming export.
After C/D; storage/region APIs can proceed independently of E once frozen.
Own: lib/export/pngWriter.ts, tiff.ts, tiff16.ts, encode/encoder workers and metadata
integration; ui/canvas/snapshot/exportRegions.ts, useCompositeExport.ts and
compositeExportActions.ts. D hands off CompositorReadback.ts for any last readback
adapter work; F hands off the project archive writer if export also touches it.
First red test: proposed nativeExport.test.ts feeds >8192 px logical rows from a fake
region service that rejects whole-image requests, streams PNG/TIFF8/TIFF16 and checks
native dimensions, row/tile order, alpha, profile, metadata, DPI and decoded join
pixels. Abort, source replacement and sink failure produce no complete output.
Assert bounded queue/encoder/readback reservations and exact-quality mode after await.

H. Hot-file/product integration and real qualification (integrator-owned).
One writer owns CanvasView.tsx and CanvasActionsContext.tsx throughout the merge,
applying small separate blocks from D/E/F/G. Also connect viewport, import status,
Keep/Undo, compare, format refusals and existing typed automation routes. If a lane
must touch those hot files directly, hand the ownership over serially; do not split
one file among parallel writers. This lane records the ADR/PLAN/changelog/index work.
First red journey: native open -> fit adjustment draft -> Keep -> 100% pan over joins
-> paint/select across joins -> Undo/Redo -> native comparison -> export -> editable
save -> close/reopen, with original dimensions and exact history checks. Run with a
small injected device cap for inexpensive repeated parity, then real 48–100 MP photos
and a real >16384 px source for this Mac. Verify 1440 x 900; 1280 x 720 only if layout
changes. Use real input, inspect whole photos and seam/detail crops; machine parity
and visual quality are separate outcomes.

Each implementation lane runs typecheck and only the relevant named test files.
The integrator runs lint, pins, bundle/build/census/gates/browser suites once on the
merged tree. Existing small-image behavior remains on the proven path until parity
and failure guards qualify the paged route; avoid a second permanently divergent
rendering engine. The integrator owns shared-file integration, not half a feature
returned without its trigger-to-result adapter.

10. Decisions for the integrator to record

1) Canonical rasters become paged native resources while the document and adjustments
retain native dimensions and units. Fitted pixels remain a display/draft cache, with
native detail and export derived from the same graph.

2) Local support comes from each actual render pass and quality mode, and mapped ops
use bounded source-page access. An unbounded dirty-region classification no longer
permits a whole-native-frame allocation as the fallback.

3) The initial proposed envelope is 100 MP with sides up to 32767 and explicit shared
resident-memory reservations. This deliberately raises the project dimension cap and
requires qualification of decoding/storage rather than just larger GL allocations.

4) Typed native page manifests need a deliberately versioned persisted representation
with legacy readers retained. Existing command ids, recipes and adjustment formats
keep their meanings; old rgba8 CAS data is never reinterpreted as half-float data.

5) PNG and TIFF8/TIFF16 provide the first memory-bounded native export guarantee.
Browser-only formats remain available within explicit geometry/memory admission and
otherwise offer those native formats without silently resizing.

These are design recommendations only; no ADR, index, product code, stored data,
sharing default, spending setting, command format or repository file was changed.

11. Risks and unfinished verification

- This is a cross-cutting data/rendering change, not a small upload optimization.
  Virtual sampling, cache misses and exact preservation across GPU eviction are
  its largest correctness and performance risks. Start with the contract and tests.
- Exact Gaussian currently caps its half-width at 1024 although shadows/highlights
  accepts sigma/radius up to 1500. At 1500 the uncapped half-width is 4875, so the
  current cap is not the mathematically full registered kernel. Preserve/report
  existing behavior during tiling and open a separate explicit math decision if
  GIMP parity requires removing the cap; do not silently change the filter here.
- opSpatialClass is a useful invalidation classifier, not a finished native tile
  execution plan. Automatic radius, pyramid phase, true abyss, seeded patterns,
  pixelize offsets and multi-pass quantization can all hide seams until extreme tests.
- Browser JPEG/PNG decode and crop retention can dominate unified memory even when
  WebGL allocation accounting is bounded. No hardware VRAM limit can be inferred
  from MAX_TEXTURE_SIZE, and no fixed budget guarantees allocation success.
- Existing current CAS resources and selection arrays are whole-buffer structures.
  Reusing “tile storage exists” without changing these paths would leave large-photo
  compare/recovery/paint memory behavior fundamentally broken.
- Existing History full-layer fallback is not usable for a virtual raster. Every
  destructive operation reachable on a native document must have a page-safe adapter
  or be refused before mutation until it does; no unsafe fallback under pressure.
- Exact export for wide filters is potentially slow; the fitted preview is not its
  timing baseline. Cancellation, progress, backpressure, batch checkpoints and source
  identity must remain correct when export takes much longer than a preview.
- 100 MP decode, all-op parity, transformed/groups/styles/masks, sparse selections,
  edited native export, recovery and above-this-Mac-limit editing are not implemented
  or qualified by this report. Only the listed throwaway GPU workloads and one real
  sigma=8 join comparison ran.

Evidence limits: GPU timings were collected without a disjoint flag and with
per-stage completion fences, but they remain ANGLE-reported timer measurements on
one browser/device. The allocation counter does not observe hidden browser/driver
allocations, and the RSS samples are not exhaustive peak sampling.

No e2e/spec repair is required for this report because no pinned product behavior
changed. The later implementation should extend ux12-open-import.editor-canary.spec.ts
for original dimensions, mask-paint-history.editor-canary.spec.ts for seam-crossing
exact undo, export-decisions.editor-canary.spec.ts for native streaming/refusal, and
projects-browser.home-library.spec.ts for native editable reopen/comparison. Add a
focused native tiled journey rather than quietly changing unrelated existing pins.
All of those future specs remain unrun. No typecheck, Vitest, lint, pins, build,
census or repository browser suite ran; no product code was changed.

Co-Authored-By: Codex <noreply@openai.com>
```
