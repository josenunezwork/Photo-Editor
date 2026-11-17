# Non-Agent on-demand bundle trim

Implementation: a0912e222befc4aa978abb4874fc46ff0c74d8f9 on cx/odtrim. Baseline: 5932f58c5ce68114fef8baf559c101174f537400. Worktree: /Users/josenunez/.gimpshop-worktrees/cx-odtrim.

Both comparison builds use npm run build with Node v24.20.0; gzip measurements use that runtime's zlib 1.3.2.1-motley-42c2f19. Units are decimal kB (1000 bytes). The first exploratory build used Node 26; it was replaced by a complete Node 24 baseline before this comparison.

## Result and attribution

Non-Agent on-demand: **801.109 → 754.704 kB gzip**, a **46.405 kB** reduction. The unchanged limit is 805 kB; final headroom is **50.296 kB**.

Public LiteRT JavaScript bypasses Vite's normal source minification. Both vendored loaders contain generated commentary and formatting. The production-only writeBundle hook removes those bytes with Terser, with compression and identifier mangling disabled. The source files in public/ remain byte-identical to @litertjs/core@2.5.3; source hashes are checked before transformation and the checker separately pins compact output hashes. Both paired WASM files, filenames and routing stay unchanged. No budget changes and no new dependency.

| Loader | Before gzip kB | After gzip kB | Saving kB |
| --- | ---: | ---: | ---: |
| litert_wasm_compat_internal.js | 66.722 | 43.508 | 23.214 |
| litert_wasm_internal.js | 66.664 | 43.453 | 23.211 |
| **litert-wasm/ total** | **133.386** | **86.961** | **46.425** |

The standalone checker explicitly includes litert-wasm/ in its non-Agent on-demand aggregate even though the root is not named *-lazy/. The source-map audit found no large duplicated application module set across the non-Agent lazy groups; their major modules are reachable capabilities. The removable waste is in copied loader assets, which have no source maps. The emitted source-map inventory was used to attribute the other chunks and check residency. Mapped source membership by group is unchanged (0 differing groups). Other byte deltas are hash-string/compression variation after the build identity changed at the implementation commit; they are not additional claimed waste removal.

## Every emitted JavaScript chunk group

The assets/ row is install-precached JavaScript; the Agent family and every non-Agent output root are shown separately. Empty registered roots emit no JavaScript and are omitted.

| Chunk group | Before gzip kB | After gzip kB | Delta kB |
| --- | ---: | ---: | ---: |
| agent-brief-lazy/ | 2.205 | 2.200 | -0.005 |
| agent-lazy/ | 408.137 | 408.126 | -0.011 |
| agent-learn-lazy/ | 2.705 | 2.704 | -0.001 |
| agent-project-lazy/ | 30.122 | 30.119 | -0.003 |
| agent-provider-lazy/ | 11.489 | 11.490 | 0.001 |
| agent-review-lazy/ | 0.628 | 0.628 | 0.000 |
| assets/ | 1514.559 | 1514.540 | -0.019 |
| batch-export-review-lazy/ | 4.008 | 4.009 | 0.001 |
| blend-if-review-lazy/ | 4.221 | 4.220 | -0.001 |
| channel-mixer-review-lazy/ | 5.130 | 5.130 | 0.000 |
| color-comparison-lazy/ | 4.105 | 4.106 | 0.001 |
| content-aware-scale-lazy/ | 2.207 | 2.206 | -0.001 |
| creative-studio-lazy/ | 39.934 | 39.933 | -0.001 |
| cull-lazy/ | 8.873 | 8.875 | 0.002 |
| cull-preview-lazy/ | 1.395 | 1.395 | 0.000 |
| document-close-review-lazy/ | 10.908 | 10.912 | 0.004 |
| editor-coach-lazy/ | 8.084 | 8.083 | -0.001 |
| effect-color-review-lazy/ | 3.731 | 3.732 | 0.001 |
| effect-settings-reuse-lazy/ | 7.283 | 7.281 | -0.002 |
| export-comparison-lazy/ | 2.694 | 2.699 | 0.005 |
| export-delivery-review-lazy/ | 2.460 | 2.463 | 0.003 |
| export-dialog-lazy/ | 40.257 | 40.261 | 0.004 |
| export-size-set-lazy/ | 3.990 | 3.994 | 0.004 |
| gpu-paint-lazy/ | 6.372 | 6.372 | 0.000 |
| gradient-ramp-lazy/ | 3.960 | 3.959 | -0.001 |
| guide-workflow-lazy/ | 6.198 | 6.199 | 0.001 |
| history-recorder-lazy/ | 6.273 | 6.273 | 0.000 |
| history-return-lazy/ | 4.002 | 4.002 | 0.000 |
| image-codecs-lazy/ | 12.145 | 12.145 | 0.000 |
| image-size-pack-lazy/ | 8.642 | 8.642 | 0.000 |
| job-history-lazy/ | 6.913 | 6.913 | 0.000 |
| layer-alignment-lazy/ | 4.449 | 4.447 | -0.002 |
| layer-clipping-lazy/ | 4.572 | 4.570 | -0.002 |
| layer-grouping-lazy/ | 3.908 | 3.909 | 0.001 |
| layer-naming-lazy/ | 3.543 | 3.540 | -0.003 |
| layer-photographic-merge-lazy/ | 4.720 | 4.719 | -0.001 |
| layer-style-selection-lazy/ | 4.966 | 4.964 | -0.002 |
| library-organization-lazy/ | 5.376 | 5.377 | 0.001 |
| library-snapshot-open-lazy/ | 2.266 | 2.268 | 0.002 |
| library-version-review-lazy/ | 7.153 | 7.152 | -0.001 |
| litert-wasm/ | 133.386 | 86.961 | -46.425 |
| lut-lazy/ | 1.230 | 1.230 | 0.000 |
| marketplace-batch-lazy/ | 61.923 | 61.921 | -0.002 |
| mask-reuse-lazy/ | 4.879 | 4.882 | 0.003 |
| native-selection-lazy/ | 8.879 | 8.882 | 0.003 |
| palette-extraction-lazy/ | 2.116 | 2.118 | 0.002 |
| performance-lazy/ | 2.105 | 2.106 | 0.001 |
| photo-action-preview-lazy/ | 3.659 | 3.665 | 0.006 |
| photoshop-lazy/ | 21.285 | 21.286 | 0.001 |
| photoshop-vendor-lazy/ | 69.036 | 69.036 | 0.000 |
| project-automation-lazy/ | 99.102 | 99.099 | -0.003 |
| project-mission-lazy/ | 7.768 | 7.762 | -0.006 |
| provenance-lazy/ | 6.103 | 6.110 | 0.007 |
| saved-selection-management-lazy/ | 6.096 | 6.095 | -0.001 |
| saved-selection-reuse-lazy/ | 5.364 | 5.368 | 0.004 |
| segmentation-lazy/ | 47.404 | 47.395 | -0.009 |
| selection-refinement-lazy/ | 2.546 | 2.548 | 0.002 |
| shape-selection-lazy/ | 3.665 | 3.666 | 0.001 |
| target-review-lazy/ | 8.846 | 8.845 | -0.001 |
| text-format-lazy/ | 2.885 | 2.885 | 0.000 |
| vector-anchor-geometry-lazy/ | 3.803 | 3.801 | -0.002 |
| wand-select-host-lazy/ | 1.815 | 1.815 | 0.000 |
| worker-lazy/ | 40.987 | 40.988 | 0.001 |

## Full checker output before

```text
Bundle-size budget OK: entry index-CiTjaIn0.js 284.16 kB, boot 641.25 kB, install-precached 1514.56 kB, on-demand Agent Run 443.80 kB [agent-lazy 408.14 kB, agent-brief-lazy 2.21 kB, agent-review-lazy 0.63 kB, agent-project-lazy 30.12 kB, agent-learn-lazy 2.71 kB], non-Agent on-demand 801.11 kB gzip (budgets: entry <= 320.00 kB, boot <= 695.00 kB, install-precached <= 1515.00 kB, on-demand Agent Run <= 450.00 kB, non-Agent on-demand <= 805.00 kB gzip); shape guard clean.
  segmentation-lazy satellites (gzip, pro rata by sourcemap source): autopilot/regions/ 1.18 kB
  project-automation-lazy satellites (gzip, pro rata by sourcemap source): autopilot/regions/ 8.81 kB
Startup residency (inventory, not a fence): 1040.81 kB gzip across 28 chunks — boot 641.25 kB across 15, plus assets/AutomationRoot-* +145.52 kB/3, assets/EditorChrome-* +254.04 kB/10. Bounded by install-precache (every startup-resident chunk is under assets/); BOOT fences 641.25 kB of it.
WASM budget OK: 18702.12 kB raw / 5697.77 kB gzip across 2 files (budgets 19100.00 kB raw / 5850.00 kB gzip); approved path/hash allowlist clean; raw-wasm 0 files / 0.00 kB.
Install precache OK: 137 URLs, no raw-wasm/ / litert-wasm/ / agent-lazy/ / lut-lazy/ / provenance-lazy/ / performance-lazy/ / cull-lazy/ / history-recorder-lazy/ / creative-studio-lazy/ / segmentation-lazy/ / project-mission-lazy/ / design-grammar-lazy/ / design-council-lazy/ / design-evaluators-lazy/ / design-substrate-lazy/ / design-delivery-lazy/ / agent-brief-lazy/ / agent-review-lazy/ / agent-project-lazy/ / agent-learn-lazy/ / agent-look-lazy/ / editor-coach-lazy/ / content-aware-scale-lazy/ / native-selection-lazy/ / photo-action-preview-lazy/ / image-codecs-lazy/ / export-dialog-lazy/ / wand-select-host-lazy/ / photoshop-lazy/ / photoshop-vendor-lazy/ / gpu-paint-lazy/ / text-format-lazy/ / color-comparison-lazy/ / library-organization-lazy/ / selection-refinement-lazy/ / mask-reuse-lazy/ / gradient-ramp-lazy/ / library-source-recovery-lazy/ / export-comparison-lazy/ / target-review-lazy/ / guide-workflow-lazy/ / layer-clipping-lazy/ / blend-if-review-lazy/ / library-snapshot-open-lazy/ / export-size-set-lazy/ / job-history-lazy/ / saved-selection-reuse-lazy/ / layer-grouping-lazy/ / layer-naming-lazy/ / effect-color-review-lazy/ / vector-anchor-geometry-lazy/ / shape-selection-lazy/ / layer-style-selection-lazy/ / palette-extraction-lazy/ / cull-preview-lazy/ / image-size-pack-lazy/ / marketplace-batch-lazy/ / document-close-review-lazy/ / layer-photographic-merge-lazy/ / effect-settings-reuse-lazy/ / export-delivery-review-lazy/ / history-return-lazy/ / layer-alignment-lazy/ / channel-mixer-review-lazy/ / library-version-review-lazy/ / saved-selection-management-lazy/ / batch-export-review-lazy/ / whole-layer-filters-lazy/ / project-automation-lazy/ / agent-provider-lazy/ / worker-lazy/ / .tflite assets warmed at install, no precached chunk statically importing one.
```

## Full checker output after

```text
Bundle-size budget OK: entry index-BsK6w4rW.js 284.16 kB, boot 641.24 kB, install-precached 1514.54 kB, on-demand Agent Run 443.78 kB [agent-lazy 408.13 kB, agent-brief-lazy 2.20 kB, agent-review-lazy 0.63 kB, agent-project-lazy 30.12 kB, agent-learn-lazy 2.70 kB], non-Agent on-demand 754.70 kB gzip (budgets: entry <= 320.00 kB, boot <= 695.00 kB, install-precached <= 1515.00 kB, on-demand Agent Run <= 450.00 kB, non-Agent on-demand <= 805.00 kB gzip); shape guard clean.
  segmentation-lazy satellites (gzip, pro rata by sourcemap source): autopilot/regions/ 1.18 kB
  project-automation-lazy satellites (gzip, pro rata by sourcemap source): autopilot/regions/ 8.81 kB
Startup residency (inventory, not a fence): 1040.80 kB gzip across 28 chunks — boot 641.24 kB across 15, plus assets/AutomationRoot-* +145.51 kB/3, assets/EditorChrome-* +254.04 kB/10. Bounded by install-precache (every startup-resident chunk is under assets/); BOOT fences 641.24 kB of it.
WASM budget OK: 18702.12 kB raw / 5697.77 kB gzip across 2 files (budgets 19100.00 kB raw / 5850.00 kB gzip); approved path/hash allowlist clean; raw-wasm 0 files / 0.00 kB.
Install precache OK: 137 URLs, no raw-wasm/ / litert-wasm/ / agent-lazy/ / lut-lazy/ / provenance-lazy/ / performance-lazy/ / cull-lazy/ / history-recorder-lazy/ / creative-studio-lazy/ / segmentation-lazy/ / project-mission-lazy/ / design-grammar-lazy/ / design-council-lazy/ / design-evaluators-lazy/ / design-substrate-lazy/ / design-delivery-lazy/ / agent-brief-lazy/ / agent-review-lazy/ / agent-project-lazy/ / agent-learn-lazy/ / agent-look-lazy/ / editor-coach-lazy/ / content-aware-scale-lazy/ / native-selection-lazy/ / photo-action-preview-lazy/ / image-codecs-lazy/ / export-dialog-lazy/ / wand-select-host-lazy/ / photoshop-lazy/ / photoshop-vendor-lazy/ / gpu-paint-lazy/ / text-format-lazy/ / color-comparison-lazy/ / library-organization-lazy/ / selection-refinement-lazy/ / mask-reuse-lazy/ / gradient-ramp-lazy/ / library-source-recovery-lazy/ / export-comparison-lazy/ / target-review-lazy/ / guide-workflow-lazy/ / layer-clipping-lazy/ / blend-if-review-lazy/ / library-snapshot-open-lazy/ / export-size-set-lazy/ / job-history-lazy/ / saved-selection-reuse-lazy/ / layer-grouping-lazy/ / layer-naming-lazy/ / effect-color-review-lazy/ / vector-anchor-geometry-lazy/ / shape-selection-lazy/ / layer-style-selection-lazy/ / palette-extraction-lazy/ / cull-preview-lazy/ / image-size-pack-lazy/ / marketplace-batch-lazy/ / document-close-review-lazy/ / layer-photographic-merge-lazy/ / effect-settings-reuse-lazy/ / export-delivery-review-lazy/ / history-return-lazy/ / layer-alignment-lazy/ / channel-mixer-review-lazy/ / library-version-review-lazy/ / saved-selection-management-lazy/ / batch-export-review-lazy/ / whole-layer-filters-lazy/ / project-automation-lazy/ / agent-provider-lazy/ / worker-lazy/ / .tflite assets warmed at install, no precached chunk statically importing one.
```

## Verification

- Node 24.20.0 npm run typecheck: passed. A targeted strict TypeScript check for both changed test files also passed using an ephemeral config extending tsconfig.scripts.json.
- Node 24.20.0 npm run build: passed for baseline and implementation.
- npx vitest run scripts/minify-litert-runtime.test.ts scripts/chunk-policy.test.ts scripts/vite.config.chunk-policy.test.ts scripts/check-bundle-budget.test.ts: 241 tests passed across four files.
- A subsequent test-only type assertion fix was checked by rerunning the four minifier tests; all passed.
- The new tests check original package identity, both emitted digests, more than 15 kB savings per loader, initialization against each real WASM binary, matching exported API names, single-thread operation, and allocate/write/read/free behavior. They also check production-only registration, isolated output writes, unchanged source files, untouched neighboring assets and refusal of changed source bytes.
- npx vite-node scripts/check-bundle-budget.ts: passed; output above includes every JavaScript, WASM, shape, startup and precache line.
- npx vite-node scripts/check-chunk-evaluation.ts: passed, 425 fresh-page import orders in 46.22 seconds; its Chromium instance and temporary server closed normally.

The chunk-evaluation probe imports the manifest graph; copied LiteRT loader assets are instead exercised with their real WASM pairs in Node unit tests. Browser segmentation inference was not rerun.

No UI, photo math, model configuration, consent, History or publication code changed. No visual screenshots, real-photo edits, e2e specs, full suites, lint, pins, census or gates were run. No e2e spec changes are needed for this artifact-only change. Hosted and agentic artifacts were not separately rebuilt; the plugin is shared by all modes, and isolated output-directory behavior is covered by unit tests.

## Decisions for the integrator

Keep readable upstream loaders and minify only production copies; compression and identifier mangling remain disabled. Preserve a separate source allowlist and compact-output allowlist so either upstream drift or transform drift fails explicitly.
