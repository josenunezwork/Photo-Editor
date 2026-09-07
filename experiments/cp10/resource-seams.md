# CP10 W0 resource strategy and implementation seams

Baseline `3e291cfe`. This report is a contract-checkpoint input, not a product
implementation or qualification of 12/24 MP editing. Product files are untouched.

## Measured evidence versus calculations

See [stage-report.md](stage-report.md) and [tile-report.md](tile-report.md). The former
contains fresh mounted Chromium timings on source `3e291cfe`; the latter contains
synthetic Node algorithm evidence. Existing `.codex/cc8-experience-and-release-evidence.md`
and `.codex/cc-resource-evidence.md` remain historical receipts. No current process
RSS, peak JavaScript heap, physical VRAM, production-artifact latency, mobile latency,
full-size native publication, or human quality has been measured by this packet.

## Exact full-frame choke points

| Source at baseline | Behavior | Required change / boundary |
|---|---|---|
| `src/ui/canvas/agent/creativeSessionCanvasHost.ts:400–407` | Admits full proof envelope; captures an entire native source, checks opacity, SHA-256 hashes that full carrier | CP10 streamed source inspection; CP01 explicitly versions digest algorithm/domain/extent/order; CP02 retains private live resource witnesses |
| Same file, `:505–508`, `:633–658` | Invalidate/composite/capture reference, parent, revised, candidate on each correction | CP10 bounded source/render tile adapter plus safe immutable reuse; CP19 owns host edits |
| Same file, `:605–631` | Four analogous full captures for two-region composition | Separate numerical profile, same streaming ownership/coverage discipline |
| `src/engine/Compositor.ts:1568–1571` | Captures raw texture of whole source or full composite | Existing host/Compositor patch remains CP19-owned; new adapter may reuse native tile conventions |
| `src/engine/gl/rawTextureSnapshot.ts:211–222,257–265` | Full Float32/Uint8 allocation and synchronous readPixels | Bound each output carrier; restore GL state on every exit; no claim GPU readback is interruptible |
| `src/lib/automation/agent/creative/regions/regionalPreservationCore.ts:118–144` | Validate incoming frames, clone four native carriers and region bytes, then validate/evaluate/hash copies | New private streamed consumption, exhaustive numeric validation, bounded buffers; retain independent equations and opaque final handle |
| Same file, `:43–87,102–112` | Repeated finite/opaque/range scans, nested per-channel equation, full-byte correlation checksum | Fuse redundant validation only with parity; bounded checksum/validation stages; profile, do not delete required checks |
| `regionalCompositionProof.ts:42–87,112–151` in the same directory | Independent composition oracle with similar scans/copies/hash | Separate profile support; do not accidentally replace `outside` baseline with legacy `reference` semantics |
| `src/lib/automation/agent/creative/regions/regionalMaskResources.ts:14–16` | Full Float32 upload mask; mask readback decoding allocates further carriers | Tile/private mask resource path must join CP05/CP02; proof streaming alone leaves these allocations |
| `src/engine/Compositor.ts:3002–3012` (`textureStorageMatches`) | Checked source copy compares two simultaneous full native captures | Exact tiled checked-copy verification, preserving publication/rollback semantics |
| `src/lib/automation/agent/creative/creativeCorrectionResources.ts:68–107` | Retained alpha8 copy; copied source texture; mask preparation and upload/readback | CP02 resource ownership, history lifetime, failure cleanup remain authoritative |
| `src/engine/gl/fboPool.ts:6–8,82–95` | Retains by object-count caps (10 per bucket/32 idle), not a global texture-byte ceiling | CP10 budgets active/idle leases by actual dimensions/format; no inference that stable object counts imply bounded VRAM |

`src/engine/gl/rawTextureTileSnapshot.ts:108–138` already supplies native format and
top-left→lower-left tile conventions. It accumulates all requested tiles in its
result array. Reusing it with an entire image's tile list would still retain a full
image; a bounded consumer/one-tile adapter is necessary. Do not copy its history
scope into a general authority API, or change existing history semantics casually.

## Calculated 3/12/24 MP costs and admission distinctions

These are algebraic estimates for named simplified shapes, not measurements:

| Shape/cost, bytes | 3 MP | 12 MP | 24 MP |
|---|---:|---:|---:|
| Current float proof admission: `161*N + 32MiB` | 516,554,432 | 1,965,554,432 | 3,897,554,432 |
| One native float32 RGBA carrier: `16*N` | 48,000,000 | 192,000,000 | 384,000,000 |
| Checked native source-copy comparison: `32*N` | 96,000,000 | 384,000,000 | 768,000,000 |
| One effected raster retained source+cache: `16*N` | 48,000,000 | 192,000,000 | 384,000,000 |
| Two effected raster carriers +RGBA8 mask +one retained alpha8 history mask: `21*N + min(16*N,256MiB)` | 111,000,000 | 444,000,000 | 772,435,456 |

The proof admission formula is from `regionalPreservationBudget.ts:16–20` plus the
host's source/retained allowance; its 512 MiB ceiling is unchanged. The retained
shape calculations follow `documentTabs.ts:82–98,110–148` and
`engine/ops/layerEffectCacheBudget.ts`. They exclude unrelated history, other tabs,
transient GPU ping-pong frames, and extra regions/alternatives.

**Do not conflate gates.** `creativeCorrectionKeepExecution.ts:159–161` invokes
`admitDocumentByteGrowth`, whose edit-growth ceiling is the existing **1 GiB**
session constant (`documentByteAdmission.ts:22–35,52`). The **512 MiB** per-tab check
occurs at tab capture/switch (`documentTabs.ts:157–173`). Therefore the simplified
772 MB copied regional graph does not necessarily fail native Keep's growth check;
it fails the required per-tab lifecycle envelope. It cannot qualify a safe CP24 MP
regional lifecycle merely because one Keep succeeded. CPU scratch, live GPU byte
accounting and history/resource cleanup remain separate admission dimensions.

## Complete-tile proof design for CP01/02 checkpoint

1. Freeze full document extent, actual storage, source/recipe/region/renderer
   identities and deterministic tile order. Strictly match every incoming tile to
   the next expected rectangle, including partial edges and native row origin.
2. Obtain private source/render leases from CP02. Copy into private reusable proof
   tile buffers or transfer exclusive ownership; reject shared mutable carriers.
   Never let an exposed array become mutable evidence behind a live handle.
3. Examine every required native channel with the current independent equation,
   exact zero-support comparison, opacity/finiteness/range checks and appropriate
   feather/HDR bound. No sampled/downsampled substitute. Version a deterministic
   tiled correlation digest; it is not the legacy whole-carrier checksum or SHA.
4. Yield/cancel between bounded stages and revalidate source/resource/renderer
   currentness. The W0 512-edge float stage missed 50 ms; 256-edge improved the
   synthetic stage bound but needs real-browser qualification and adaptive yielding.
5. Create a private final proof handle only after complete coverage, all checks,
   correct final bindings and successful cleanup. A draft-scale frame cannot use
   this handle and cannot enable Keep, final export, or capture requiring exactness.
6. Cache immutable reference tiles only within the same explicitly accounted
   working pool. Invalidate on source/region/recipe/renderer/lifetime change. A cache
   hit may avoid capture, never substitute old authority. Do not accumulate full
   native candidates or add another independent 512 MiB cache.

The CPU experiment demonstrates bounded numerical consumption, not bounded rendering.
A naive strategy recompositing four whole graphs for every tile could multiply GPU
work by hundreds. Choose and measure either bounded pointwise tile rendering that
uses native input tiles with exact document coordinates, or admission of a small
pinned texture set with streamed readback. The latter retains full GPU frames and
must fit actual GPU/session limits. Spatial operators require their own halos,
edges, masks and seams; none are admitted from this pointwise experiment.

## Exact new modules versus existing patches

New CP10 paths proposed to CP01/CP19 (not yet product files):

- `src/engine/gl/creativePartnerTileReadback.ts`: bounded native tile capture with GL restoration.
- `src/lib/automation/agent/creativePartner/resources/tileCoverage.ts`: strict exhaustive coverage accounting.
- `src/lib/automation/agent/creativePartner/resources/streamedPreservation.ts`: private streamed numerical proof profiles.
- `src/lib/automation/agent/creativePartner/resources/proofBufferPool.ts`: bounded exclusive buffers and release accounting.
- `src/lib/automation/agent/creativePartner/resources/captureCache.ts`: byte-accounted, generation-bound immutable reuse.
- `src/lib/automation/agent/creativePartner/resources/resourceAdmission.ts`: separate proof-working, native/GPU, history/tab/session verdicts.
- `src/automationRuntime/creativePartner/previewSchedulerPort.ts`: CP03-controlled draft/exact render adapter; no competing assignment coordinator.

Canonical identities, progress/result unions, frame distinction and render/proof
ports belong to CP01. Source/resource leases, publication and native history belong
to CP02. CP03 owns orchestration/supersession. CP06 supplies operation footprint and
recipe derivation. CP05 supplies accepted mask ownership. CP11 supplies edited-graph
admission. Existing `Compositor`, raw GL helpers, `creativeSessionCanvasHost`, legacy
proof adapters, shared action interfaces, resource bridges, manifests/build routing
and mounts remain CP19-owned unless explicitly reassigned.

## Capability disposition

- S0: current whole-photo/regional behavior remains the initial native baseline;
  current full-proof regional one-second target is measured missed.
- S1: qualify 12 MP then 24 MP **whole-photo pointwise** first under full lifecycle
  admission. Regional tiers are explicit, separately measured; existing copied
  24 MP regional topology cannot borrow the whole-photo qualification.
- S2: CP11's enumerated edited graph joins the same resource calculation and native
  proof; unowned nodes/resources cannot be flattened or overwritten.
- S3/spatial/multiple regions: pending specific graph/footprint/resource qualification.

No ceiling increase, fake preservation, silent image resize, implicit flattening,
provider call, or generic resource-authority expansion is proposed. If a final
required tier cannot fit, root records its explicit scope disposition before
closeout. W0 establishes a credible CPU streaming seam and concrete lifecycle
blockers; it does not establish finished large-photo editing.
