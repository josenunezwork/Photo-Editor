# Adjustment drag measurements — 2026-11-15

## Verdict

Display-resolution previews remove the photograph-size cost during adjustment gestures. The requirement that every slider stays above 30 FPS is **not qualified** on this machine: 130 of 150 measured parameter paths at 48 MP average at most 33.33 ms; the other 20 exceed that. Shadows-Highlights is the slowest measured family. These are completed renderer-frame measurements, not an end-to-end input latency claim.

## Method

- Apple M5 Pro, 64 GB RAM; Chromium reports ANGLE / SwiftShader software rendering. Hardware GPU performance is unverified.
- A real 48.8 MP landscape photograph is decoded at approximately 12, 24 and 48 MP. Photos remain local; no provider or engine requests occur.
- The render surface is 1000 × 750 physical pixels at fit zoom. Each sample changes a parameter, renders, and reads one pixel to fence GPU completion. CPU submission alone substantially undercounts software-rendered work.
- The native/display comparison warms one frame and averages four subsequent changed frames. The registry sweep warms one frame and averages two. Cold allocation, source resampling and shader compilation are excluded from the warm average. The raw receipts retain first-frame timings.
- The sweep covers 150 numeric/Levels/Curves parameter paths in 56 registered operation types. Array parameters vary their first entry; Levels varies Gamma and Curves varies a middle point. Choice, checkbox and color fields, every array entry, parameter extremes, complex stacks and every zoom are not separately timed.

## Native versus display preview

Each cell is native ms → display-preview ms. The seven requested operation families supply this baseline; other operation types have only the display sweep below.

| Operation / parameter | 12 MP | 24 MP | 48 MP |
| --- | ---: | ---: | ---: |
| levels / levels | 369.55 → 25.50 | 1596.92 → 28.28 | 2163.08 → 25.70 |
| curves / curves | 483.95 → 31.65 | 1353.45 → 37.52 | 2101.20 → 21.60 |
| exposure / blackLevel | 721.15 → 35.25 | 1576.65 → 36.30 | 3154.47 → 41.23 |
| exposure / exposure | 642.08 → 30.85 | 1205.22 → 36.32 | 2536.67 → 46.78 |
| hue-saturation / hue | 483.00 → 24.12 | 715.42 → 25.97 | 2004.05 → 24.70 |
| hue-saturation / saturation | 452.95 → 28.93 | 814.67 → 29.55 | 2716.80 → 39.32 |
| hue-saturation / lightness | 500.02 → 37.10 | 1041.80 → 50.72 | 2985.88 → 41.30 |
| hue-saturation / overlap | 400.20 → 35.30 | 869.10 → 42.48 | 2791.35 → 52.73 |
| color-balance / cyanRed | 365.13 → 30.45 | 792.30 → 31.95 | 1885.70 → 29.75 |
| color-balance / magentaGreen | 463.40 → 26.28 | 802.40 → 81.70 | 2276.98 → 45.60 |
| color-balance / yellowBlue | 488.85 → 35.97 | 1043.72 → 46.92 | 2558.75 → 43.60 |
| gaussian-blur / stdDevX | 1093.42 → 62.05 | 1881.33 → 35.47 | 5698.22 → 30.58 |
| gaussian-blur / stdDevY | 1081.13 → 43.17 | 1519.47 → 39.92 | 4836.40 → 55.97 |
| sharpen / stdDev | 980.73 → 48.03 | 1523.58 → 29.75 | 4478.72 → 40.22 |
| sharpen / scale | 853.77 → 42.13 | 887.92 → 44.40 | 2732.67 → 44.33 |
| sharpen / threshold | 1148.72 → 45.13 | 830.85 → 50.05 | 2954.73 → 37.55 |

## Registry display sweep

| Source | Parameter paths | At most 33.33 ms | Slowest warm mean |
| --- | ---: | ---: | ---: |
| 12 MP | 150 | 124 | 344.00 ms |
| 24 MP | 150 | 94 | 563.75 ms |
| 48 MP | 150 | 130 | 350.75 ms |

The two-frame sweep is a broad regression screen, not a sustained frame-rate qualification. Background machine load varies across sizes; the non-monotonic counts do not imply larger photographs are faster.

## Browser and acceptance limits

- Real mouse and keyboard checks use a 48.8 MP photograph at 1440 × 900 and 1280 × 720. Exposure renders during the gesture with no History, settles to native rendering on release, resets by label, and shows both held comparison labels. Browser errors are absent.
- For the Exposure comparison, the photo crops differ by 0.011 / 0.012 mean absolute RGB levels out of 255 between drag and native settle. No visible photo jump is observed for that example. This does not qualify the release transition for every spatial filter.
- The Inspector recovery controls originally appeared above the parameter editor and moved its track during a drag. They now follow the controls. The browser regression pins the track position before and during the gesture.
- Focused unit coverage pins reset, coarse keyboard repeat, numeric and gradient-stop scrubbing, Levels numeric endpoints, curve-coordinate scrubbing, native gesture History, display routing and selected-effect bypass. The browser lifecycle spec pins actual capture, release, Undo and compare behavior.
- Gradient Map stop scrubbing exposed a source-binding defect: a LUT upload replaced texture unit zero after the photo was bound, so the frame showed the ramp itself. The regression fails against starting revision `6e4cf755c`; preparing the LUT before binding the source passes both cold and changed-ramp checks in native and display rendering. The final real-photo check retains photograph details after stop scrubs at both desktop sizes.
- The build passes. The bundle budget fails at the untouched starting revision and the changed revision. On Node 24.20.0 with zlib 1.3.2.1-motley-42c2f19, the final changed build is 376.27 kB versus baseline 376.30 kB in the on-demand Agent aggregate, both over 375 kB. No changed source module is emitted in the Agent chunks; bundle limits are unchanged. The default Node 26 checker also fails at 375.55 kB.

The remaining acceptance work is hardware-backed sustained dragging, the 30 FPS misses, every range entry and parameter extreme, and spatial-filter release-transition review. No full unit corpus, full browser suite or landing gate is claimed.
