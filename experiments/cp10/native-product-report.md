# CP10 product resource qualification handoff — prepared, not run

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
