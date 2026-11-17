# Project Hub thumbnail measurements

Measured locally on 2026-11-16. Baseline: `5932f58c5`; implementation: `d413fcd95`
(including `dd3725000`). Raw anonymous samples are in
[`project-hub-thumbnails.samples.json`](project-hub-thumbnails.samples.json).

## Method and claim boundary

- One Chromium worker, one private agentic Vite server at port 43300, 1440 × 900 CSS pixels,
  device pixel ratio 2, and the existing large thumbnail setting. This is development-server
  evidence, not a production-build measurement. Other implementation lanes shared the machine.
- Five projects with twenty references each. Twenty distinct real 24–50 MP photographs back
  the collections; projects share immutable snapshot resources, as duplicated/subset projects do.
  This does not measure one hundred unique physical photo resources or linked file handles.
- Seeding happens before timing. Full-size local snapshots use the current content-addressed
  compressed storage format. Each cold trial restores the original bounded 192-pixel derivatives,
  clears Chromium's HTTP cache, and reloads the application. Warm follows after viewing the grid
  and its last row, preserving generated derivatives. Warm denotes durable derivative reuse;
  Playwright routing disables the normal HTTP cache, and OS file caches are not cleared.
- The script opens Projects, focuses a project card, enters it with Enter, and clicks a photo
  selection target. Hub and grid interaction times include those Playwright actions. Scroll
  reveals the last row through Playwright's hover scrolling. Sharpness waits for every image
  intersecting the viewport to have decoded enough intrinsic pixels for its fitted size at DPR 2
  (within two pixels of rounding, capped by the existing 1024-pixel rendering limit).
- Hub times start at navigation. Grid times start before opening the project. Scroll time starts
  before revealing the last row. Each reported value is the median of three complete trials;
  there are no discarded timed trials in the retained before/after sample sets.
- A buffered Long Tasks observer records main-thread tasks of at least 50 ms. Main-page JS heap
  is sampled every 50 ms, which cannot sample transient allocations during a blocking task and
  excludes worker heaps. Chromium process-tree RSS is sampled every 250 ms from `ps`; this sums
  process RSS, including shared pages, rather than measuring unique physical memory.

## Results

Times in seconds, medians of three:

| Step | Cold before | Cold after | Warm before | Warm after |
| --- | ---: | ---: | ---: | ---: |
| App load → Hub interactive | 0.644 | 0.571 | 0.612 | 0.560 |
| App load → visible covers sharp | 5.335 | 3.770 | 0.640 | 0.575 |
| Open project → grid accepts selection | 1.625 | 0.202 | 1.790 | 0.246 |
| Open project → visible tiles sharp | 12.296 | 8.649 | 3.388 | 0.247 |
| Reveal last row → visible tiles sharp | 4.429 | 2.570 | 0.852 | 0.025 |

| Main-thread long tasks by phase | Cold before | Cold after | Warm before | Warm after |
| --- | ---: | ---: | ---: | ---: |
| Hub | 5 / 4.775 s | 0 / 0 s | 0 / 0 s | 0 / 0 s |
| Grid | 11 / 11.426 s | 0 / 0 s | 3 / 3.021 s | 0 / 0 s |
| Scroll | 4 / 4.126 s | 0 / 0 s | 1 / 0.821 s | 0 / 0 s |

Counts and durations above are independently computed medians per phase. Every final after
journey recorded zero main-thread long tasks; the baseline's longest individual observed task
was 3.166 seconds.

| Sampled peak memory, MiB | Cold before | Cold after | Warm before | Warm after |
| --- | ---: | ---: | ---: | ---: |
| Main-page JS heap | 679 | 227 | 692 | 263 |
| Chromium process-tree RSS | 1875 | 2489 | 1910 | 1815 |

Cold aggregate RSS increases about 33% with two concurrent full-photo decoders. The lower
main-page heap is not a claim of lower total memory. Warm aggregate RSS is about 5% lower.
Current content-addressed snapshots still fully inflate each composite inside the worker;
streaming inflation or a separately stored sharp derivative would be additional memory work.

## Implementation and decisions

- `projectGridThumbnails.ts` yields before admission, permits at most two active jobs, and uses
  a worker for snapshot inflation/fitting and linked JPEG/PNG/WebP decode. The worker preserves
  existing alpha-weighted snapshot fitting and the 48 KiB durable derivative budget.
- Workers are reused between adjacent jobs and terminated after 750 ms idle. Worker failures
  and a 30-second job timeout release the worker; browsers without Worker/OffscreenCanvas retain
  the stored preview rather than decoding a large source on the UI thread.
- `ProjectGridThumbnail.tsx` checks visibility again when queued work starts, uses asynchronous
  lazy image decoding, and seeds the shared source cache from loaded durable derivatives.
- Completed derivatives still use the existing fresh-row/source-identity guard when navigation
  or an image-load render replaces the effect during decoding. Previously that replacement
  could discard the durable write, leaving a warm reload to regenerate the same photo.

Two workers are a responsiveness/throughput decision with an explicit cold-memory cost.
The integration owner should retain that cost in the product decision record. Worker absence
or failure leaves a useful stored derivative visible; no main-thread full-photo fallback remains.

## Visual and verification evidence

Before/after Hub and grid screenshots, cold and warm, were inspected by the implementation
agent on the real photographs. Fitting, colour, detail, and tile layout show no visible regression;
focus decoration differs in one warm capture. Layout did not change, so 1280 × 720 was not measured.

The single local Playwright script, original samples, browser profile and private screenshots remain
under the assigned scratch directory ending in `scratchpad/cx-hubperf/` (`measure.cjs`,
`before.json`, `after.json`, and anonymous `before-*.png` / `after-*.png`). No original photo names,
photo bytes, or screenshots are committed or sent to an external origin.

Passed `npm run typecheck` and the four focused Vitest files, 15 tests:

- `src/lib/library/projectGridThumbnails.test.ts`
- `src/lib/library/projectThumbnailRender.test.ts`
- `src/lib/library/projectThumbnailCache.test.ts`
- `src/ui/projects/ProjectGridThumbnail.test.tsx`

No existing end-to-end assertion needs updating. Existing `tests/e2e` files were not run; the
integration owner still owns browser suites, production build, bundle/chunk inspection, lint,
pins, census, and landing gates. No gate or production-bundle claim is made here. Browsers other
than Chromium, browser-linked real file handles, unique-source 100-photo residency, and repeated
scrolling beyond this twenty-photo project were not measured.
