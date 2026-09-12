# Brush path measurement and semantic qualification

This is an explicit native Chrome/CDP fixture outside the ordinary Vitest corpus. It runs the real
`useCanvasInteraction` pointer handlers, brush helpers, resource bridge, WebGL compositor, and
history without importing Playwright. Its small React host omits editor chrome and physical input
dispatch, so its timings describe the named paint path rather than complete application latency.

Run serially on quiet ground with Node 24 and an installed macOS Chrome. Keep the same baseline
reference, browser build, renderer, and case matrix for both comparison arms:

```sh
export BRUSH_PROFILE_OUTPUT=/private/tmp/gr3-brush-evidence
export BRUSH_BASELINE_REF=1b4a7c20

# Freeze only the two owned brush modules at the reference commit. Other
# dependencies, including the read-only compositor, come from this checkout.
node tests/performance/brushPath/run.mjs control-final
node tests/performance/brushPath/run.mjs optimized-final

# Pixel/undo guard, independently of timing. Every checkpoint must match.
PROFILE_MODE=semantics node tests/performance/brushPath/run.mjs control-proof
PROFILE_MODE=semantics BRUSH_COMPARE_TO="$BRUSH_PROFILE_OUTPUT/control-proof.json" \
  node tests/performance/brushPath/run.mjs final-proof
```

`BRUSH_CHROME` overrides the browser executable. The default is
`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`; launch flags
explicitly select headless Chromium's native ANGLE Metal renderer. Each run
owns its Chrome profile and Vite cache. No existing browser profile is used.
`PROFILE_CASES` can supply a JSON array of case descriptors in place of the
default matrix; do not change it between comparison arms.

The profile uses brush diameters 16, 128, and 512 document pixels, 60%-flow,
40%-opacity, 75%-hardness, 20%-spacing mouse strokes without smoothing or
symmetry. The four paths are a 600 px line on 1024², an 1800 px diagonal on
2048², a 3200 px diagonal on 4096×3072, and a three-leg 6400 px zigzag on
4096×3072. Each arm has a 30-event warmup followed by three 180-event trials
with one event per animation-frame callback. If processing misses a deadline,
the gesture takes longer; events are not silently discarded. Rendering uses
a 1024×768 DPR-1 viewport fitted to the document.

Both native speed and CDP 4× CPU throttling are recorded. The latter is a
stress condition on the same physical machine, **not a second device**. The
JSON environment records the observed renderer and texture format; the source
receipt records the two effective brush SHA-256 values, compositor SHA-256,
and fixture SHA-256. Record physical hardware separately: Chrome's user agent
does not reliably identify Apple Silicon.

Per-event rows distinguish:

- `eventMs`: synchronous pointer handler, including brush interpolation,
  accumulated coverage encoding, bridge, upload, and drawable compositing.
- `coverageToTextureBytesRegion`, `extendBrushStroke`, `applyMs`: nested CPU
  timings, not additive independent samples. Timer wrappers are identical in
  both comparison arms.
- `fboMs`: per-event summed time in create/delete/attach/status GL API calls. This does not
  separately measure the JavaScript wrapper object or isolate GPU execution.
- `renderMs` / `workMs`: compositor CPU submission / whole callback work.
- `frameMs`: successive rAF timestamps; `frameWallMs`: actual callback-delivery
  intervals. Neither is a physical display/presentation measurement.
- `slowFrames`: rAF intervals above 25 ms; `uploadBytes`: the actual rectangle's
  RGBA byte count, excluding spare scratch capacity.
- `finishMs`: pointer-up, tile-history capture, and `gl.finish()` together;
  this is deliberately outside continuing-event timings.

The semantic guard uses 14 scenarios: ordinary painting, erasing, masks,
dodge/burn, sponge, fractional selection with symmetry, and changes to opacity,
color, blend, channel target, active tool, and effect strength. Channel cases
also delay renderer target propagation until after an event, including a
change immediately before pointer-down. Each scenario checks the initial
state, initial dab, five continuing events, committed result, undo, and redo:
140 raw RGBA16F/mask checkpoints plus 140 16-bit rendered-composite checkpoints.
Every gesture must produce one history command; undo must restore the original
bytes and redo the committed bytes. Reference comparison also checks every
intermediate checkpoint, including constant-opacity overlap and the smoothing
tail. A narrowed history footprint must make this guard fail.

The root report and `.codex/gr1-grade-to-a.md` Lane H record measured results,
source-mutation failures, restoration hashes, and the scope decision. Raw
samples, command logs, and mutation receipts stay in `BRUSH_PROFILE_OUTPUT`.
Timing has no machine-dependent CI threshold. The semantic comparison is a
hard assertion and exits nonzero on a mismatch.

The [2026-09-10 receipt](./2026-09-10-receipt.json) retains the 48 trial summaries,
effective source hashes, all 17 deliberate mutation edits and observed failures,
byte-identical restoration hashes, and verification command exit codes. Native
mutation commands use `PROFILE_MODE=semantics`; the `omit-native-style-replay`
mutation also uses `BRUSH_COMPARE_TO` as above. Apply mutations one at a time,
save the exact original bytes, require the listed assertion to fail, and restore
those bytes before the next run. Never profile or run other checks during a
source mutation.

The lane's final non-browser checks were serial:

```sh
npm run typecheck
npm run lint
npx vitest run --no-file-parallelism \
  src/tools/paint/brush.test.ts \
  src/ui/canvas/hooks/useCanvasInteraction.brushFlush.test.tsx \
  src/ui/canvas/hooks/useCanvasInteraction.quickMaskSessions.test.tsx \
  src/ui/canvas/hooks/useCanvasInteraction.pressure.test.ts \
  src/ui/canvas/hooks/sessionMachineWiring.test.ts
```
