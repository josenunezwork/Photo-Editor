# Application performance probes

These bounded probes drive real editor file inputs, menus, downloads, canvas presentation, and
History. They support manual, controlled performance investigations; they are neither CI timing
tests nor a general benchmark framework. The measurements accepted with them are in git:
`.codex/perf3-application-performance.md` at the commit that [docs/README.md](../../docs/README.md) names.

Run **one process at a time**, with no concurrent builds/tests or other performance probes. Keep production source frozen. Use an isolated baseline checkout with its own dependencies. Both probes verify Vite-served raw source hashes against the selected checkout before measuring. They use the production callers in a Vite development session; these times are not shipped-bundle startup measurements.

```sh
PERF3_ROOT=/path/to/frozen-baseline PERF3_TAG=baseline \
  PERF3_CASE='{"kind":"png","width":1000,"height":1000,"targetWidth":800,"targetHeight":1000}' \
  PERF3_REPEAT=3 node tests/performance/applicationRound/run.mjs

PERF3_TAG=candidate-io PERF3_PNG_WIDTH=4031 PERF3_PNG_HEIGHT=3023 \
  PERF3_REPEATS=3 node tests/performance/documentRound/run.mjs
```

The default output directory is `/private/tmp/photo-perf3-evidence`; override it with
`PERF3_OUTPUT`. `PERF3_CHROME` selects native Chrome. The application probe requests Metal; the
IO probe records the selected renderer and accepts `PERF3_ANGLE=metal`. Baseline and candidate
must use matching settings.

- Application cases support generated mixed-alpha PNGs or the bundled seven-layer masked sample. Measurements include Scale click, History publication, terminal feedback, stable canvas capture, `gl.finish`, rAF gaps, long tasks and GPU-transfer calls. Exports before/after/Undo/Redo verify exact complete-action output. Baseline false publication-failure feedback is recorded explicitly.
- `PERF3_RESAMPLER_PROBE=1` adds a separate corrected resampling helper probe after the application actions. Never substitute it for complete-action evidence.
- `PERF3_CANCEL_AFTER_MS=100` requests cancellation from a browser timer. Use one repetition: a cancelled action has no Undo entry. Receipts distinguish intended timer time, actual dispatch, terminal cancellation and busy retirement. `PERF3_QA=escape`, `notifications` or `narrow` runs additional interaction assertions; QA timings include automation dispatch and are not the timer-based cancellation benchmark.
- IO runs open/save/export on a small odd image, a configurable large odd image and the masked sample. Save waits for download completion and the published save state; archive raster/mask hashes preserve persistence evidence. Export verifies decoded pixels. `PERF3_EDITING=1` additionally exercises three metadata edit/Undo pairs and repeated document navigation on the large case.
- `PERF3_MODE=small`, `png` or `sample` restricts IO investigation; `all` is the default. Do not use reduced workloads when comparing a full-action claim.

First action and warmed repetitions remain separate in the JSON. Normal recovery/autosave work is included. Long-task totals and **total blocking time** differ: TBT sums `max(0, duration - 50 ms)`. Sampled Chrome process-tree RSS is observational, not an exact allocation or GPU-memory peak. `%CPU` is the operating system process sample, not isolated per-action CPU time. Upload timings measure submission; visible canvas capture plus final GPU synchronization supplies completion evidence. Stage wrappers perturb timings, so uninstrumented kernel and complete-action receipts remain distinct.

## Edit round (open, adjust, Keep, Undo at photo size)

`editRound/run.mjs` times opening a real photo, a live exposure and curves adjustment, Keep of an
engine-style LayerProgram result through the production canvas host, and Undo/Redo of that Keep,
in headless Chromium at 1440×900. Each run is a fresh page (the cold sample); later cycles on the
same page are warm. Steps end with two animation frames and a one-pixel `readPixels`, so GPU work
is inside the time. It prints median, 90th percentile and peak browser RSS per operation, and a
refused Keep is listed under `refusals` instead of stopping the run.

```sh
EDR_PHOTOS=/abs/13mp.jpg,/abs/24mp.jpg,/abs/50mp.jpg EDR_RUNS=5 EDR_CYCLES=3 \
  node tests/performance/editRound/run.mjs
```

`EDR_PROFILE=<dir>` writes one CPU profile per operation; `EDR_MARKS=1` prints any temporary
`globalThis.__edrMark?.('name')` stage marks placed in source while investigating.
