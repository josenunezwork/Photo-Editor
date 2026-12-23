# `scripts/bundleMeasure/` — reproducible bundle & latency measurements

On-demand measurement harnesses used to derive and re-calibrate the experience-tied
bundle guard numbers in [ADR 0162](../../docs/adr/0162-experience-tied-bundle-guards.md).
These scripts are **not** run in the landing gate or per-push CI.

## Scripts

- `analyze-bundle.mjs <distDir> [out.json]` — static inventory of entry, boot,
  install precache, first-use chunks, unprecached static-import closures, and
  base64-VLQ sourcemap gzip attribution.
- `diff-bundle-sources.mjs <analysisDir>` — computes top source-level growth
  contributors and builds baseline snapshots from two `analyze-bundle.mjs` JSON outputs.
- `measure-startup-and-offline.mjs <out.json>` — runs 7 cold + warm Service Worker
  loads and offline-ready Cache Storage probes across three throttling profiles
  (unthrottled, mid-range laptop 4x CPU / 20 Mbps / 40 ms RTT, slow 6x CPU / 5 Mbps / 100 ms RTT).
- `measure-first-use.mjs <out.json>` — runs 7 cold vs warm first-use click pauses
  across the six largest lazy surfaces (Ask, Photoshop PSD, Make These Consistent,
  Export for Web, Select Subject, Creative Studio).
- `importWeight.ts --build <main's build> [--mode agentic] [--base main]` — what this branch adds to each first use,
  from its imports and a stored build of main, in about 5 s without building. It prints `OK`, `WARN` or `SKIP` and
  always exits 0; `npx vite-node scripts/bundleMeasure/importWeight.ts --build <folder>`. It sees imports, moved pins
  and roughly how much a file grew, not what tree-shaking drops or the size of a dependency.

## Changing a hard ceiling in future

1. Build the standalone artifact with the canonical Node runtime (`npm run build`).
2. Re-run `measure-startup-and-offline.mjs` and `measure-first-use.mjs` against `dist/`
   (writing raw results to an output JSON file).
3. Record the fresh 7-run medians and updated perceptual arithmetic in a new ADR
   alongside the committed raw measurement results.
