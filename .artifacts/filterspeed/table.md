# Filter & Adjustment Speed Table (24 MP Real Photograph)

## Measurement Environment & Targets

- **Document**: real 24.34 MP photograph (`6048 × 4024 px`), Pro workspace (`Navigator`, `Scopes`, `Inspector`, `Layers` open)
- **Browser & GPU**: Chromium WebGL2 (`ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified Version)`) at `1440 × 900` (and dialog layout verified at `1280 × 720`)
- **Targets**:
  - **First preview**: `< 250 ms` from choosing the menu item / preset
  - **Drag updates**: `0` frames `> 33 ms` at draft resolution; post-release refine `< 500 ms`
  - **Commit**: `< 1,000 ms` for GPU ops; visible progress + Cancel for CPU whole-layer ops
  - **Responsiveness**: longest main-thread LongTask `<= 100 ms`
  - **History**: preview writes `0` History entries; Apply/Keep writes `1` History command with exact Undo
- **Runtime Verification**: All 61 GPU filter/adjustment GLSL shaders plus `rgba8MatchFragmentShader`, `matchReduceFragmentShader`, and `nativeBitExactMatchFragmentShader` exercised in real WebGL2 (`0` GLSL/WebGL errors); preview `undoCount` delta = `0` across all 114 items; Apply/Keep writes `1` History command with exact Undo; mid-flight CPU Cancel terminates the worker and leaves `undoCount` and layer pixels unchanged; `1440 × 900` and `1280 × 720` layouts verified.

> Note: In the `Before` baseline, dialog-backed CPU filters had no live preview (`—`), so `Commit` ran at default slider values. In `After`, each dialog slider is dragged across `20% → 85%` of its range during live preview and `Commit` applies that `85%` parameter value.

## 1. Before / After Table — Changed Paths

| Menu Path | First Preview (Before → After) | Drag >33 ms (Before → After) | Post-Release Refine (Before → After) | Commit (Before → After) | Progress + Cancel (Before → After) | Longest Task (Before → After) | Preview No History |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Image ▸ Tone ▸ Shadows-Highlights | 118.5 ms → **109.9 ms** | 0/49 (max 31.8 ms) → **0/54 (max 18.2 ms)** | 92.3 ms → **85.2 ms** | 92.3 ms → **85.2 ms** | — | 0.0 ms | Yes |
| Image ▸ Tone ▸ Clarity | 134.6 ms → **128.4 ms** | 0/50 (max 25.5 ms) → **0/57 (max 18.7 ms)** | 74.8 ms → **71.0 ms** | 74.8 ms → **71.0 ms** | — | 0.0 ms | Yes |
| Layer ▸ New Adjustment Layer ▸ New Levels Adjustment Layer | 138.0 ms → **148.4 ms** | 1/36 (max 34.9 ms) → **0/50 (max 17.6 ms)** | 9.2 ms → **66.2 ms** | 9.2 ms → **66.2 ms** | — | 0.0 ms | Yes |
| Filter ▸ Blur ▸ Tilt-Shift | 144.8 ms → **141.3 ms** | 0/47 (max 24.7 ms) → **0/54 (max 18.1 ms)** | 62.6 ms → **73.6 ms** | 62.6 ms → **73.6 ms** | — | 0.0 ms | Yes |
| Filter ▸ Sharpen ▸ Unsharp Mask | 132.4 ms → **129.2 ms** | 0/54 (max 18.2 ms) → **0/50 (max 24.6 ms)** | 87.5 ms → **68.8 ms** | 87.5 ms → **68.8 ms** | — | 0.0 ms | Yes |
| Filter ▸ Sharpen ▸ Sharpen | 125.8 ms → **122.2 ms** | 0/43 (max 25.9 ms) → **0/49 (max 24.7 ms)** | 62.9 ms → **74.7 ms** | 62.9 ms → **74.7 ms** | — | 0.0 ms | Yes |
| Filter ▸ Stylize ▸ Glow | 155.6 ms → **153.7 ms** | 0/43 (max 23.4 ms) → **0/50 (max 24.9 ms)** | 74.9 ms → **69.2 ms** | 74.9 ms → **69.2 ms** | — | 0.0 ms → **50.0 ms** | Yes |
| Image ▸ Repair & Detail ▸ Adaptive Equalize (CLAHE)… | — → **124.9 ms** | — → **0/13 (max 10.3 ms)** | — → **91.1 ms** | 1771.6 ms → **622.6 ms** | Yes | 749.0 ms → **93.0 ms** | Yes |
| Image ▸ Repair & Detail ▸ Dehaze… | — → **57.8 ms** | — → **0/12 (max 10.4 ms)** | — → **99.5 ms** | 4233.7 ms → **1704.0 ms** | Yes | 744.0 ms → **91.0 ms** | Yes |
| Image ▸ Repair & Detail ▸ Match Color to Layer Below | — | — | — | 4662.9 ms → **3081.9 ms** | No → **Yes** | 4550.0 ms → **88.0 ms** | Yes |
| Image ▸ Repair & Detail ▸ Surface Blur… | — → **58.7 ms** | — → **0/12 (max 9.8 ms)** | — → **91.9 ms** | 3021.3 ms → **1988.9 ms** | Yes | 737.0 ms → **88.0 ms** | Yes |
| Image ▸ Repair & Detail ▸ Denoise (Non-Local Means)… | — → **66.9 ms** | — → **0/12 (max 10.2 ms)** | — → **385.6 ms** | 3953.8 ms → **2623.4 ms** | Yes | 717.0 ms → **87.0 ms** | Yes |
| Image ▸ Repair & Detail ▸ Retinex (MSRCR)… | — → **74.5 ms** | — → **0/12 (max 8.9 ms)** | — → **156.6 ms** | 7985.3 ms → **4382.7 ms** | Yes | 912.0 ms → **90.0 ms** | Yes |
| Image ▸ Repair & Detail ▸ Edge-Preserving Smooth (Anisotropic)… | — → **56.3 ms** | — → **0/12 (max 10.1 ms)** | — → **107.7 ms** | 2914.9 ms → **2132.5 ms** | Yes | 712.0 ms → **88.0 ms** | Yes |
| Image ▸ Repair & Detail ▸ Total Variation Denoise… | — → **67.0 ms** | — → **0/12 (max 9.8 ms)** | — → **199.9 ms** | 2754.0 ms → **1673.5 ms** | Yes | 681.0 ms → **88.0 ms** | Yes |
| Image ▸ Repair & Detail ▸ Median Filter… | — → **57.4 ms** | — → **0/12 (max 10.0 ms)** | — → **64.9 ms** | 5582.8 ms → **2490.6 ms** | Yes | 719.0 ms → **90.0 ms** | Yes |
| Image ▸ Repair & Detail ▸ Equalize | — | — | — | 1612.6 ms → **485.0 ms** | Yes | 716.0 ms → **95.0 ms** | Yes |
| Image ▸ Artistic ▸ Pixel Sort… | — → **49.6 ms** | — → **0/12 (max 9.2 ms)** | — → **98.1 ms** | 2464.6 ms → **1366.5 ms** | Yes | 710.0 ms → **89.0 ms** | Yes |
| Image ▸ Artistic ▸ Quantize Colors… | — → **58.8 ms** | — → **0/12 (max 8.4 ms)** | — → **116.5 ms** | 1681.9 ms → **836.3 ms** | Yes | 566.0 ms → **85.0 ms** | Yes |
| Image ▸ Artistic ▸ Dither (Floyd–Steinberg)… | — → **66.2 ms** | — → **0/12 (max 10.4 ms)** | — → **158.1 ms** | 2607.1 ms → **4204.5 ms** | Yes | 565.0 ms → **89.0 ms** | Yes |
| Image ▸ Artistic ▸ Superpixel Mosaic… | — → **74.3 ms** | — → **0/12 (max 9.7 ms)** | — → **150.2 ms** | 3055.8 ms → **1854.0 ms** | Yes | 618.0 ms → **84.0 ms** | Yes |
| Image ▸ Artistic ▸ Low Poly… | — → **59.0 ms** | — → **0/12 (max 9.8 ms)** | — → **107.1 ms** | 9705.9 ms → **353.7 ms** | Yes | 600.0 ms → **81.0 ms** | Yes |
| Image ▸ Artistic ▸ Ink Sketch (XDoG)… | — → **63.9 ms** | — → **0/12 (max 10.2 ms)** | — → **101.8 ms** | 2622.8 ms → **4193.3 ms** | Yes | 572.0 ms → **87.0 ms** | Yes |
| Image ▸ Artistic ▸ Stipple (Weighted Voronoi)… | — → **107.6 ms** | — → **0/12 (max 9.6 ms)** | — → **183.2 ms** | 1004.7 ms → **352.8 ms** | Yes | 563.0 ms → **81.0 ms** | Yes |
| Image ▸ Artistic ▸ Painterly (Anisotropic Kuwahara)… | — → **74.0 ms** | — → **0/12 (max 10.4 ms)** | — → **191.2 ms** | 3098.4 ms → **2158.9 ms** | Yes | 711.0 ms → **84.0 ms** | Yes |
| Image ▸ Artistic ▸ CMYK Halftone… | — → **57.7 ms** | — → **0/12 (max 10.3 ms)** | — → **110.1 ms** | 2499.3 ms → **1002.4 ms** | Yes | 732.0 ms → **78.0 ms** | Yes |
| Image ▸ Artistic ▸ Crosshatch Sketch… | — → **56.2 ms** | — → **0/12 (max 9.2 ms)** | — → **91.5 ms** | 1470.4 ms → **479.4 ms** | Yes | 607.0 ms → **81.0 ms** | Yes |
| Image ▸ Artistic ▸ Pixel Art… | — → **57.7 ms** | — → **0/12 (max 10.1 ms)** | — → **99.7 ms** | 1073.2 ms → **337.1 ms** | Yes | 582.0 ms → **80.0 ms** | Yes |
| Image ▸ Canny Edges… | — → **57.5 ms** | — → **0/12 (max 9.9 ms)** | — → **109.2 ms** | 2536.4 ms → **2302.9 ms** | Yes | 582.0 ms → **82.0 ms** | Yes |
| Image ▸ Normal Map… | — → **49.4 ms** | — → **0/12 (max 10.1 ms)** | — → **94.0 ms** | 1733.5 ms → **533.0 ms** | Yes | 760.0 ms → **90.0 ms** | Yes |

## 2. Full Menu Table — GPU Adjustments, Auto Adjustments & Filters (67 items)

| Category | Menu Path | First Preview | Drag Frames >33 ms | Post-Release Refine | Commit | Longest Main-Thread Task | Preview Writes No History |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Auto Adjustment | Image ▸ Auto Levels | 244.4 ms | — | — | 200.3 ms | 63.0 ms | Yes |
| Auto Adjustment | Image ▸ Auto Color | 215.1 ms | — | — | 226.7 ms | 0.0 ms | Yes |
| Auto Adjustment | Image ▸ Auto Contrast | 223.7 ms | — | — | 225.8 ms | 0.0 ms | Yes |
| Auto Adjustment | Image ▸ Auto White Balance | 212.6 ms | — | — | 225.6 ms | 0.0 ms | Yes |
| Image ▸ Tone | Image ▸ Tone ▸ Brightness-Contrast | 128.2 ms | 0/54 (max 17.4 ms) | 68.3 ms | 68.3 ms | 0.0 ms | Yes |
| Image ▸ Tone | Image ▸ Tone ▸ Levels | 129.4 ms | 0/57 (max 25.1 ms) | 75.5 ms | 75.5 ms | 0.0 ms | Yes |
| Image ▸ Tone | Image ▸ Tone ▸ Curves | 145.8 ms | 0/55 (max 17.6 ms) | 78.6 ms | 78.6 ms | 0.0 ms | Yes |
| Image ▸ Tone | Image ▸ Tone ▸ Shadows-Highlights | 109.9 ms | 0/54 (max 18.2 ms) | 85.2 ms | 85.2 ms | 0.0 ms | Yes |
| Image ▸ Tone | Image ▸ Tone ▸ Exposure | 120.2 ms | 0/50 (max 17.3 ms) | 66.7 ms | 66.7 ms | 0.0 ms | Yes |
| Image ▸ Tone | Image ▸ Tone ▸ Threshold | 106.3 ms | 0/54 (max 18.3 ms) | 68.9 ms | 68.9 ms | 0.0 ms | Yes |
| Image ▸ Tone | Image ▸ Tone ▸ Invert | 109.1 ms | — | 108.9 ms | 109.1 ms | 0.0 ms | Yes |
| Image ▸ Tone | Image ▸ Tone ▸ Linear Invert | 110.1 ms | — | 106.4 ms | 110.1 ms | 0.0 ms | Yes |
| Image ▸ Tone | Image ▸ Tone ▸ Desaturate | 123.4 ms | — | 109.2 ms | 123.4 ms | 0.0 ms | Yes |
| Image ▸ Tone | Image ▸ Tone ▸ Posterize | 110.7 ms | 0/49 (max 16.9 ms) | 65.5 ms | 65.5 ms | 0.0 ms | Yes |
| Image ▸ Tone | Image ▸ Tone ▸ Solarize | 111.3 ms | 0/54 (max 18.3 ms) | 69.2 ms | 69.2 ms | 0.0 ms | Yes |
| Image ▸ Tone | Image ▸ Tone ▸ Clarity | 128.4 ms | 0/57 (max 18.7 ms) | 71.0 ms | 71.0 ms | 0.0 ms | Yes |
| Image ▸ Color | Image ▸ Color ▸ Hue-Saturation | 130.6 ms | 0/58 (max 18.5 ms) | 82.2 ms | 82.2 ms | 0.0 ms | Yes |
| Image ▸ Color | Image ▸ Color ▸ Color Balance | 130.5 ms | 0/57 (max 18.7 ms) | 64.7 ms | 64.7 ms | 0.0 ms | Yes |
| Image ▸ Color | Image ▸ Color ▸ Selective Color | 137.4 ms | 0/56 (max 18.3 ms) | 77.5 ms | 77.5 ms | 0.0 ms | Yes |
| Image ▸ Color | Image ▸ Color ▸ Vibrance | 125.9 ms | 0/54 (max 17.8 ms) | 72.7 ms | 72.7 ms | 0.0 ms | Yes |
| Image ▸ Color | Image ▸ Color ▸ Color Temperature | 112.9 ms | 0/54 (max 18.6 ms) | 67.3 ms | 67.3 ms | 0.0 ms | Yes |
| Image ▸ Color | Image ▸ Color ▸ Black & White | 130.9 ms | 0/55 (max 26.3 ms) | 74.8 ms | 74.8 ms | 0.0 ms | Yes |
| Image ▸ Color | Image ▸ Color ▸ Channel Mixer | 120.6 ms | 0/56 (max 33.0 ms) | 77.5 ms | 77.5 ms | 0.0 ms | Yes |
| Image ▸ Color | Image ▸ Color ▸ Gradient Map | 117.3 ms | — | — | 117.3 ms | 0.0 ms | Yes |
| Image ▸ Color | Image ▸ Color ▸ Tritone | 120.3 ms | 0/55 (max 18.1 ms) | 73.0 ms | 73.0 ms | 0.0 ms | Yes |
| Image ▸ Color | Image ▸ Color ▸ Sepia | 121.5 ms | 0/54 (max 17.8 ms) | 71.9 ms | 71.9 ms | 0.0 ms | Yes |
| Image ▸ Color | Image ▸ Color ▸ Photo Filter | 136.3 ms | 0/54 (max 17.6 ms) | 69.6 ms | 69.6 ms | 0.0 ms | Yes |
| Image ▸ Color | Image ▸ Color ▸ Color Fill | 113.8 ms | 0/54 (max 18.4 ms) | 70.2 ms | 70.2 ms | 0.0 ms | Yes |
| Image ▸ Color | Image ▸ Color ▸ Split Toning | 116.9 ms | 0/53 (max 18.7 ms) | 70.6 ms | 70.6 ms | 0.0 ms | Yes |
| Adjustment Layer | Layer ▸ New Adjustment Layer ▸ New Curves Adjustment Layer | 171.0 ms | 0/54 (max 18.2 ms) | 100.5 ms | 100.5 ms | 0.0 ms | Yes |
| Adjustment Layer | Layer ▸ New Adjustment Layer ▸ New Levels Adjustment Layer | 148.4 ms | 0/50 (max 17.6 ms) | 66.2 ms | 66.2 ms | 0.0 ms | Yes |
| Filter ▸ Blur | Filter ▸ Blur ▸ Gaussian Blur | 124.7 ms | 0/55 (max 17.9 ms) | 72.7 ms | 72.7 ms | 0.0 ms | Yes |
| Filter ▸ Blur | Filter ▸ Blur ▸ Box Blur | 121.6 ms | 0/50 (max 18.2 ms) | 69.5 ms | 69.5 ms | 0.0 ms | Yes |
| Filter ▸ Blur | Filter ▸ Blur ▸ Motion Blur | 122.1 ms | 0/50 (max 18.3 ms) | 68.7 ms | 68.7 ms | 0.0 ms | Yes |
| Filter ▸ Blur | Filter ▸ Blur ▸ Radial Blur | 128.3 ms | 0/50 (max 25.0 ms) | 68.3 ms | 68.3 ms | 0.0 ms | Yes |
| Filter ▸ Blur | Filter ▸ Blur ▸ Tilt-Shift | 141.3 ms | 0/54 (max 18.1 ms) | 73.6 ms | 73.6 ms | 0.0 ms | Yes |
| Filter ▸ Sharpen | Filter ▸ Sharpen ▸ Unsharp Mask | 129.2 ms | 0/50 (max 24.6 ms) | 68.8 ms | 68.8 ms | 0.0 ms | Yes |
| Filter ▸ Sharpen | Filter ▸ Sharpen ▸ Sharpen | 122.2 ms | 0/49 (max 24.7 ms) | 74.7 ms | 74.7 ms | 0.0 ms | Yes |
| Filter ▸ Sharpen | Filter ▸ Sharpen ▸ High Pass | 123.4 ms | 0/50 (max 17.3 ms) | 66.9 ms | 66.9 ms | 0.0 ms | Yes |
| Filter ▸ Noise | Filter ▸ Noise ▸ RGB Noise | 129.7 ms | 0/50 (max 18.2 ms) | 68.0 ms | 68.0 ms | 0.0 ms | Yes |
| Filter ▸ Noise | Filter ▸ Noise ▸ HSV Noise | 125.4 ms | 0/34 (max 17.6 ms) | 71.7 ms | 71.7 ms | 0.0 ms | Yes |
| Filter ▸ Noise | Filter ▸ Noise ▸ Spread | 125.3 ms | 0/50 (max 18.3 ms) | 64.8 ms | 64.8 ms | 0.0 ms | Yes |
| Filter ▸ Noise | Filter ▸ Noise ▸ Film Grain | 117.5 ms | 0/49 (max 18.6 ms) | 66.1 ms | 66.1 ms | 0.0 ms | Yes |
| Filter | Filter ▸ Pixelize | 123.9 ms | 0/53 (max 17.9 ms) | 71.6 ms | 71.6 ms | 0.0 ms | Yes |
| Filter ▸ Stylize | Filter ▸ Stylize ▸ Vignette | 121.2 ms | 0/27 (max 23.2 ms) | 13.0 ms | 13.0 ms | 0.0 ms | Yes |
| Filter ▸ Stylize | Filter ▸ Stylize ▸ Emboss | 119.7 ms | 0/54 (max 18.1 ms) | 68.3 ms | 68.3 ms | 0.0 ms | Yes |
| Filter ▸ Stylize | Filter ▸ Stylize ▸ Edge Detect | 121.0 ms | 0/50 (max 18.2 ms) | 62.9 ms | 62.9 ms | 0.0 ms | Yes |
| Filter ▸ Stylize | Filter ▸ Stylize ▸ Glow | 153.7 ms | 0/50 (max 24.9 ms) | 69.2 ms | 69.2 ms | 50.0 ms | Yes |
| Filter ▸ Stylize | Filter ▸ Stylize ▸ Halftone | 119.8 ms | 0/50 (max 18.3 ms) | 65.8 ms | 65.8 ms | 0.0 ms | Yes |
| Filter ▸ Stylize | Filter ▸ Stylize ▸ Oil Paint | 127.5 ms | 0/33 (max 17.6 ms) | 67.6 ms | 67.6 ms | 0.0 ms | Yes |
| Filter ▸ Stylize | Filter ▸ Stylize ▸ Scanlines (CRT) | 118.4 ms | 0/55 (max 17.5 ms) | 77.5 ms | 77.5 ms | 0.0 ms | Yes |
| Filter ▸ Stylize | Filter ▸ Stylize ▸ Comic | 128.1 ms | 0/36 (max 17.3 ms) | 68.8 ms | 68.8 ms | 0.0 ms | Yes |
| Filter ▸ Stylize | Filter ▸ Stylize ▸ Sketch | 114.1 ms | 0/54 (max 18.2 ms) | 64.5 ms | 64.5 ms | 0.0 ms | Yes |
| Filter ▸ Stylize | Filter ▸ Stylize ▸ Dither | 121.4 ms | 0/31 (max 16.8 ms) | 65.4 ms | 65.4 ms | 0.0 ms | Yes |
| Filter ▸ Stylize | Filter ▸ Stylize ▸ Lens Flare | 124.6 ms | 0/54 (max 18.2 ms) | 71.4 ms | 71.4 ms | 0.0 ms | Yes |
| Filter ▸ Stylize | Filter ▸ Stylize ▸ Light Leak | 120.4 ms | 0/51 (max 18.2 ms) | 69.0 ms | 69.0 ms | 0.0 ms | Yes |
| Filter ▸ Stylize | Filter ▸ Stylize ▸ Clouds | 125.1 ms | 0/50 (max 17.1 ms) | 69.6 ms | 69.6 ms | 0.0 ms | Yes |
| Filter ▸ Stylize | Filter ▸ Stylize ▸ Glitch | 123.1 ms | 0/55 (max 16.8 ms) | 67.8 ms | 67.8 ms | 0.0 ms | Yes |
| Filter ▸ Distort | Filter ▸ Distort ▸ Twirl | 123.2 ms | 0/54 (max 18.4 ms) | 68.6 ms | 68.6 ms | 0.0 ms | Yes |
| Filter ▸ Distort | Filter ▸ Distort ▸ Ripple | 125.3 ms | 0/52 (max 17.5 ms) | 73.7 ms | 73.7 ms | 0.0 ms | Yes |
| Filter ▸ Distort | Filter ▸ Distort ▸ Waves | 128.4 ms | 0/51 (max 18.4 ms) | 71.8 ms | 71.8 ms | 0.0 ms | Yes |
| Filter ▸ Distort | Filter ▸ Distort ▸ Pinch / Bulge | 120.7 ms | 0/55 (max 17.7 ms) | 69.0 ms | 69.0 ms | 0.0 ms | Yes |
| Filter ▸ Distort | Filter ▸ Distort ▸ Lens Distortion | 118.9 ms | 0/54 (max 18.5 ms) | 71.0 ms | 71.0 ms | 0.0 ms | Yes |
| Filter ▸ Distort | Filter ▸ Distort ▸ Lens Correction | 127.8 ms | 0/55 (max 18.6 ms) | 75.4 ms | 75.4 ms | 0.0 ms | Yes |
| Filter ▸ Distort | Filter ▸ Distort ▸ Polar Coordinates | 116.6 ms | — | 108.8 ms | 116.6 ms | 0.0 ms | Yes |
| Filter ▸ Distort | Filter ▸ Distort ▸ Chromatic Aberration | 122.1 ms | 0/54 (max 17.3 ms) | 67.5 ms | 67.5 ms | 0.0 ms | Yes |
| Filter ▸ Distort | Filter ▸ Distort ▸ Kaleidoscope | 118.5 ms | 0/49 (max 18.7 ms) | 64.4 ms | 64.4 ms | 0.0 ms | Yes |

## 3. Full Menu Table — Whole-Layer CPU Filters (23 items)

| Category | Menu Path | First Preview | Drag Frames >33 ms | Post-Release Refine | Commit | Progress + Cancel | Longest Main-Thread Task | Preview Writes No History |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPU Filter (Repair & Detail) | Image ▸ Repair & Detail ▸ Adaptive Equalize (CLAHE)… | 124.9 ms | 0/13 (max 10.3 ms) | 91.1 ms | 622.6 ms | Yes | 93.0 ms | Yes |
| CPU Filter (Repair & Detail) | Image ▸ Repair & Detail ▸ Dehaze… | 57.8 ms | 0/12 (max 10.4 ms) | 99.5 ms | 1704.0 ms | Yes | 91.0 ms | Yes |
| CPU One-Shot (Repair & Detail) | Image ▸ Repair & Detail ▸ Match Color to Layer Below | — | — | — | 3081.9 ms | Yes | 88.0 ms | Yes |
| CPU Filter (Repair & Detail) | Image ▸ Repair & Detail ▸ Surface Blur… | 58.7 ms | 0/12 (max 9.8 ms) | 91.9 ms | 1988.9 ms | Yes | 88.0 ms | Yes |
| CPU Filter (Repair & Detail) | Image ▸ Repair & Detail ▸ Denoise (Non-Local Means)… | 66.9 ms | 0/12 (max 10.2 ms) | 385.6 ms | 2623.4 ms | Yes | 87.0 ms | Yes |
| CPU Filter (Repair & Detail) | Image ▸ Repair & Detail ▸ Retinex (MSRCR)… | 74.5 ms | 0/12 (max 8.9 ms) | 156.6 ms | 4382.7 ms | Yes | 90.0 ms | Yes |
| CPU Filter (Repair & Detail) | Image ▸ Repair & Detail ▸ Edge-Preserving Smooth (Anisotropic)… | 56.3 ms | 0/12 (max 10.1 ms) | 107.7 ms | 2132.5 ms | Yes | 88.0 ms | Yes |
| CPU Filter (Repair & Detail) | Image ▸ Repair & Detail ▸ Total Variation Denoise… | 67.0 ms | 0/12 (max 9.8 ms) | 199.9 ms | 1673.5 ms | Yes | 88.0 ms | Yes |
| CPU Filter (Repair & Detail) | Image ▸ Repair & Detail ▸ Median Filter… | 57.4 ms | 0/12 (max 10.0 ms) | 64.9 ms | 2490.6 ms | Yes | 90.0 ms | Yes |
| CPU One-Shot (Repair & Detail) | Image ▸ Repair & Detail ▸ Equalize | — | — | — | 485.0 ms | Yes | 95.0 ms | Yes |
| CPU Filter (Artistic) | Image ▸ Artistic ▸ Pixel Sort… | 49.6 ms | 0/12 (max 9.2 ms) | 98.1 ms | 1366.5 ms | Yes | 89.0 ms | Yes |
| CPU Filter (Artistic) | Image ▸ Artistic ▸ Quantize Colors… | 58.8 ms | 0/12 (max 8.4 ms) | 116.5 ms | 836.3 ms | Yes | 85.0 ms | Yes |
| CPU Filter (Artistic) | Image ▸ Artistic ▸ Dither (Floyd–Steinberg)… | 66.2 ms | 0/12 (max 10.4 ms) | 158.1 ms | 4204.5 ms | Yes | 89.0 ms | Yes |
| CPU Filter (Artistic) | Image ▸ Artistic ▸ Superpixel Mosaic… | 74.3 ms | 0/12 (max 9.7 ms) | 150.2 ms | 1854.0 ms | Yes | 84.0 ms | Yes |
| CPU Filter (Artistic) | Image ▸ Artistic ▸ Low Poly… | 59.0 ms | 0/12 (max 9.8 ms) | 107.1 ms | 353.7 ms | Yes | 81.0 ms | Yes |
| CPU Filter (Artistic) | Image ▸ Artistic ▸ Ink Sketch (XDoG)… | 63.9 ms | 0/12 (max 10.2 ms) | 101.8 ms | 4193.3 ms | Yes | 87.0 ms | Yes |
| CPU Filter (Artistic) | Image ▸ Artistic ▸ Stipple (Weighted Voronoi)… | 107.6 ms | 0/12 (max 9.6 ms) | 183.2 ms | 352.8 ms | Yes | 81.0 ms | Yes |
| CPU Filter (Artistic) | Image ▸ Artistic ▸ Painterly (Anisotropic Kuwahara)… | 74.0 ms | 0/12 (max 10.4 ms) | 191.2 ms | 2158.9 ms | Yes | 84.0 ms | Yes |
| CPU Filter (Artistic) | Image ▸ Artistic ▸ CMYK Halftone… | 57.7 ms | 0/12 (max 10.3 ms) | 110.1 ms | 1002.4 ms | Yes | 78.0 ms | Yes |
| CPU Filter (Artistic) | Image ▸ Artistic ▸ Crosshatch Sketch… | 56.2 ms | 0/12 (max 9.2 ms) | 91.5 ms | 479.4 ms | Yes | 81.0 ms | Yes |
| CPU Filter (Artistic) | Image ▸ Artistic ▸ Pixel Art… | 57.7 ms | 0/12 (max 10.1 ms) | 99.7 ms | 337.1 ms | Yes | 80.0 ms | Yes |
| CPU Filter (Image) | Image ▸ Canny Edges… | 57.5 ms | 0/12 (max 9.9 ms) | 109.2 ms | 2302.9 ms | Yes | 82.0 ms | Yes |
| CPU Filter (Image) | Image ▸ Normal Map… | 49.4 ms | 0/12 (max 10.1 ms) | 94.0 ms | 533.0 ms | Yes | 90.0 ms | Yes |

## 4. Full Inspector Table — Looks Strip Presets (24 items)

| Category | Preset Path | First Preview | Commit | Longest Main-Thread Task | Preview Writes No History |
| --- | --- | --- | --- | --- | --- |
| Looks Strip | Inspector ▸ Looks ▸ Vivid | 27.6 ms | 111.1 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Dramatic | 20.8 ms | 121.7 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Warm Sunset | 19.1 ms | 97.2 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Cool Cinematic | 15.2 ms | 116.0 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Vintage | 23.7 ms | 123.6 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Matte Fade | 17.9 ms | 108.6 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Portra Soft | 20.3 ms | 132.0 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ B&W Film | 25.4 ms | 121.1 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Sepia | 19.3 ms | 107.1 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Dreamy Glow | 20.9 ms | 117.5 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Cross Process | 18.2 ms | 112.2 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Teal & Orange | 19.3 ms | 118.4 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Bleach Bypass | 20.0 ms | 116.6 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Clarity Pop | 20.7 ms | 115.4 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Pencil Sketch | 18.0 ms | 111.7 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Comic Book | 19.1 ms | 110.0 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Oil Painting | 19.8 ms | 119.4 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Lomo | 21.4 ms | 121.3 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Tilt-Shift Mini | 18.6 ms | 127.0 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Cinematic Flare | 19.4 ms | 116.7 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Retro Dither | 19.2 ms | 108.9 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Vintage Sepia | 18.0 ms | 113.9 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Cyanotype | 18.3 ms | 108.8 ms | 0.0 ms | Yes |
| Looks Strip | Inspector ▸ Looks ▸ Risograph | 18.4 ms | 112.6 ms | 0.0 ms | Yes |
