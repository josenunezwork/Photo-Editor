# Speed benchmark

`npm run bench:speed` times seven steps a person waits through, from a fixed photo set, and prints one table and
`TOTAL <seconds>s (median)`. It writes a numeric receipt to `.tmp/bench/speed/<timestamp>.json`. It is a
measurement tool, not a gate: nothing runs it automatically and it asserts no threshold
([decision](../adr/0207-a-wall-clock-speed-bench-drives-the-real-app-headlessly.md)).

## Run it

```bash
npm run bench:speed                               # all seven steps, 3 runs each, shared preview at 4190
npm run bench:speed -- --runs 5                   # more runs for a tighter median
npm run bench:speed -- --steps open-photo,apply-edit
npm run bench:speed -- --cpu-profile cli-batch    # plus one untimed, profiled run of that step
npm run bench:speed -- --profile adr0162          # ADR 0162 profile (b): 4x CPU, 20 Mbps / 40 ms
npm run bench:speed -- --folder <dir> --list <file>
# Ask step (opt-in): an agentic dev server calling the bench's replay engine port
VITE_AGENTIC_BUILD=true VITE_GENERAL_IMAGE_WORKER_PORT=<W> npx vite --host 127.0.0.1 --port <P> --strictPort
npm run bench:speed -- --url http://127.0.0.1:<P>/ --steps ask-first-result --engine-port <W>
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--url` | `http://127.0.0.1:4190/` | App under test. Loopback only. The receipt records its `/__meta.json` commit. Do not build your own; use the shared preview. |
| `--runs` | `3` | Runs per step (1–25). Each browser run uses a fresh browser context. |
| `--profile` | `none` | `adr0162` applies the CPU and network throttling of [ADR 0162](../adr/0162-experience-tied-bundle-guards.md) to every browser step. |
| `--folder` | development mailbox photos | Folder holding the photos. Paths containing `holdout` or `heldout` are refused, also after symlinks. |
| `--list` | first 30 of the sorted named list | JSON string array or one file name per line. Without it, the default set is the first 30 names of `smbMailboxPhotoNames` (`tests/runner/smb-development-photo-files.ts`), sorted. The folder is never listed. |
| `--steps` | all | Comma list of step ids below. Browser steps run in order as one pass, so a later step also runs the earlier ones as setup (only selected steps are timed). |
| `--cpu-profile` | off | After the timed runs, one extra untimed run of this step with a CPU profile saved under `.tmp/bench/speed/profiles/`; the top three self-time hot spots are printed and kept in the receipt. Browser steps use the DevTools profiler (main thread); `cli-batch` uses `NODE_OPTIONS=--cpu-prof`, so every Node process and worker of the CLI writes a profile. |
| `--out` | `.tmp/bench/speed/<timestamp>.json` | Receipt path. |
| `--engine-port` | `48732` | Loopback port where the Ask step starts its replay engine. It must be the port the app at `--url` calls (`VITE_GENERAL_IMAGE_WORKER_PORT`). The step refuses a port already in use, so it never reaches a real engine. |

Run it on a quiet machine. The browser runs headless Chromium on the Metal GPU path
(`scripts/headlessBrowser/launchOptions.mjs`) at 1440×900. No request leaves the machine: any non-loopback
request fails the run, and the CLI step fails unless its own summary reports `localOnly`, zero provider requests
and zero spend.

## The steps

All times are wall-clock seconds. Browser start events are the trigger's own DOM event `timeStamp`; end events
are stamped in the page with `performance.now()` (same clock). The app is not modified: the bench watches the DOM,
WebGL draw calls on canvases at least 200 px square inside `#canvas-workspace`, and the export folder.

| Id | Step | Start event | End event |
| --- | --- | --- | --- |
| `cold-start` | cold start | Navigation (the page's time origin) in a fresh context: empty cache, no service worker. | Usable Hub, as `check-startup-timing.ts` defines it: `#project-hub` holds an enabled "Open the layered sample document" or "Choose Photo" button, stamped in the next animation frame. |
| `import-folder` | import a folder | `click` on the project screen's **Add Folder…** in a new empty project. The picker returns an OPFS folder holding the photos, written before the timer starts, so the app's own folder scan and ingest run. | The first animation frame in which every photo has a tile (`[data-project-doc-tile]`). |
| `first-thumbnail` | first thumbnail | Same `click` as `import-folder`. | The first animation frame in which a tile thumbnail (`img[data-project-doc-thumbnail]`) has decoded pixels. |
| `open-photo` | open a photo | `dblclick` on the first photo's thumbnail (its button is named `photo-01`). | The animation frame after the last workspace canvas draw, once 500 ms pass with no further draw. |
| `apply-edit` | apply an edit | `click` on **Image › Auto Levels**, the menu command a person uses. It adds a non-destructive Levels node computed from the photo's histogram, so it is the same edit for the same photo. | As `open-photo`. |
| `export-batch` | export the batch | `click` on **Save N Photos to Folder…** in **Export Photos…** with a fresh device's defaults: every photo, JPEG, full size, 90 % quality, no CSV. The folder picker returns an empty OPFS folder. | Every one of the N image files in that folder has committed bytes (polled every 20 ms). |
| `cli-batch` | CLI batch | Spawn of `npm run --silent catalogue:release -- --in <staged> --out <fresh>` from the checkout. | Process exit. Exit 0 (all released) and 2 (completed with holds) count; 1 fails the run. |

`catalogue:release` is the CLI step because it is the documented catalogue release route (Prepare, then Method
on held originals), runs entirely on device, is deterministic for fixed inputs, and costs nothing. Each run gets
a fresh `--out` folder so nothing resumes. Inputs are copied as `photo-NN.<ext>` into a private temp folder
first (untimed), and removed afterwards.

| `ask-first-result` | Ask first result (replayed turn) | `click` on **Send with photo**, after Ask (opened by the engine link, `#engine=<token>`, on a synthetic 1600×1200 PNG the bench generates) was given the fixed request "Turn the sky into a dramatic orange sunset". | The animation frame after the first workspace canvas draw that follows the planner turn's response: the first visible draft, of any size. |

The Ask step is opt-in (`--steps ask-first-result`) and runs in its own fresh context per run. It needs an
agentic build at `--url`; the shared 4190 preview is standalone and has no engine. The bench starts the replay
engine (`scripts/generalImageWorker/replayService.ts`) in-process on `--engine-port`, pairs with it as the real
engine's link does, and closes it at the end. Every model turn is a fixture answered at once, nothing is
generated and nothing is spent, so the number is **the editor and worker cost of an Ask send with a replayed
turn, not end-to-end Ask latency**. The receipt's `ask` section splits it into stages that add up to the step:
`request built` (click → first `/v1/turn` request), `planner turn (replayed)`, `program run` (planner reply →
the next turn or the draw), `review turns (replayed)`, `to first draw`, `first draft painted` (draw → frame),
each with median and spread, plus the drawn canvas size and the 1-minute load average per run. Turn times
come from the browser's network timing. It reads no photo folder, and it stays out of TOTAL and the worst step.

TOTAL is the sum of step medians. `import-folder` and `first-thumbnail` share a start event, so they count once,
as the longer of the two.

## What it measures

- Browser steps measure the build the preview serves (`previewCommit` in the receipt); the CLI step measures the
  checkout that runs the bench (`checkoutCommit`, `checkoutDirty`). Compare like with like.
- The receipt holds numbers only: commit ids, machine (platform, CPU model and count, memory), Node and Chromium
  versions, sha256 and byte size per input plus one digest over them, per-run seconds, median, max, min and
  spread per step, CLI exit codes and released/held counts, and hot spots when profiled. Never file names,
  paths or images.
- Commit a baseline only as numeric JSON under `docs/bench/speed/`.

## Baseline and noise floor

Recorded 2026-12-06 on an Apple M5 Pro (18 cores, 64 GiB), Node 26, Chromium 149, unthrottled, 30 photos
(1.7 MB, 1000×1000 JPEG), preview `685f709a2`, checkout `4b89a9be7` (dirty only by the `bench:*` rows in
`package.json`). Receipts: [run 1](../bench/speed/2026-12-06-run1.json), [run 2](../bench/speed/2026-12-06-run2.json).

| Step | Run 1 median s | Run 2 median s | Spread over all 6 runs s | Spread / median |
| --- | ---: | ---: | ---: | ---: |
| cold start | 0.148 | 0.142 | 0.024 | 16 % |
| import a folder | 0.327 | 0.310 | 0.038 | 12 % |
| first thumbnail | 0.302 | 0.278 | 0.033 | 11 % |
| open a photo | 0.581 | 0.576 | 0.061 | 10 % |
| apply an edit | 0.425 | 0.376 | 0.057 | 13 % |
| export the batch | 0.455 | 0.456 | 0.039 | 9 % |
| CLI batch | 74.792 | 79.853 | 8.988 | 12 % |
| **TOTAL (median)** | **76.728** | **81.713** | | |

**Noise floor.** A change claims a speed-up on a step only when its median beats the baseline median by more than
that step's six-run spread above (about 10–16 %). For the CLI batch, that is about 9 s. Medians of the
CLI batch moved 5 s between two identical runs, so compare it with `--runs 5` or more.

**Worst step: CLI batch.** One untimed run with `--cpu-profile cli-batch` sampled 100.8 s of CPU across 14 Node
processes and workers (9.2 s of it GC). The headless browser that `catalogue:release` drives is not in these
profiles. Top self time:

| Self time | Share | Function | Location |
| ---: | ---: | --- | --- |
| 13.6 s | 13.5 % | Playwright pipe transport: `JSON.parse` of each browser→Node protocol message | `node_modules/playwright-core/lib/coreBundle.js:38838` |
| 6.6 s | 6.6 % | `pass` (distance-transform pass) | `src/lib/marketplace/morphology.ts:24` |
| 6.1 s | 6.0 % | `qualifyEncodedProductImage` | `src/lib/marketplace/qualification.ts:544` |

The bench maps repo TypeScript lines back to the defining source line, because vite-node runs transformed code
and `--cpu-prof` ignores source maps.

Under `--profile adr0162`, cold start measured 1.55 s median over three runs (2026-12-06, same preview), above
the 950 ms local threshold in `check-startup-timing.ts`. That script launches headless Chromium on a different
path, so the two figures are not yet comparable.
