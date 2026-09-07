# CP10 W0 measured stage report

Source: `3e291cfe`; no product edits. Four scenarios passed in 39.4 seconds. Root held other heavy work for this quiet slot. A pre-run process inventory found no other Vite/Playwright/Vitest/build process; OS thermal/power/background activity was not controlled.

## Actual timing

| Variant | First request, n=1 | Warm median, n=5 | All warm samples (ms) |
|---|---:|---:|---|
| plain-384x240-3e291cfe | 52.1 | 74.3 | 96.1, 74.3, 73.0, 70.6, 75.0 |
| plain-2000x1500-3e291cfe | 153.0 | 1482.1 | 1517.3, 1482.1, 1446.1, 3352.8, 1443.7 |
| instrumented-384x240-3e291cfe | 40.7 | 76.0 | 85.6, 76.0, 80.5, 71.4, 72.6 |
| instrumented-2000x1500-3e291cfe | 148.4 | 1496.4 | 1502.7, 1496.4, 1450.7, 3361.2, 1456.3 |

Every action reached the displayed/proven endpoint; all four contexts ended with zero undo commands and clean collected browser diagnostics. All five plain 3 MP warm samples missed one second. The fourth warm sample was about 3.35 seconds in both variants; it remains included, with no unproved attribution. n=5 is insufficient for a reliable population-tail estimate. No historical or current universal hardware guarantee is claimed.

Backend actually recorded:

```json
{
  "userAgent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/149.0.0.0 Safari/537.36",
  "hardwareConcurrency": 18,
  "renderer": "WebKit WebGL",
  "vendor": "WebKit",
  "version": "WebGL 2.0 (OpenGL ES 3.0 Chromium)",
  "unmaskedRenderer": "ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified Version)",
  "unmaskedVendor": "Google Inc. (Apple)",
  "floatRenderable": true
}
```

## Diagnostic 3 MP median spans

| Probe | Calls/action | Median sum/action (ms) | Produced carrier bytes/action |
|---|---:|---:|---:|
| Uint8.some | 6 | 4.1 | 0 |
| Float32.slice | 5 | 13.1 | 204,000,000 |
| readPixels | 4 | 159.7 | 0 |
| native-capture | 4 | 164.2 | 192,000,000 |
| Float32.every | 8 | 376.9 | 0 |
| Uint8.slice | 1 | 0.2 | 3,000,000 |
| Float32.some | 4 | 208.0 | 0 |

Each correction captured four 2000×1500 rgba16f-float32 carriers of 48,000,000 bytes each. The five Float32 copies produced 204,000,000 bytes: four full color carriers plus another 12,000,000-byte carrier. The Uint8 copy produced 3,000,000 bytes. This is observed byte traffic at instrumented calls, not measured simultaneous heap retention or process RSS.

A separately profiled sixth 3 MP correction attributed 575.101 ms sampled self time to `evidenceDigest`; the typed-call probe wrapper carried 527.311 ms sampled self time, which includes underlying built-in typed-array scans. readPixels had 168.607 ms sampled self time. The separate full profile lasted 1690.282 ms including work outside the trusted-action endpoint. Do not sum sampled and wall-clock probe numbers as independent costs.

Repeated finite/range scans plus the full-byte checksum are the principal observed CPU cost centers. This does not yet prove how much a replacement implementation will save. Pass-through probing raised the 3 MP cohort median from 1482.1 to 1496.4 ms in these two small ordered cohorts; this is not a calibrated overhead bound or randomized A/B.

Raw JSON, CPU profiles, host/process inventory, runner artifacts and complete log are under `/private/tmp/cp10-evidence/`. The harness source and configuration are committed with this report; output JSON is copied into the receipt subdirectory for durable review.
