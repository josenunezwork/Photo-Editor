# Kept Ask look on other photos

The on-device flow is implemented and checked. The requested 24 × 12 MP capacity is **not qualified or implemented**:
the existing 1 GiB open-session residency guard cannot hold those sources. This change preserves that guard.
Lossless resource/document paging is still needed; sequential thumbnail rendering alone does not solve resident
source memory. No engine file, provider transport, protocol version, upload default, dependency or bundle budget changes.

## Behavior

After a successful whole-photo local Keep, Ask retains the graph's operations and the actual kept native node values.
The latter preserve original pixel units when a model-origin node has subsequently been steered locally. The action
beside Kept is tied to that exact kept document; More Options retains the last named local look across photo switches.
Regional masks and protections are not transferred. Photos with a selection or visible locked layers are skipped.

The sheet previews other open documents with bounded 256 px samplers from the starter renderer, disposing each sampler
in `finally`. Add Photos opens ordinary documents and respects their existing admission limits. Same Settings keeps
identical values. Match renders the creative effects first, then calculates residual exposure and white-balance
correction through the catalogue tone policy. It uses a quiet neutral top strip for background matching when both
photos have evidence, otherwise whole-photo statistics. Correction caps and highlight protection can limit matching.
This does not establish semantic background correspondence across mixed studio and lifestyle scenes.

Apply runs sequentially with visible progress and Stop. The exact document object reviewed in each thumbnail is checked
after the tab switch, immediately before one predecessor-fenced History command. Each document has independent exact
Undo. A stale preview, failed preview, cancellation, no-change result or rejected commit produces a plain skipped reason.
Mode changes preserve unchecked targets and hold Apply until the new previews are ready.

Save as Recipe uses checked existing local preset/recipe stores and the existing `apply-look-preset` step. The tested
CLI browser bridge calls `runRecipeById` on the same origin/device. The recipe retains saved settings, does not implement
Match mode, and uses the existing active-layer recipe scope. On a layered document that scope differs from the sheet's
global adjustment; the sheet states this. It is not an independent portable recipe/preset bundle.

## Evidence

All photographs and contact sheets remain in the ignored `out/` directory. No source photograph is committed.
The retained scratch Playwright script is `proof.mjs` under the scratchpad path supplied in the brief.

- Real set: four Tanner Goods `journeyman-with-money-clip-saddle-tan` photographs (2500 × 2500 for two, 1500 × 1500
  for two). Native Keep on the fourth, then Same Settings on the other three. `out/wallet-before-after.jpg` contains
  readback contact sheets before and after, and `wallet-sheet-1440.png` / `wallet-result-1440.png` show the UI.
  Visual inspection confirms the warm shift; the neutral studio backgrounds become yellow, as the chosen warm look
  implies. This is a settings-transfer proof, not proof of a neutral catalogue presentation.
- Measured final wallet run: 695 ms total Apply wall time for three targets, 232 ms/photo mean; opening and thumbnail
  preparation are excluded. Each target had one History command. Browser process peak sampled RSS at that stage:
  2,034,253,824 bytes. `out/wallet-metrics.json` retains opening times and samples.
- Large photo: `toys-in-austrian-grocery-store-03.jpg`, 4160 × 3120 encoded and EXIF-oriented to 3120 × 4160,
  12,979,200 pixels. Added through the sheet; first real mouse mode toggle and Match-mode Apply succeeded. Four targets
  (three wallets plus this photo) completed in 2,287 ms. Whole diagnostic-session peak sampled Chromium process RSS:
  2,711,044,096 bytes (about 2.52 GiB). `large-metrics.json` and `large-result-1280.png` retain the result.
- RSS is sampled every 250 ms across processes reported by this isolated Chromium instance, using `ps`. It includes
  browser/renderer/GPU-process and diagnostic readback overhead, does not isolate GPU allocations, and can miss short
  peaks. The machine has 64 GiB RAM. No 24-photo memory or throughput claim follows from these measurements.
- Both photographic runs reported zero browser page errors and zero external HTTP requests. No real or fake engine
  worker is involved because this path never submits an engine request. No paid request was made.

## Verification

- New focused units: 14 passing tests for mode values, background convergence, inherited pixel units, actual styling
  before residual correction, sampler disposal, sequential execution, recipe failure compensation, stale identity,
  Stop during a switch, one History entry and exact Undo.
- Deliberately removing the predecessor-identity guard caused the stale-preview test to fail. Restoring it passed.
  Log: `out/publication-guard-mutation.log`.
- `npm run verify:quick`: passed, 129 files / 1,683 changed-related tests, including existing Ask host and adapter tests.
- `npm run typecheck`, `npm run lint`, `npm run docs:check` and `npm run comments:check`: passed.
- Only new browser spec: `ask-set-apply.agent-run.browser.spec.ts`, Chromium Agent Run on `E2E_PORT_BASE=16200`, passed
  in 23.2 s. Covers real input at 1440 × 900 and 1280 × 720, Add Photos, first mode toggle after a document switch,
  selection retention, previews without publication, one command per target and exact Undo, More Options, recipe save
  and replay by the revealed recipe ID through `runRecipeById`, and no external HTTP requests.
- The real-photo check caught a first-click bug after Add Photos: the Ask host's click-capture update reset the controlled
  checkbox before React extracted its Change event. Sheet controls are excluded from that capture update; the browser
  spec pins the exact Add Photos → mode click path.

No full corpus, full browser suite, gate, census, release build or real-worker test was run. Mechanical pins are refreshed
as the last verification step. No push is authorized or performed. The final handoff records that pin commit separately.
