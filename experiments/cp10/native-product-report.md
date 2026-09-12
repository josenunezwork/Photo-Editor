# CP10 product resource qualification handoff

> **Read the measured sections first.** Everything above
> [S1 tier one — 12 MP](#s1-tier-one--12-mp) is the 2026-09-06 pre-run handoff checkpoint, kept for
> its history. The harness has since run: see [S1 tier one — 12 MP](#s1-tier-one--12-mp),
> [S1 tier two — 24 MP](#s1-tier-two--24-mp) and, for the current state of the tree,
> [Live on the unpatched tree](#live-on-the-unpatched-tree) (2026-09-07), which supersedes the
> checkpoint's "no receipts" and "exact remaining dependencies" statements.

The user stopped for a Claude handoff before this qualification ran. No browser or
GPU was launched during this resumed preparation slice. This is an executable
experiment checkpoint, **not product scale or progressive-display evidence**.

## Checkpoint and ownership

Prepared in `/private/tmp/cp10-resources`, branch `codex/cp-10-resources`, after
merging root `ff1758bc` and exact experiment allocation `8e6dc018`.
Only these four new owned experiment files changed:

- `nativeProductAccounting.ts`: pass-through actual texture/readPixels/WebCrypto
  observation, with phase separation and no runtime behavior override.
- `nativeProductQualification.ts`: actual native candidate adapter, compositor,
  source witness, canonical draft, review, Keep and History harness.
- `cp10-product.agent-run.browser.spec.ts`: six size/backend scenarios and optional
  strict streaming/progressive/scale assertions plus 20-cycle repetition.
- This handoff report.

There are no adapter or admission edits in this checkpoint. Earlier capture seam
commits `dcd50b60`, `84ff84bd`, `2af18934` already contain the real compositor parity
and receipts. Root reports those are included in its current integration branch.

## Prepared behavior

Each scenario uses a nonuniform generated opaque raster uploaded through the real
Compositor at 3, 12 or 24 MP, native RGBA16F or forced RGBA8. This is full-resolution
native computation, but not an imported camera photograph or aesthetic evaluation.
The harness selects the actual host-only `masked-adjustment-v1` native strategy;
it never changes image-size admission or proof/resource ceilings.

When admitted, it prepares exposure and temperature edits, compares complete native
SHA against an independently constructed adjustment document, performs two Keeps,
two Undo and two Redo operations, and checks original source/resource preservation.
The oracle uses the previously qualified raw SHA streaming helper; it is independent
of the graph compiler, but intentionally shares that byte-order/hash implementation.

It observes actual rendering and a browser animation frame before native proof
settles. A pending optional `onDisplayedPreview` callback must carry a separate
`quality:'progressive'` frame which cannot resolve as a final frame or prepare Keep.
The first stage is visible full-resolution pixels while checks continue, **not a
cheap or reduced-resolution renderer**. No such rendering optimization is implemented.

Cancellation is prepared at actual display and after the first real native tile
read. Old full-frame paths report mid-read cancellation as `unavailable`; strict
streaming mode requires it to refuse. The optional 20-cycle mode repeatedly prepares
and releases real candidates, requires native allocations to plateau after warm-up,
requires zero retained captures, and requires no History growth during previews.
The separate two-Keep History sequence follows those cycles.

## Exact remaining dependencies

> **Dated 2026-09-06; superseded.** This list is the state at the handoff and is kept as history.
> Every item below has since been answered, in
> [S1 tier one — 12 MP](#s1-tier-one--12-mp), [S1 tier two — 24 MP](#s1-tier-two--24-mp) and
> [Live on the unpatched tree](#live-on-the-unpatched-tree):
>
> - **1 and 2** — streamed source/candidate integration landed. The 12 MP and 24 MP cells return
>   `qualified` on both backends, not `refused`, and the registry flag
>   `streamedTierQualification.hostAdmitted` was set only after they were green on the unpatched
>   tree.
> - **3** — `onDisplayedPreview({attempt,draft,frame,isCurrent})` is in the real adapter
>   (`src/ui/canvas/agent/creativePartnerCandidateAdapter.ts`), the canvas host consumes it and
>   republishes it as its `progressive` channel (`src/ui/canvas/agent/partner/creativePartnerCanvasHost.ts`),
>   and the Ask UI mounts it as the labelled progressive draft with Keep refused — proved through the
>   public journey by `tests/e2e/cp-tiers.agent-run.browser.spec.ts`, recorded under
>   [The mounted public journey](#the-mounted-public-journey).
> - **4** — the full-readback paths were not converted. They are held at 3 MP by per-path
>   accounting instead, and every one of them refuses `capacity` above it; see
>   [Refusal matrix, at the declared ceiling](#refusal-matrix-at-the-declared-ceiling).
> - **5** — the pass-through census supplies that ledger. Proof-pool reserved/peak bytes, the
>   accounted per-path requirement and the unchanged ceiling are tabulated per tier and backend in
>   the two **Peaks, accounted versus measured** sections.

CP02 (`recovery_confidence`) confirmed while this was prepared:

1. Actual source/candidate streaming integration is still pending after its frozen
   protection work. The current adapter uses `captureCreativeNativeSnapshot` plus
   full-frame SHA clones and the existing 3 MP preservation admission budget.
2. Current 12/24 MP scenarios must therefore record `refused`, with no History
   change. A successful test runner that records this refusal is not qualification
   of the corresponding editing tier. No bypass or host test override is provided.
3. CP02 accepted an optional `onDisplayedPreview({attempt,draft,frame,isCurrent})`
   dependency after the real displayed lease settles, before native proof. It has
   not landed in this checkpoint. CP19 must then mount the actual observation in
   its presence/UI path. Exact final proof and Keep registration stay separate.
4. Production source alpha validation, candidate SHA, manual demonstration/source
   adoption and provider-original validation still contain full native readback
   paths. The actual adapter owner must remove relevant clones and account retained
   source/protection data before promoting a larger whole-photo tier.
5. CP10 requested a private read-only adapter accounting snapshot for proof-pool
   reserved/peak bytes and admitted retained proof data. Without that join, the
   harness can observe GL destinations and WebCrypto inputs but cannot claim a
   complete simultaneous CPU allocation ledger.

The fixture awaits these real joins. No GPU reservation remains held by CP10.
The previous planned queue was CP16 → CP02 → CP18 → CP11 → CP10; recheck root before
resuming any browser work because the user stopped all activity.

## Commands after the user resumes

First record current behavior with no assertions that manufacture promotion:

```sh
npx playwright test --config experiments/cp10/playwright.cp10.config.ts experiments/cp10/cp10-product.agent-run.browser.spec.ts
```

Once actual native streaming, progressive observation and production admission
have landed, require every declared behavior explicitly:

```sh
CP10_REQUIRE_SCALE=1 CP10_REQUIRE_STREAMING=1 CP10_REQUIRE_PROGRESSIVE=1 npx playwright test --config experiments/cp10/playwright.cp10.config.ts experiments/cp10/cp10-product.agent-run.browser.spec.ts
```

After the first successful scale pass, run the largest backend cases through 20
real prepare/release cycles. This can take minutes; reserve the GPU window first:

```sh
CP10_LIFECYCLE_20=1 CP10_REQUIRE_SCALE=1 CP10_REQUIRE_STREAMING=1 CP10_REQUIRE_PROGRESSIVE=1 npx playwright test --config experiments/cp10/playwright.cp10.config.ts experiments/cp10/cp10-product.agent-run.browser.spec.ts --grep '6000x4000'
```

`CP10_REQUIRE_*` changes assertions only, never runtime admission. Receipts go to
`/private/tmp/cp10-evidence/product/`; the size/backend/cycle count is in each name.

At the 2026-09-06 handoff no receipts existed for this harness. That is history: it has run since,
and the receipts and their limits are in [S1 tier one — 12 MP](#s1-tier-one--12-mp),
[S1 tier two — 24 MP](#s1-tier-two--24-mp) and [Live on the unpatched tree](#live-on-the-unpatched-tree),
whose runs also record the port and receipt directory they actually used.

## Verification and accounting limits

Strict TypeScript checked the three experiment modules with a temporary config
extending the repository tsconfig, including `src/vite-env.d.ts` and `src/types`,
and resolving the repository's Vite/Node type packages. Scoped ESLint passed.
The browser fixture itself has not run, so runtime host/port or oracle differences
must be diagnosed before claiming any case passes. No GPU or provider call occurred.

The pass-through census tracks actual texture allocation/delete calls and derives
bytes from dimensions/native formats. It separately records each phase's readback
bytes, largest destination buffer, and WebCrypto input bytes. Those values are not
simultaneous CPU peaks, browser RSS, driver VRAM, or a total GPU ceiling. The upload
buffer, bounded oracle reserve, declared document estimate and History estimate are
reported separately. Source/capture/pool/cache counters come from the real renderer.

Existing document/tab 512 MiB, session 1 GiB and proof CPU 512 MiB ceilings are
unchanged. The harness asserts the declared document-plus-History allowance. It
makes no universal 50 ms, device percentile, regional 24 MP, provider, imported-photo
quality, public Ask UI or complete release qualification claim.


## S1 tier one — 12 MP

Run 2026-09-07 by lane `source-tiers`. **Declared configuration** (CP2 §9/§10 require it, and nothing
here generalises past it): Apple M5 Pro, `ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro,
Unspecified Version)`, Chromium via Playwright, Node 24.20.0, one 4000x3000 generated opaque identity
raster, whole-photo pointwise graph (exposure + temperature), `masked-adjustment-v1` strategy, empty
session History at start. Raw receipts: `/private/tmp/cp10-evidence/product/4000x3000-*-cycles20.json`
and `/private/tmp/cp-claude-evidence/source-tiers/`.

**These numbers were measured with one gate lifted that was not lifted in the tree at the time.** That
gate has since landed and the whole tier was re-measured with no patch at all: see
[Live on the unpatched tree](#live-on-the-unpatched-tree). The section below is kept as the original
observation; treat the live section's numbers as the current ones.

### Streamed proof, per backend

| | RGBA16F | RGBA8 |
|---|---|---|
| tiles read / expected | 192 / 192 | 192 / 192 |
| bytes examined | 192,000,000 (= w·h·16) | 48,000,000 (= w·h·4) |
| alpha/finite channels examined | 48,000,000 | 48,000,000 |
| largest single readback | 1,048,576 B (256²·16) | 262,144 B (256²·4) |
| largest SHA input | 420 B | 420 B |
| full-resolution CPU carrier held | none | none |
| cancel at display | refused | refused |
| cancel after the first tile read | refused | refused |
| History after both cancels | 0 | 0 |

### Two Keeps, two Undo, two Redo

Two Keeps produced two distinct exact digests, each equal to an independently re-derived native
oracle over an equivalent adjustment document; History held exactly two entries; `undo, undo, redo,
redo` reproduced `kept[0], initial, kept[0], kept[1]` exactly on both backends. The original layer
resource witness and the serialized source model were unchanged at the end of every run.

### Twenty prepare/release cycles

| | RGBA16F | RGBA8 |
|---|---|---|
| cycles | 20 | 20 |
| native texture bytes across cycles | 480,000,000 (single value) | 240,000,000 (single value) |
| retained native captures per cycle | 0 | 0 |
| History growth per cycle | 0 | 0 |
| progressive frames observed (Keep unavailable on each) | 23 | 23 |

### Peaks, accounted versus measured

| | RGBA16F | RGBA8 |
|---|---|---|
| GPU texture peak (separate ceiling, not the proof budget) | 576,000,000 B | 288,000,000 B |
| proof-pool reserved peak | 17,433,600 B | 4,359,168 B |
| accounted proof requirement (128 MiB pool term + caller's 32 MiB) | 167,772,160 B | 167,772,160 B |
| unchanged proof ceiling | 536,870,912 B | 536,870,912 B |
| headroom | 369,098,752 B | 369,098,752 B |
| declared document bytes | 192,000,000 B | 192,000,000 B |

The accounted requirement fits by the per-path formula alone: the streamed term is size-independent
(0 carriers, 0 plane bytes, a fixed 128 MiB pool ceiling), so it is the same number at 3 MP and at
12 MP. The ceiling was not changed and no term was lowered to make it fit.

### Timing — observations for the configuration above, not a promise

CP2 §9's S0 targets are not inherited here; these are this tier's own measured numbers.

| | RGBA16F | RGBA8 |
|---|---|---|
| acknowledgement (adapter admission, incl. streamed source digest) | 2038.9 ms | 1025.1 ms |
| first displayed frame — Keeps | 6.3 / 1.8 ms | 8.8 / 12.9 ms |
| first displayed frame — 20 cycles median / max | 7.7 / 11.5 ms | 10.3 / 14.6 ms |
| exact settle — Keeps | 5408.6 / 5555.8 ms | 1432.4 / 1343.8 ms |
| exact settle — 20 cycles min / median / p95 / max | 2880.5 / 3318.6 / 4270.7 / 5346.7 ms | 1269.1 / 1414.7 / 2078.8 / 2168.2 ms |
| Keep | 17.2 / 12.7 ms | 12.2 / 9.1 ms |
| four History steps, each re-proved by the independent oracle | 9034.6 ms | 3692.2 ms |
| whole fixture | 109,639.9 ms | 44,751.0 ms |

Exact settle at 12 MP is well outside the S0 one-second target on both backends. That is reported,
not excused: the progressive draft appears in single-digit milliseconds and Keep stays unavailable
until the exact frame settles.

### Refusal matrix at 12 MP

Measured by the `CP_PROOF_CENSUS=1` S1 cells in
`src/ui/canvas/agent/creativePartnerCandidateAdapter.parity.browser.test.ts`, on both backends, with
the real adapter. Every refusal retained zero carriers.

| path | 12 MP outcome | stage |
|---|---|---|
| `whole-photo-stream` | measured | prepare + Keep |
| `region-carrier-proof` | refused `capacity` | region adoption |
| `masked-stage-proof` | refused `capacity` | region adoption |
| `frozen-protection` | refused `capacity` | region adoption |
| `manual-capture` | refused `capacity` | manual prepare |
| `provider-capture` | refused `capacity` | provider original capture |
| `comparison-capture` | refused `capacity` | comparison |
| `region-registry-proof` | refused by the budget | not run at 12 MP: the cell holds four frames and four clones directly, 768 MB, which is what the budget exists to refuse |

### Not yet admitted (superseded — see [Live on the unpatched tree](#live-on-the-unpatched-tree))

At the time this section was written, in the tree as committed, a 12 MP source was admitted by the adapter — the session gate charges the
streamed term, the source digest streams over 192 tiles with a 420 B maximum SHA input and no
full-resolution carrier — and then `prepare` refuses `unsupported`, with History 0 and the source
unchanged (`/private/tmp/cp10-evidence/product/4000x3000-*-cycles0.json`, admission 2344.4 ms).

The refusal came from `src/lib/automation/agent/creativePartner/ownedGraphCompiler.ts`, whose
pristine-shape branch bounded every source at 3 MP. Lane `tier-enablement` has since replaced that
literal with the registry's own per-path admission and split
`regionalCorrectionAdmission.ts`'s shared grid bound per entry point, so the pristine shape is
recognised above 3 MP without raising any full-frame caller's cap.


## S1 tier two — 24 MP

Run 2026-09-07 by lane `source-tiers`, immediately after tier one and on the same declared
configuration: Apple M5 Pro, `ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified
Version)`, Chromium via Playwright, Node 24.20.0, one 6000x4000 generated opaque identity raster,
whole-photo pointwise graph, `masked-adjustment-v1`, empty session History at start. Raw receipts:
`/private/tmp/cp10-evidence/product/6000x4000-*-cycles20.json`.

The same caveat as tier one applied at the time: **measured with the `ownedGraphCompiler.ts` gate
lifted, which was not lifted in the tree.** That gate has since landed and this tier was re-measured
without it; see [Live on the unpatched tree](#live-on-the-unpatched-tree).

### Streamed proof, per backend

| | RGBA16F | RGBA8 |
|---|---|---|
| tiles read / expected | 384 / 384 | 384 / 384 |
| bytes examined | 384,000,000 (= w·h·16) | 96,000,000 (= w·h·4) |
| alpha/finite channels examined | 96,000,000 | 96,000,000 |
| largest single readback | 1,048,576 B | 262,144 B |
| largest SHA input | 420 B | 420 B |
| full-resolution CPU carrier held | none | none |
| cancel at display / after the first tile read | refused / refused | refused / refused |
| History after both cancels | 0 | 0 |

### Two Keeps, two Undo, two Redo

Two distinct exact kept digests, each matching an independently re-derived native oracle; exactly two
History entries; `undo, undo, redo, redo` reproduced `kept[0], initial, kept[0], kept[1]` exactly on
both backends; original resource witness and serialized source model unchanged.

### Twenty prepare/release cycles

| | RGBA16F | RGBA8 |
|---|---|---|
| native texture bytes across cycles | 960,000,000 (single value) | 480,000,000 (single value) |
| retained native captures per cycle | 0 | 0 |
| History growth per cycle | 0 | 0 |
| progressive frames (Keep unavailable on each) | 23 | 23 |

### Peaks, accounted versus measured

| | RGBA16F | RGBA8 |
|---|---|---|
| GPU texture peak (separate ceiling) | 1,152,000,000 B | 576,000,000 B |
| proof-pool reserved peak | 25,625,600 B | 6,407,168 B |
| accounted proof requirement | 167,772,160 B | 167,772,160 B |
| unchanged proof ceiling | 536,870,912 B | 536,870,912 B |
| headroom against the proof ceiling | 369,098,752 B | 369,098,752 B |
| declared document bytes | 384,000,000 B | 192,000,000 B |
| headroom against the 512 MiB tab ceiling | 152,870,912 B | 344,870,912 B |

The proof requirement is identical at 3, 12 and 24 MP because the streamed term is size-independent.
What does move with the source is outside the proof budget and is reported separately: **at 24 MP
RGBA16F the document alone is 71.5% of the unchanged 512 MiB document/tab allowance, and the GPU
texture peak is 1.15 GB.** Those are the two numbers that will decide whether a tier three is
possible, and neither is a proof-ceiling problem.

### Timing — observations for the configuration above, not a promise

| | RGBA16F | RGBA8 |
|---|---|---|
| acknowledgement (admission incl. streamed source digest) | 4417.2 ms | 2488.7 ms |
| first displayed frame — Keeps | 6.0 / 2.0 ms | 8.1 / 3.6 ms |
| first displayed frame — 20 cycles median / max | 7.4 / 13.3 ms | 5.5 / 15.4 ms |
| exact settle — Keeps | 6671.5 / 8791.0 ms | 2896.6 / 2876.3 ms |
| exact settle — 20 cycles min / median / p95 / max | 5474.6 / 6102.9 / 7219.8 / 8708.2 ms | 2770.2 / 2949.7 / 3057.3 / 3375.2 ms |
| Keep | 15.0 / 11.1 ms | 14.2 / 8.6 ms |
| four History steps, each re-proved by the oracle | 19,305.0 ms | 7056.8 ms |
| whole fixture | 200,734.9 ms | 86,769.0 ms |

Exact settle scales close to linearly with pixels and is far outside the S0 one-second target; the
progressive draft still appears in single-digit milliseconds and Keep stays unavailable until the
exact frame settles. Nothing here is a claim about any other machine, and `maximumDimension` is 6000
because 6000 is the widest edge measured — a 24 MP source shaped 12000x2000 has no receipt.

### Refusal matrix at 24 MP

Both backends, real adapter, zero retained carriers in every refusal.

| path | 24 MP outcome | stage |
|---|---|---|
| `whole-photo-stream` | measured | prepare + Keep |
| `region-carrier-proof` | refused `capacity` | region adoption |
| `masked-stage-proof` | refused `capacity` | region adoption |
| `frozen-protection` | refused `capacity` | region adoption |
| `manual-capture` | refused `capacity` | manual prepare |
| `provider-capture` | refused `capacity` | provider original capture |
| `comparison-capture` | refused `capacity` | comparison |

### The tier-two ceiling is now the tile-coverage ceiling

`CREATIVE_STREAMED_SOURCE_PIXELS_V1` is 24,000,000 and `CREATIVE_PARTNER_MAX_PROOF_PIXELS_V1`
(`resources/tileCoverage.ts`, CP10) is also 24,000,000, so the two are now exactly equal and
`regionalPreservationBudget.test.ts` pins the streamed cap at or below it. A tier three would
therefore need CP10 to raise the tile-coverage extent first — the streamed budget alone could not
carry it — before the document/tab allowance (384 MB of 512 MiB already spent at 24 MP RGBA16F) and
the GPU texture peak (1.15 GB) were even reached.

### What is still not claimed

Spatial operations at any tier above 3 MP; regional, protected, manual, provider or comparison work
above 3 MP; any device other than the one declared; any maximum-dimension shape other than the two
measured; imported-photograph or aesthetic quality; and the mounted public Ask UI, which this harness
does not drive.


## Live on the unpatched tree

Run 2026-09-07 by lane `tier-enablement`, after landing the two changes the tier was waiting on:
`ownedGraphCompiler.ts` reads the release registry's per-path admission instead of its
`3_000_000` literal, and `regionalCorrectionAdmission.ts` splits its shared source-pixel grid bound
per entry point so a pristine raster above 3 MP is recognised as pristine while every full-frame
caller keeps refusing at 3 MP. **No patch of any kind was applied for these runs**, and the registry
flag `streamedTierQualification.hostAdmitted` was only set to `true` after they were green.

**Declared configuration**, unchanged from the sections above and not generalisable past it: Apple
M5 Pro, `ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified Version)`, Chromium via
Playwright, Node 24.20.0, one generated opaque identity raster per cell, whole-photo pointwise graph
(exposure + temperature), `masked-adjustment-v1` strategy, empty session History at start.

Command, one cell at a time on port 4203:

```sh
CP10_LIFECYCLE_20=1 CP10_REQUIRE_SCALE=1 CP10_REQUIRE_STREAMING=1 CP10_REQUIRE_PROGRESSIVE=1 \
  npx playwright test --config experiments/cp10/playwright.cp10.config.ts \
  experiments/cp10/cp10-product.agent-run.browser.spec.ts --grep '<size> RGBA8=<bool>'
```

All four cells returned `qualified`: 4000x3000 RGBA16F (2.1 m), 4000x3000 RGBA8 (1.1 m), 6000x4000
RGBA16F (3.4 m), 6000x4000 RGBA8 (1.5 m). Receipts:
`/private/tmp/cp-claude-evidence/tier-enablement/product-receipts/`.

### Streamed proof and lifecycle, per tier and backend

| | 12 MP RGBA16F | 12 MP RGBA8 | 24 MP RGBA16F | 24 MP RGBA8 |
|---|---|---|---|---|
| tiles read / expected | 192 / 192 | 192 / 192 | 384 / 384 | 384 / 384 |
| bytes examined | 192,000,000 | 48,000,000 | 384,000,000 | 96,000,000 |
| alpha/finite channels examined | 48,000,000 | 48,000,000 | 96,000,000 | 96,000,000 |
| largest single readback | 1,048,576 B | 262,144 B | 1,048,576 B | 262,144 B |
| largest SHA input | 420 B | 420 B | 420 B | 420 B |
| full-resolution CPU carrier held | none | none | none | none |
| cancel at display / after first tile read | refused / refused | refused / refused | refused / refused | refused / refused |
| distinct kept digests, each re-derived by the independent oracle | 2 | 2 | 2 | 2 |
| History after two Keeps, then `undo, undo, redo, redo` | exact | exact | exact | exact |
| progressive frames, Keep unavailable on every one | 23 | 23 | 23 | 23 |
| prepare/release cycles | 20 | 20 | 20 | 20 |
| native texture bytes across those cycles (single value) | 480,000,000 | 240,000,000 | 960,000,000 | 480,000,000 |
| retained native capture bytes per cycle | 0 | 0 | 0 | 0 |

### Peaks, accounted versus measured

| | 12 MP RGBA16F | 12 MP RGBA8 | 24 MP RGBA16F | 24 MP RGBA8 |
|---|---|---|---|---|
| GPU texture peak (separate ceiling, not the proof budget) | 576,000,000 B | 288,000,000 B | 1,152,000,000 B | 576,000,000 B |
| proof-pool reserved peak | 17,433,600 B | 4,359,168 B | 25,625,600 B | 6,407,168 B |
| unchanged proof ceiling | 536,870,912 B | 536,870,912 B | 536,870,912 B | 536,870,912 B |
| declared document bytes | 192,000,000 B | 192,000,000 B | 384,000,000 B | 384,000,000 B |
| History bytes after the run | 0 | 0 | 0 | 0 |

No ceiling was changed and no term was lowered. The proof-pool peak is two orders of magnitude below
the unchanged 512 MiB proof ceiling at every cell, because the streamed term is size-independent.

### Timing — observations for the configuration above, not a promise

CP2 §9's S0 targets are not inherited here; these are this tier's own measured numbers, and the exact
settle is far outside the S0 one-second target at both tiers on both backends. What stays inside it
is the progressive draft, which appears in single-digit milliseconds and cannot enable Keep.

| | 12 MP RGBA16F | 12 MP RGBA8 | 24 MP RGBA16F | 24 MP RGBA8 |
|---|---|---|---|---|
| acknowledgement (admission incl. streamed source digest) | 2523.0 ms | 1039.7 ms | 4460.5 ms | 1912.9 ms |
| first displayed frame — 20 cycles median / max | 7.0 / 11.1 ms | 6.9 / 11.1 ms | 7.0 / 12.9 ms | 11.1 / 14.5 ms |
| exact settle — Keeps | 4546.1 / 3683.8 ms | 1428.9 / 1835.8 ms | 5913.4 / 6135.6 ms | 2550.8 / 2580.4 ms |
| exact settle — 20 cycles min / median / p95 / max | 3533.1 / 4107.5 / 4816.5 / 5669.6 ms | 1408.4 / 2354.9 / 2614.3 / 2729.7 ms | 5989.9 / 6644.1 / 7628.8 / 8097.8 ms | 2593.1 / 2942.1 / 3021.4 / 3025.4 ms |
| Keep | 15.3 / 13.5 ms | 12.7 / 14.3 ms | 13.6 / 11.1 ms | 11.8 / 8.9 ms |
| four History steps, each re-proved by the independent oracle | 11,721.6 ms | 5083.2 ms | 16,483.5 ms | 6708.6 ms |
| whole fixture | 122,837.7 ms | 59,822.9 ms | 197,865.2 ms | 83,343.5 ms |

### Refusal matrix, at the declared ceiling

`CP_PROOF_CENSUS=1 npx vitest run
src/ui/canvas/agent/creativePartnerCandidateAdapter.parity.browser.test.ts --no-file-parallelism`,
50/50 passing. The S1 cells read their extent off the registry, so they now run at 6000x4000 — the
declared ceiling — on the real adapter, on both backends. Every refusal retained zero carriers and
left the source unchanged. Receipts: `/private/tmp/cp-claude-evidence/tier-enablement/census-receipts/`.

| path | 24 MP outcome, both backends | stage |
|---|---|---|
| `whole-photo-stream` | measured | prepare + Keep |
| `region-carrier-proof` | refused `capacity` | region adoption |
| `masked-stage-proof` | refused `capacity` | region adoption |
| `frozen-protection` | refused `capacity` | region adoption |
| `manual-capture` | refused `capacity` | manual prepare |
| `provider-capture` | refused `capacity` | provider original capture |
| `comparison-capture` | refused `capacity` | comparison |
| `region-registry-proof` | not run above 3 MP | that cell holds four frames and four clones directly, which is what the budget exists to refuse |

### The mounted public journey

This harness does not drive the Ask UI, so the tier is separately proved through it by
`tests/e2e/cp-tiers.agent-run.browser.spec.ts` (agent config, port 4193): import a 4000x3000 and then
a 6000x4000 photo, ask “Make it brighter”, watch a labelled progressive draft with Keep disabled,
then the exact settle with Keep enabled, Keep, and a native Undo. Both passed — 11.8 s and 13.3 s —
with the source digest byte-identical before the draft, after Keep and after Undo. That is a
different evidence channel from everything above and neither substitutes for the other.

### What this section still does not claim

Spatial operations above 3 MP; regional, protected, manual, provider or comparison work above 3 MP;
any device other than the one declared; any maximum-dimension shape other than the two measured;
imported-photograph or aesthetic quality. One further boundary is now worth stating plainly: the
tier is a **pristine** identity raster tier, so a second assignment on a photo that already carries a
kept adjustment is an already-edited stack, which has no streamed receipt and refuses above 3 MP.
