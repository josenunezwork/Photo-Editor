# Campaign Editions: Channel Layouts

`scripts/campaignEditions/layouts/index.ts` exports `openLayouts(context)` and
`LayoutHold`. This local producer accepts the shared `EditionContext`, `Promotion`,
and `ChannelId` types. Core supplies the approved brand, captured static TrueType
font bytes, literal promotion facts, and original photo bytes from a VERIFIED
catalog run. It owns catalog verification, eligibility, approval, and publishing.
The renderer accepts no source paths and performs no publication or provider calls.

## Artboards

| Channel | Native size | Composition | Minimum product / SKU size |
| --- | --- | --- | --- |
| `square` | 1080 × 1080 px | Storefront header, wide white photo well, split product and price footer | 30 / 24 px |
| `story` | 1080 × 1920 px | Brand and product above a tall photo well, dark price and SKU panel | 40 / 28 px |
| `banner` | 1200 × 628 px | Photo on the left, vertical accent separator, facts on the right | 28 / 22 px |

These are independent compositions, built from original photos rather than old
card rasters. Facts appear once: approved brand, literal product, price label,
literal price, and actual SKU. Source photographic labels remain part of the
unaltered photo. No slogan or decorative promotion ID is generated. Brand accent
colors occupy frames or surfaces; factual text uses separately checked contrast.
Story text uses inset regions; bottom clearance depends on the actual glyph ink,
including descenders. The returned ink boxes give the measured clearance for each
render. Channel artwork does not promise a uniform 100 px ink clearance or a
platform-specific overlay-safe area.

`render(channel, promotion, photo)` returns native PNG `bytes`, `width`, `height`,
the actual contained source-frame `photoBox`, and actual ink `textBoxes` keyed by
`brand`, `product`, `priceLabel`, `price`, and `sku`. Photo boxes can have fractional
dimensions because the original aspect ratio is preserved. A photo box includes
white space already present in the source; it is not an inferred object mask.
Text boxes are unions of actual glyph ink, not nominal reserved slots.

## Admission and fidelity

Original bytes must match `promotion.photoSha256`. A mismatch is a systemic
integrity error. The existing `graphicsPack` raster admission accepts supported
baseline JPEG and plain admissible PNG, including alpha. Its contain planner
preserves the complete original frame and refuses upscaling. Its resampler
composes alpha on opaque white in linear light. The producer checks the fitted
PNG against exact intended pixels and an independent sample oracle, then copies
that well into the artboard. Near-blank fitted content is held. Near-white real
products with visible detail remain eligible.

All text uses the existing `dataMerge` static font inspection and offline
Chromium renderer. This checks the complete literal's supported glyph and shaping
coverage, every rendered line's exact custom face, visible glyph ink, full
advance and line bounds, padded containment, and at least 4.5:1 contrast. There
is no browser system-font fallback. Fitting tries only the sizes declared in
`design.ts`; it wraps at existing spaces while preserving the original substrings
exactly. It never ellipsizes, clips, changes currency punctuation, or reduces text
below the declared minimum. A maximum admitted text length is an input bound,
not a promise that every string can fit every channel.

## Lifecycle and bounded work

Reuse one open renderer for sequential calls, then `await close()` in `finally`.
Concurrent render calls and closing during a render are rejected. Context font,
brand, promotion facts, and photo bytes are captured so caller mutation during
awaits cannot alter an in-flight result. Completed outputs are deterministic for
the same inputs, layout implementation, and checked font/browser environment.

Within that session, repeated originals reuse only the already independently
checked fitted photo well. The cache key binds SHA-256 of the actual rechecked
original bytes, exact well position and dimensions, the newly computed transform
and resource plan, and the relevant admission/render/detail constants. Every call
rechecks original hash, complete container admission, fit and all session limits
before reuse. A changed original fails even with a warm cache. The logical photo
work allowance is charged in full on hits.

Entries hold private copies of compact PNG bytes and their verified pixel digest.
A hit decodes that bounded PNG, rechecks its format, dimensions, alpha, white
padding, exact pixel digest and visible detail, and copies it into the current
native artboard. Only a successful independent pixel/oracle check and visible-detail
check can populate an entry. No source decode or resampling repeats on a hit.
Promotion text, prices, brand, text masks, returned boxes and reusable plan objects
are not stored in the photo cache. Callers cannot obtain or mutate its dedicated,
unpooled backing bytes. The existing
text-mask cache remains separate and literal-bound.

The photo cache uses least-recently-used eviction and clears on `close()`, even if
closing the text renderer fails. It has no disk, persistence, cross-session or
external cache interface. A well larger than the byte allowance follows the fully
checked uncached path. Unique originals reuse the PNG encoding and pixel digest
already required for cold verification; caching adds no source pass or encoding.
`openLayouts(context, { photoCache: { entries, bytes } })` optionally tightens the
photo cache limits; zero disables retention. Limits cannot exceed the defaults.
`photoCacheStats()` returns detached scalar hit/miss/eviction/bypass, current and
peak entry/byte counters, including after close; it exposes no cache contents.

| Limit | Value |
| --- | --- |
| Font / photo bytes | 8 MiB / 32 MiB |
| Brand / product / price / price label / SKU | 80 / 256 / 64 / 48 / 48 characters |
| Render attempts per session | 600, including failed attempts |
| Photo work per session | 12 billion resampler work units; inherited per-photo limits also apply |
| Returned PNG bytes per session | 512 MiB |
| Text raster calls per render | 240 |
| Text mask cache | 96 entries and 16 MiB, whichever is reached first |
| Verified photo well cache | 96 entries and 32 MiB, whichever is reached first |

Only typed expected text/content failures, ordinary photo admission/fit failures,
and insufficient photographed detail become `LayoutHold`, with a bounded reason.
Font corruption, browser/CDP failure, lifecycle misuse, session resource limits,
source hash mismatch, decoder integrity failures, and pixel-proof failures remain
normal errors. A held channel must be accounted for by core. Qualified sibling
channels require core's explicit partial-release policy; this producer never
decides whether to publish them.

## Focused qualification

`policy.test.ts` and `photo.test.ts` run without external fixture files.
`index.process.test.ts` uses the installed local Chromium and opts in when both
`CAMPAIGN_LAYOUT_CATALOG` and `CAMPAIGN_LAYOUT_FONT` are set. Set the former to the
existing verified run root and the latter to its captured `evidence/batch/font.ttf`.
Use the installed Node 24 executable to run:

```sh
node node_modules/vitest/vitest.mjs run scripts/campaignEditions/layouts --maxWorkers=1 --no-file-parallelism
```

The process suite exercises actual catalog JPEGs, every channel, near-white
products, repeated-SKU prices, exact contain pixels, alpha-on-white composition,
photo confinement, realistic long names, overfull maximum strings, exact currency,
unsupported glyphs, source substitution, input snapshots, and renderer lifecycle.
Warm/cold comparisons cover every channel and alpha, adjacent/reordered offers,
caller output mutation, poisoned originals, fresh sessions and all session caps
on cache hits. Small-fixture cache tests cover entry/byte eviction, over-cap
fallback, admission/fit/detail holds, geometry changes and detached counters.
Without those environment variables, the process suite is explicitly skipped;
that is not real-catalog qualification evidence.

`benchmark.process.test.ts` additionally opts in with `CAMPAIGN_LAYOUT_PERF` (a
new external output directory) and `CAMPAIGN_LAYOUT_FROZEN_MODULE` (the frozen
layout index used for comparison). It replays catalog verification, then renders
60 promotions from 24 exact originals, repeated two or three times with distinct
prices, adjacent repeats and reverse-order distant repeats. Each of the frozen,
cache-disabled and cached arms writes 180 native PNGs. The comparison checks every
encoded PNG byte, decoded RGBA byte and returned box. Receipts retain timings,
throughput, sampled process RSS and peak/current photo-cache accounting. Process
RSS is sampled within one shared process and is not an isolated memory benchmark.
All outputs and receipts belong outside Git. This layout benchmark excludes the
buyer PDF and does not directly compare with the prior 145.9 s graphics-plus-PDF
pilot.

Retained local qualification on Node 24.20.0 compared frozen `67e7016ef` with this
workflow using that 60-promotion workload:

| Arm | 180 native PNGs | Graphics / second |
| --- | --- | --- |
| Frozen layout branch | 76.99 s | 2.34 |
| Current, photo cache disabled | 78.12 s | 2.30 |
| Current, photo cache enabled | 42.71 s | 4.21 |

Every one of the 360 comparisons against frozen output passed for encoded bytes,
decoded RGBA and boxes. The cache had 108 hits and 72 misses, peaked at 72 entries
and 20,062,925 encoded PNG bytes (19.13 MiB), and retained zero entries/bytes after
close. Metadata is separately bounded by the entry cap. First-use render time was
1.9% higher than frozen; total elapsed time was 44.5% lower. These are one sequential
three-arm run's observations, not a repeated-run confidence interval. Fixtures,
native files, source hashes, arm receipts, scoped check logs and reproduction notes
are retained in the external `campaign-editions-20261106/qualification/perf/`
research directory. Synthetic prices in this workload are qualification inputs,
not approved client promotions.

Keep photos, fonts, generated graphics, receipts, and qualification logs outside
Git. The approval gallery should offer full-size inspection: small thumbnails
alone are insufficient for SKU review. Local graphic evidence does not establish
buyer-PDF, gallery, release ZIP, delta-package, or publication qualification.
