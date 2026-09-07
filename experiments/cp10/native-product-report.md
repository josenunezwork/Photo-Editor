# CP10 product resource qualification handoff

> Sections above this line were written before the harness ran. It has since run: see
> [S1 tier one — 12 MP](#s1-tier-one-12-mp) for the measured results and their limits.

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
No receipts exist for this new harness at handoff.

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

**These numbers were measured with one gate lifted that is not lifted in the tree.** See
[Not yet admitted](#not-yet-admitted) below. The registry declares the tier with `hostAdmitted: false`
for exactly this reason, so nothing here is advertised as available.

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

### Not yet admitted

In the tree as committed, a 12 MP source is admitted by the adapter — the session gate charges the
streamed term, the source digest streams over 192 tiles with a 420 B maximum SHA input and no
full-resolution carrier — and then `prepare` refuses `unsupported`, with History 0 and the source
unchanged (`/private/tmp/cp10-evidence/product/4000x3000-*-cycles0.json`, admission 2344.4 ms).

The refusal comes from `src/lib/automation/agent/creativePartner/ownedGraphCompiler.ts`, whose
pristine-shape branch bounds every source at 3 MP. That file belongs to CP06, so this lane proposes
the change rather than making it: see
`/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/1f909c4a-7167-4b2b-b19c-0dde3081c422/scratchpad/proposals/source-tiers-ownedGraphCompiler.md`.
Until it lands, `streamedTierQualification.hostAdmitted` stays `false` and the registry advertises
nothing above 3 MP.
