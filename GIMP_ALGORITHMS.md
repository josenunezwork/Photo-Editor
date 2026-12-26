# GIMP / GEGL Algorithm Reference

Authoritative reference for reproducing GIMP 2.10 / 3.0 (GEGL/babl) image operations in a WebGL2/GLSL and
TypeScript photo editor. Sections identify their primary GIMP, GEGL, or babl sources. GIMP 3.0 retains the
2.10 GEGL math covered here; “legacy” identifies the pre-2.10 (2.8) integer path when it differs.

## Global conventions

These hold for the entire document unless a section explicitly says otherwise:

- **Color range.** All channels are floats in `0..1`.
- **Light domain.** Colors are **linear-light** float `0..1` *unless a section/op says perceptual / sRGB-encoded*.
  This distinction is the single biggest source of "looks subtly wrong everywhere" bugs — many GIMP tone/color
  tools deliberately run in **perceptual** (sRGB-gamma-encoded) space, and many spatial filters run in **linear**.
  Each op below is flagged with its working domain.
- **babl format notation (the apostrophe / tilde is load-bearing):**
  - `"RGBA float"` — **linear-light**, straight alpha.
  - `"R'G'B'A float"` — **perceptual**, encoded with the space's own TRC (for sRGB, the sRGB piecewise gamma below).
  - `"R~G~B~A float"` — babl's **"perceptual"** TRC = sRGB gamma applied *regardless of the working space's actual TRC*
    (for an sRGB image `'` and `~` coincide; for other spaces they differ).
  - `"RaGaBaA float"` — **premultiplied** (`Ra = R*A`), **linear-light**. GIMP's canonical *compositing* format.
  - `"Y float"` / `"Y' float"` — linear / perceptual luminance.
- **Alpha.** Straight (non-premultiplied) unless a section says premultiplied. Alpha is **never** gamma-encoded and
  (with the exception of erase/compositing ops) is passed through tone/color ops untouched.
- **Premultiplication.** GIMP composites in **premultiplied linear** (`RaGaBaA`). On the GPU, do `src-over` in
  premultiplied linear and convert to sRGB only at the very end (or let an sRGB framebuffer do the encode).
- **Naming.** For blend/composite math we use **base** (backdrop / lower pixel), **layer** (upper pixel),
  **result** (output); intermediate per-channel blend output is **comp**. Channel vectors are `vec3` (RGB) /
  `vec4` (RGBA). `c ∈ {0,1,2}` indexes color channels.
- **Epsilons / guards.** `EPSILON = 1e-6` (babl uses ~1e-7 in a few hexcone branches), `SAFE_DIV_MAX = 1e6`.

### Canonical sRGB ↔ linear helpers (defined ONCE — all sections refer to these)

babl's exact IEC 61966-2-1 implementation (`babl/base/util.h`). Note babl's misleadingly-named
`linear_to_gamma_2_2` is in fact this sRGB piecewise TRC, **not** a pure 2.2 power.

```glsl
// perceptual (sRGB-encoded) -> linear   [babl gamma_2_2_to_linear]
float srgb_to_linear(float c) {
    return (c > 0.04045) ? pow((c + 0.055) / 1.055, 2.4)
                         : c / 12.92;
}
// linear -> perceptual (sRGB-encoded)   [babl linear_to_gamma_2_2]
float linear_to_srgb(float c) {
    return (c > 0.003130804954) ? 1.055 * pow(c, 1.0/2.4) - 0.055
                                : 12.92 * c;
}
vec3 srgb_to_linear(vec3 c){ return vec3(srgb_to_linear(c.r), srgb_to_linear(c.g), srgb_to_linear(c.b)); }
vec3 linear_to_srgb(vec3 c){ return vec3(linear_to_srgb(c.r), linear_to_srgb(c.g), linear_to_srgb(c.b)); }
```

**Exact constants matter:** the linear→sRGB threshold is babl's `0.003130804954` (more precise than the textbook
`0.0031308`); the sRGB→linear threshold is exactly `0.04045`. Apply **per color channel, never to alpha**. Other
TRCs (`"2.2"`, `"1.8"`) are plain `pow(c, gamma)` / `pow(c, 1/gamma)` with no linear toe.

### Canonical safe division (used by Dodge/Burn/Divide/Vivid-light)

Match this exactly or edge/highlight/zero pixels will diverge from GIMP.

```glsl
float safe_div(float a, float b){
    if (abs(a) <= 1e-6) return 0.0;            // |num| <= EPSILON -> 0
    return clamp(a / b, -1e6, 1e6);            // clamp to +/- SAFE_DIV_MAX
}
```

### Relative luminance weights

GIMP does **not** hardcode weights — it calls `babl_space_get_rgb_luminance()`, the **Y row of the working
space's linear-RGB→CIE XYZ matrix** (from its primaries + white point). For the default sRGB / Rec.709 space:

```
Y = 0.2126*R + 0.7152*G + 0.0722*B     // Rec.709/sRGB, applied to the appropriate domain
```

- **Luminance** (desaturate / Luminance blend mode / luminance-weighted ops): weights on **linear** RGB.
- **Luma**: the *same weights* on **gamma-encoded** R'G'B'.
- Blend-mode component math (§Blend modes) sometimes cites the older sRGB-primaries weights
  `(0.2225, 0.7169, 0.0606)` that GIMP's layer-mode code uses for `lumY`; on a fixed-sRGB GPU pipeline either set
  is fine to hardcode, but a color-managed path must derive weights from the active profile.

---

# 1. Blend / Layer Modes

Canonical reference for reproducing GIMP/GEGL layer (blend) modes. Primary sources: GIMP
`app/operations/layer-modes/` — `gimpoperationlayermode-blend.c` (per-channel `f`),
`gimpoperationlayermode-composite.c` (compositing), `gimp-layer-modes.c` (per-mode space/composite metadata) —
the GIMP developer "Compositing and layer modes" page, and the GIMP 2.10 legacy layer-modes docs.

## 1.0 Mental model: blend `f` is NOT the whole story

A GIMP layer mode is **three** decoupled pieces:

1. **Blend function** `f(base, layer)` — per-channel (or whole-pixel, for HSV/LCh) color math. This is what people
   mean by "Multiply", "Screen", etc.
2. **Blend space** — the space `f` runs in: `RGB linear`, `RGB perceptual` (sRGB-gamma), or `CIE Lab/LCh`. **This is
   the single biggest Default-vs-Legacy difference.**
3. **Composite mode + composite space** — how the blended color is mixed back into the backdrop using alpha &
   opacity (Porter-Duff-like: `UNION`/`SRC_OVER`, `CLIP_TO_BACKDROP`/`SRC_ATOP`, …), and the space that mix runs in.

Legacy modes ≈ "the same `f`, forced into `RGB perceptual` blend+composite space, with old clamping and the
historic Overlay==Soft-light bug." Default (2.10/3.0) modes run `f` in the space GIMP deems correct (linear for
light-like math, perceptual for contrast-like math, Lab for LCh) and composite in **linear light**.

> **Range/convention:** all channels `0..1`, straight alpha, RGBA `[R,G,B,A]`. `base` = backdrop, `layer` = upper
> layer, `comp` = blend output. `EPSILON = 1e-6`. `safe_div` as defined in the global helpers.

## 1.1 Per-channel blend functions `f(base, layer)` (`gimpoperationlayermode-blend.c`)

These run in **linear** or **perceptual** per §1.4. The math is identical between Default and Legacy — *only the
space the inputs are in differs* (plus legacy 8-bit clamping). Verbatim from source:

```glsl
// --- arithmetic / light group ---
addition    : comp = base + layer;                       // NOT clamped here; clamp at composite/storage
subtract    : comp = base - layer;
multiply    : comp = base * layer;
screen      : comp = 1.0 - (1.0 - base) * (1.0 - layer);
divide      : comp = safe_div(base, layer);
linear_burn : comp = base + layer - 1.0;

// --- darken / lighten ---
darken_only : comp = min(base, layer);
lighten_only: comp = max(base, layer);

// --- contrast group ---
overlay     : comp = (base < 0.5) ? 2.0*base*layer
                                  : 1.0 - 2.0*(1.0-layer)*(1.0-base);
hardlight   : comp = (layer > 0.5)
                ? min(1.0 - (1.0-base)*(1.0-(layer-0.5)*2.0), 1.0)
                : min(base*(layer*2.0), 1.0);
softlight   : { float mult = base*layer;
                float scr  = 1.0 - (1.0-base)*(1.0-layer);
                comp = (1.0-base)*mult + base*scr; }       // == base*scr + (1-base)*mult  (Pegtop/W3C)
dodge       : comp = safe_div(base, 1.0 - layer);
burn        : comp = 1.0 - safe_div(1.0 - base, layer);
vivid_light : comp = (layer <= 0.5)
                ? max(1.0 - safe_div(1.0-base, 2.0*layer), 0.0)
                : min(safe_div(base, 2.0*(1.0-layer)), 1.0);
linear_light: comp = (layer <= 0.5) ? base + 2.0*layer - 1.0
                                    : base + 2.0*(layer-0.5);
pin_light   : comp = (layer > 0.5) ? max(base, 2.0*(layer-0.5))
                                   : min(base, 2.0*layer);
hard_mix    : comp = (base + layer < 1.0) ? 0.0 : 1.0;

// --- inversion group ---
difference   : comp = abs(base - layer);
exclusion    : comp = 0.5 - 2.0*(base-0.5)*(layer-0.5);
grain_extract: comp = base - layer + 0.5;
grain_merge  : comp = base + layer - 0.5;
```

Notes:
- **Overlay vs Hard light:** modern Overlay branches on the *backdrop* (`base`); Hard light branches on the
  *layer*. They are operand-swapped (`Overlay(base,layer) ≈ HardLight(layer,base)`) but **not** equal.
- **Overlay vs Soft light (Legacy bug):** in *legacy* GIMP (≤2.8 / `*_LEGACY`) Overlay is **buggy and produces
  exactly Soft light's result** — preserved on purpose. In *Default* mode Overlay is the real overlay above.
  Reproduce both per family.
- `dodge`, `burn`, `divide`, `vivid_light` rely on `safe_div` (global helper). Emulate the `±1e6` clamp and the
  `|num|<=EPSILON → 0` rule exactly or edge pixels diverge.
- `addition`/`subtract`/`grain_*`/`linear_burn` are **not** clamped inside `f`; clamping to `0..1` happens at the
  composite/output stage (unconditionally on 8-bit legacy). On a float GPU pipeline, clamp at the end of `blend()`.

## 1.2 HSV / HSL / LCh / Luminance "component" modes (whole-pixel)

These need all 3 channels. They run in the blend space from §1.4 (HSV/HSL in **perceptual** RGB, LCh in **CIE
Lab**, Luminance in **linear**). Verbatim from source:

**HSV Hue** — hue from layer, keep backdrop's saturation magnitude & value:
```text
src_delta = max(layer.rgb) - min(layer.rgb)
if src_delta <= EPSILON: comp.rgb = base.rgb               // layer gray -> no hue to impose
else:
  dest_max = max(base.rgb); dest_min = min(base.rgb)
  dest_s   = dest_max>0 ? (dest_max-dest_min)/dest_max : 0
  ratio    = dest_s * dest_max / src_delta
  offset   = dest_max - max(layer.rgb)*ratio
  comp.rgb = layer.rgb * ratio + offset
```

**HSV Saturation** — saturation from layer, keep backdrop hue & value:
```text
dest_max=max(base.rgb); dest_min=min(base.rgb); dest_delta=dest_max-dest_min
if dest_delta <= EPSILON: comp.rgb = vec3(dest_max)        // backdrop gray -> stays gray
else:
  src_max=max(layer.rgb); src_min=min(layer.rgb)
  src_s  = src_max>0 ? (src_max-src_min)/src_max : 0
  ratio  = src_s * dest_max / dest_delta
  offset = (1.0 - ratio) * dest_max
  comp.rgb = base.rgb * ratio + offset
```

**HSV Value** — scale backdrop so its max (value) matches the layer's:
```text
dest_v=max(base.rgb); src_v=max(layer.rgb)
comp.rgb = (|dest_v|>EPSILON) ? base.rgb * (src_v/dest_v) : vec3(src_v)
```

**HSL Color** ("Color" mode) — hue+saturation from layer, lightness from backdrop, via HSL lightness algebra:
```text
dest_l = (min(base.rgb)+max(base.rgb))/2
src_l  = (min(layer.rgb)+max(layer.rgb))/2
if |src_l|<=EPSILON or |1-src_l|<=EPSILON: comp.rgb = vec3(dest_l)
else:
  dest_high = dest_l > 0.5;  src_high = src_l > 0.5
  dest_l = min(dest_l, 1-dest_l);  src_l = min(src_l, 1-src_l)
  ratio  = dest_l / src_l
  offset = 0
  if dest_high: offset += 1 - 2*dest_l
  if src_high : offset += 2*dest_l - ratio
  comp.rgb = layer.rgb * ratio + offset
```

**LCh modes** operate on **CIE Lab** `[L, a, b]` (chroma `C = hypot(a,b)`). Convert RGB(linear)→Lab, apply, back:
```text
lch_color    : comp = [ base.L ,  layer.a ,  layer.b ]     // backdrop lightness, layer color
lch_lightness: comp = [ layer.L , base.a , base.b ]        // layer lightness, backdrop color
lch_hue:   c2=hypot(layer.a,layer.b)
           if c2>EPSILON: c1=hypot(base.a,base.b); comp=[base.L, c1*layer.a/c2, c1*layer.b/c2]
           else: comp = base.Lab
lch_chroma: c1=hypot(base.a,base.b)
           if c1>EPSILON: c2=hypot(layer.a,layer.b); comp=[base.L, c2*base.a/c1, c2*base.b/c1]
           else: comp = base.Lab
```

**Luminance** — scale backdrop RGB so its CIE Y matches the layer's Y (linear-light Y via the working space's
RGB→Y weights; sRGB primaries ≈ `0.2225, 0.7169, 0.0606`):
```text
ratio = safe_div(layer_Y, base_Y);  comp.rgb = base.rgb * ratio
```

> **Fidelity caveats (component modes):**
> - GIMP exposes BOTH an HSL-based **Color** (`HSL_COLOR`) and a perceptual **LCh Color** (`LCH_COLOR`) — different
>   ops in different spaces; do not conflate. Likewise HSV "Value" vs new "Luminance" vs "LCh Lightness" are three
>   distinct things.
> - The legacy set has only the HSV/HSL four (Hue, Saturation, Color, Value); LCh and Luminance are Default-only (2.10+).
> - Lab↔RGB and CIE-Y conversions are profile-dependent and branchy; on a fixed-sRGB GPU pipeline hardcode is fine,
>   but in a color-managed TS path derive weights from the active profile. Consider doing component-mode pixels on
>   the CPU or in a dedicated pass.

## 1.3 The compositing equation (CRUCIAL)

After `f` produces `comp.rgb`, GIMP combines with the backdrop using **opacity**, **layer alpha**, and **base
alpha** (`gimpoperationlayermode-composite.c`). Let `opacity ∈ 0..1` (layer opacity × optional mask),
`base_a = base.a`, `layer_a = layer.a`.

**`UNION` (== SRC_OVER; used by Normal, Dissolve, Behind, Merge, Replace):**
```text
comp_a = layer_a * opacity
new_a  = comp_a + (1 - comp_a) * base_a
if comp_a == 0 or new_a == 0:  result.rgb = base.rgb
elif base_a == 0:              result.rgb = layer.rgb          // layer over nothing -> raw layer
else:
  ratio       = comp_a / new_a
  result.rgb  = ratio * ( base_a*(comp.rgb - layer.rgb) + layer.rgb - base.rgb ) + base.rgb
result.a = new_a
```
Key subtlety: where the backdrop is **fully opaque** (`base_a=1`) the blend `comp` shows at strength `ratio`; where
the backdrop is **transparent** (`base_a=0`) the layer's *own* color shows (the blend function is meaningless over
nothing); intermediate `base_a` interpolates. That is why a Multiply layer over transparent regions reveals the raw
layer, not black. The `base_a*(comp - layer.rgb)` term is exactly the straight-alpha correction.

**`CLIP_TO_BACKDROP` (== SRC_ATOP; the default for nearly all blend modes — Multiply, Screen, Overlay, Dodge,
Burn, Difference, all HSV/LCh, etc.):**
```text
comp_a     = layer_a * opacity
result.rgb = comp.rgb * comp_a + base.rgb * (1 - comp_a)
result.a   = base.a                  // backdrop alpha preserved -- layer never adds coverage
```
So a Multiply layer can darken but never extends the image beyond the backdrop's silhouette. GIMP also exposes
user-selectable composite modes in the layer dialog — "Union", "Clip to backdrop", "Clip to layer",
"Intersection" — the above two are the defaults.

**Stack clipping is a separate operation.** The editor's Photoshop-style `clipToBelow` relationship must not be
implemented by merely selecting GEGL `CLIP_TO_BACKDROP` above: that mode sees the entire accumulated backdrop alpha,
not the alpha of one structural base layer. A contiguous clipping run is isolated, its base source/mask/effects
establish a retained alpha `clip_a`, and every clipped member uses `effective_opacity *= clip_a`. The completed run
then meets the real backdrop once through the base layer's ordinary blend/composite metadata. This keeps the blend
equations above unchanged and prevents a clipped member from leaking into unrelated opaque layers farther below.

**Premultiplied alpha:** GEGL works premultiplied internally, but the formulas above are written in **straight**
terms with explicit `base_a`/`comp_a` weighting. If your pipeline stores premultiplied, unpremultiply before `f`
(blend functions assume straight color) and re-premultiply after compositing.

**Blend space vs composite space:**
- **Blend space:** convert both `base` and `layer` into it, run `f`/component-op → `comp` (per §1.4).
- **Composite space:** convert `base`, `layer`, `comp` into it, run the UNION/CLIP equation → `result`. Default
  composite space is **RGB linear** for essentially all Default modes; legacy modes composite in **RGB perceptual**.
  Then convert `result` back to storage space.
- GIMP precaches the conversions ("fishes") and only converts `composite→blend` when the spaces differ, skipping
  fully-transparent runs via `GIMP_COMPOSITE_BLEND_SPLIT_THRESHOLD = 32`.

## 1.4 Per-mode space & composite metadata (`gimp-layer-modes.c`)

Default (2.10/3.0) modes. **Blend space** = where `f` runs; **composite space** = where the alpha mix runs.

| Mode | Blend space | Composite space | Composite mode |
|---|---|---|---|
| Normal | RGB linear | RGB linear | UNION (src-over) |
| Dissolve | — (random) | — | UNION |
| Behind | RGB linear | RGB linear | UNION |
| Multiply | RGB **linear** | RGB linear | CLIP_TO_BACKDROP |
| Screen | RGB **perceptual** | RGB linear | CLIP_TO_BACKDROP |
| Overlay | RGB **perceptual** | RGB linear | CLIP_TO_BACKDROP |
| Difference | RGB **perceptual** | RGB linear | CLIP_TO_BACKDROP |
| Exclusion | RGB perceptual | RGB linear | CLIP_TO_BACKDROP |
| Addition | RGB linear | RGB linear | CLIP_TO_BACKDROP |
| Subtract | RGB linear | RGB linear | CLIP_TO_BACKDROP |
| Darken only | RGB linear | RGB linear | CLIP_TO_BACKDROP |
| Lighten only | RGB linear | RGB linear | CLIP_TO_BACKDROP |
| Luma darken / Luma lighten | RGB linear | RGB linear | CLIP_TO_BACKDROP |
| Divide | RGB linear | RGB linear | CLIP_TO_BACKDROP |
| Dodge | RGB perceptual | RGB linear | CLIP_TO_BACKDROP |
| Burn | RGB perceptual | RGB linear | CLIP_TO_BACKDROP |
| Hard light | RGB perceptual | RGB linear | CLIP_TO_BACKDROP |
| Soft light | RGB perceptual | RGB linear | CLIP_TO_BACKDROP |
| Grain extract / Grain merge | RGB perceptual | RGB linear | CLIP_TO_BACKDROP |
| Linear burn | RGB perceptual | RGB linear | CLIP_TO_BACKDROP |
| Vivid light / Linear light / Pin light / Hard mix | RGB perceptual | RGB linear | CLIP_TO_BACKDROP |
| HSV Hue / HSV Saturation / HSL Color / HSV Value | RGB **perceptual** | RGB linear | CLIP_TO_BACKDROP |
| LCh Hue / LCh Chroma / LCh Color / LCh Lightness | **CIE Lab** | RGB linear | CLIP_TO_BACKDROP |
| Luminance | RGB linear | RGB linear | CLIP_TO_BACKDROP |
| Color erase | RGB linear | RGB linear | CLIP_TO_BACKDROP |
| Erase | — | RGB linear | CLIP_TO_BACKDROP |
| Merge / Split | — | RGB linear / — | UNION / CLIP_TO_BACKDROP |
| Replace / Overwrite | — | RGB linear | UNION |
| Anti-erase | — | — | UNION |
| Pass-through (group layers) | — | RGB linear | UNION |

**Legacy (`*_LEGACY`) modes:** blend space **and** composite space are both **RGB perceptual (gamma)**; composite
mode unchanged (Normal/Behind → UNION; rest → CLIP_TO_BACKDROP). Legacy set: Normal, Dissolve, Behind, Multiply,
Divide, Screen, Overlay(=Soft-light bug), Dodge, Burn, Hard light, Soft light, Grain extract, Grain merge,
Difference, Addition, Subtract, Darken only, Lighten only, HSV Hue, HSV Saturation, HSL Color, HSV Value, Color
erase, Erase, Replace, Anti-erase. There are **no** legacy LCh, Luminance, Linear burn, Vivid/Linear/Pin light,
Hard mix, Exclusion, or Luma darken/lighten.

> **Why the split matters:** Multiply/Addition/Subtract/Darken/Lighten/Divide blend in **linear** (physically
> correct light); Screen/Overlay/Dodge/Burn/contrast/grain blend in **perceptual** (matches artist expectation /
> Photoshop look). Get this table right or it "looks subtly wrong everywhere." Implement both spaces.

## 1.5 Special "structural" modes

- **Normal:** `f` is identity (`comp = layer`); all behavior is in UNION compositing — your src-over baseline.
- **Dissolve:** no color `f`. Per pixel, threshold a (dithered/random) value against `layer_a * opacity`: with
  probability = effective alpha, output the layer pixel at `a=1`, else keep backdrop. Hard noisy edge. Use a
  **deterministic hash of `(x,y)`** (ideally matching GIMP's RNG) for stable renders — not `fract(sin…)`.
- **Behind:** paint only where backdrop is transparent (layer goes *under*).
- **Erase:** `result.a = base_a * (1 - layer_a*opacity)`, color = backdrop. **Anti-erase:** inverse (add alpha back
  only where backdrop had coverage). **Replace:** overwrite color+alpha straight (UNION, no blending). **Color
  erase:** erase by color similarity (turns matching backdrop pixels transparent — "Color to Alpha"). **Merge/Split:**
  internal flatten/mask ops; Merge = src-over union, Split = alpha-difference. Mostly layer-stack semantics, not `f`.

### 1.5.1 Color erase (`gimp_operation_layer_mode_blend_color_erase`)

Color erase is GIMP's **subtractive** blend followed by subtractive `CLIP_TO_BACKDROP` compositing. The two stages
are fused below because this project's committed Default-only mode is intercepted with the structural modes before
ordinary blend-space and composite-space mixing. GIMP's source names the accumulated image `in` and the color-erasing
layer `layer`; here:

- `B`, `A_b` = base RGB and alpha;
- `E`, `A_e` = erasing-layer RGB and alpha;
- `p` = the shared opacity factor (layer opacity × layer mask × clipping-base coverage);
- `w = clamp(A_e * p, 0, 1)` = effective erasing coverage.

Inputs and output are **non-premultiplied (straight-alpha), linear RGB**. For each channel, first clamp only for the
retained-alpha calculation:

```text
b_c = clamp(B_c, 0, 1)
e_c = clamp(E_c, 0, 1)
d_c = b_c - e_c

q_c = 0                                      when abs(d_c) <= epsilon
      d_c / (1 - e_c)                        when d_c > epsilon
      (-d_c) / e_c                           when d_c < -epsilon

q = max(q_r, q_g, q_b)                       // retained fraction, 0..1
U = (B - E) / q + E                          when q > epsilon
    (0, 0, 0)                                otherwise
```

`epsilon = 1e-6`, matching GIMP. `q` is the smallest retained alpha that keeps every reconstructed channel in gamut:
`B = q*U + (1-q)*E`. A matching erase color therefore gives `q=0` (remove all covered base alpha), while a color that
cannot be removed without leaving the RGB gamut drives `q` toward `1` (retain the base). Like GIMP, the calculation
uses the clamped `b_c`/`e_c` only to derive `q`; `U` is reconstructed from the original linear `B` and `E` values,
and neither `U` nor the final straight RGB is clamped. GIMP skips the `q`/`U` work when either input alpha is zero;
the fused branch returns early in the equivalent output cases.

The subtractive `CLIP_TO_BACKDROP` stage is:

```text
r       = q * w
s       = 1 - w + r                           // == 1 - w*(1-q)
result.a = A_b * s

if A_b == 0 or r == 0:
  result.rgb = B
else:
  t = r / s
  result.rgb = mix(B, U, t)
```

Degenerate cases are deliberate and fail finite:

- `A_e == 0`, `p == 0`, or mask/clipping coverage `== 0` makes `w=0`, so the base is unchanged.
- `B == E` exactly (or within `epsilon` in every clamped channel) makes `q=0`; at full erasing coverage the matching
  base becomes fully transparent, and at partial coverage its alpha is scaled by `1-w`.
- Per-channel division cannot approach zero after the clamps and epsilon branch: for `d_c > epsilon`,
  `1-e_c >= d_c > epsilon`; for `d_c < -epsilon`, `e_c >= -d_c > epsilon`. Thus the implemented clamp is GIMP's
  `[0,1]` channel clamp plus the `abs(d_c) <= 1e-6` no-division case, rather than an arbitrary denominator bias.
- `A_b == 0` stays transparent and preserves `B` as its straight RGB payload. When `q=0` and `w=1`, `s=0`, but the
  `r==0` branch runs before `r/s`, so exact matches never produce `NaN`.

Lineage: the historical standalone
[`gimp_operation_color_erase`](https://gitlab.gnome.org/GNOME/gimp/-/blob/398a7b023c996e5f7b77db5419197424841b42c1/app/operations/layer-modes/gimpoperationcolorerase.c#L61-166)
named in this milestone fused the same retained-alpha and compositing algebra in one operation. Current GIMP split
that operation into the following blend and subtractive-composite stages, tightened the equality guard to `1e-6`,
and derives the alpha from `[0,1]`-clamped channels. Current stable source: GIMP's
[`gimp_operation_layer_mode_blend_color_erase`](https://gitlab.gnome.org/GNOME/gimp/-/blob/6987b3853c10517eb581deeb20572fb5f99a7086/app/operations/layer-modes/gimpoperationlayermode-blend.c#L1179-1235)
and subtractive
[`CLIP_TO_BACKDROP` compositor](https://gitlab.gnome.org/GNOME/gimp/-/blob/6987b3853c10517eb581deeb20572fb5f99a7086/app/operations/layer-modes/gimpoperationlayermode-composite.c#L286-335).

## 1.6 Blend If (Photoshop "Blending Options")

**Not a GIMP algorithm.** GIMP has no equivalent, so there is no upstream source to be faithful to; this section
records the Photoshop behaviour the implementation targets and the two places it deliberately departs from it.

Blend If attenuates a layer's **coverage** per pixel by tone. It never changes colour. Two four-stop bands —
*This Layer*, testing the layer's own pixel, and *Underlying Layer*, testing the accumulated backdrop — each
produce a factor in `[0,1]`, and the two multiply.

### Stops

A band is four stops `a <= b <= c <= d`, held as integers in `0..255`:

| Stop | Meaning |
| --- | --- |
| `a` `blackFull` | fully transparent at and below |
| `b` `blackFade` | fully opaque at and above |
| `c` `whiteFade` | fully opaque at and below |
| `d` `whiteFull` | fully transparent at and above |

`a == b` (or `c == d`) is Photoshop's **un-split** stop: a hard cut rather than a ramp. Alt-dragging a stop in
Photoshop is what separates the halves; this app shows both halves always, because the split state is the point of
the control and an Alt-only affordance is unreachable from a keyboard.

### The factor

```
        ⎧ 0                   v < a
        ⎪ (v − a) / (b − a)   a ≤ v < b
f(v) =  ⎨ 1                   b ≤ v ≤ c
        ⎪ (d − v) / (d − c)   c < v ≤ d
        ⎩ 0                   v > d

blendIf = f_this(value(layer.rgb)) × f_under(value(base.rgb))
```

**Branch order is load-bearing.** Testing `v < a || v > d` first means reaching the `(v−a)/(b−a)` quotient already
implies `v >= a`, so an un-split stop can never divide by a zero width — the same argument §1.5.1 makes for Color
erase. Ascending stop order is a **render-time precondition**: `normalizeBlendIfRange` clamps and sorts once at
every IO boundary, and the shader assumes the result.

### Value space — the whole feature

This app composites in **linear light**; Photoshop's stops are **gamma-encoded 0-255**. The sample is therefore
encoded before it is compared:

```glsl
vec3 s = linear_to_srgb(clamp(linearRgb, 0.0, 1.0));   // clamp first: RGBA16F legitimately holds
                                                       // out-of-range values from the unclamped f family,
                                                       // and pow() of a negative is undefined
float v = (channel == 0) ? dot(s, vec3(0.2126, 0.7152, 0.0722)) : s[channel - 1];
```

This is independent of the mode's blend space (§1.4) **and** of the Default/Legacy family — `blend_rgba` receives
linear inputs either way, so the encode is always required. Do not route it through `uBlendSpace`.

Channel 0 is **LUMA** (§0: Rec.709 weights on *encoded* input), not LUMINANCE, and emphatically not `lumY()`,
which carries GIMP's `0.2225/0.7169/0.0606` Luma-darken/lighten weighting — a different quantity.

### Where it composes

The factor folds into the **same coverage term** as layer opacity, mask, and clipping-base:

```
clamp(uOpacity * mask * clipBase * blendIf, 0.0, 1.0)
```

That single placement is why all 61 blend modes honour it, including the structural modes (Dissolve, Erase, Merge,
Split, Anti-erase, Color erase) that return early inside `blend_rgba` — each computes `layer.a * opacity` before
returning. An implementation that instead premultiplied `layer.rgb` would be wrong for every one of them and for
every `compositeAtop` mode.

Adjustment layers do not reach `blend_rgba` at all; `adjustmentMixFragmentShader` folds the same factor into its
own `clamp(uOpacity * mask * clipBase * blendIf, 0, 1)`, testing the adjusted result as *This Layer*.
The layer mask is applied once after the complete adjustment stack. Zero coverage returns the original
backdrop and full coverage returns the adjusted result exactly; fractional coverage mixes the two in
linear light. A per-effect selection mask is a separate operation and cannot substitute for this final
layer mask when several adjustments share a region.

### Fidelity caveats

1. **Gray uses Rec.709 luma, not Photoshop's composite gray.** Photoshop weights roughly `0.30/0.59/0.11` on
   gamma values. Pure red reads `0.2126` here against `~0.30` there — enough to change whether a shadow band hides
   it. Rec.709 is chosen for in-app consistency: it is what `histogram.ts` plots, so a Gray stop tests exactly the
   value the Histogram panel shows. Stops round-trip through PSD byte-exactly; a **saturated-colour result** can
   differ.
2. **One band, not five.** PSD stores a composite-gray band *and* an independent band per channel, and Photoshop
   multiplies all of them. This model exposes one selector, so exactly one non-default band is reconstructed on
   import and the rest are reported lossy.
3. **On a clipping-run base, *This Layer* tests the flattened run**, not the base layer's own pixels. The property
   is deliberately stripped from the isolated base and re-applied once when the completed run meets the real
   backdrop — correct for *Underlying Layer*, approximate for *This Layer*.
4. **Layer styles are not attenuated.** Photoshop applies Blend If to the layer-plus-effects unit; here the shadow,
   glow, stroke, and overlay passes composite through their own programs and are unaffected.

## 1.7 Canonical GLSL `blend()` dispatcher

Inputs are **linear-light straight-alpha** RGBA. Per-mode: convert into the blend space, run `f`, composite in
linear.

```glsl
// space conversions: srgb_to_linear / linear_to_srgb are the global helpers (perceptual <-> linear).
vec3 lin2lab(vec3 c);    // linear RGB -> CIE Lab
vec3 lab2lin(vec3 c);    // inverse
float lumY(vec3 lin){ return dot(lin, vec3(0.2225, 0.7169, 0.0606)); }   // sRGB primaries

vec3 applyF(int mode, vec3 b, vec3 l);   // the 1.1/1.2 math, b/l already in the blend space

// blendSpace: 0 = linear, 1 = perceptual, 2 = Lab   (from the 1.4 table, per mode & family)
vec4 blend(vec4 base, vec4 layer, float opacity, int mode) {
    int  bspace         = blendSpaceOf(mode);     // table lookup
    bool clipToBackdrop = compositeIsAtop(mode);  // table lookup (false => UNION)

    // 1. into blend space  (base/layer assumed LINEAR straight-alpha; unpremultiply first if needed)
    vec3 b = (bspace==0)? base.rgb  : (bspace==1)? linear_to_srgb(base.rgb)  : lin2lab(base.rgb);
    vec3 l = (bspace==0)? layer.rgb : (bspace==1)? linear_to_srgb(layer.rgb) : lin2lab(layer.rgb);

    // 2. blend function f (component modes also use all 3 channels + alphas)
    vec3 cs = applyF(mode, b, l);

    // 3. back to LINEAR composite space
    vec3 comp = (bspace==0)? cs : (bspace==1)? srgb_to_linear(cs) : lab2lin(cs);
    // for addition/subtract/grain*/linear_burn (unclamped f): clamp here
    // comp = clamp(comp, 0.0, 1.0);

    float base_a = base.a;
    float comp_a = layer.a * opacity;
    vec4  res;

    if (clipToBackdrop) {                          // SRC_ATOP
        res.rgb = comp * comp_a + base.rgb * (1.0 - comp_a);
        res.a   = base_a;
    } else {                                        // UNION / src-over
        float new_a = comp_a + (1.0 - comp_a) * base_a;
        if (comp_a == 0.0 || new_a == 0.0)      res.rgb = base.rgb;
        else if (base_a == 0.0)                 res.rgb = layer.rgb;
        else {
            float ratio = comp_a / new_a;
            res.rgb = ratio * (base_a*(comp - layer.rgb) + layer.rgb - base.rgb) + base.rgb;
        }
        res.a = new_a;
    }
    return res;   // LINEAR straight-alpha; re-premultiply if your pipeline needs it
}
```

**To get a Legacy mode:** force `bspace = 1` (perceptual) *and* composite in perceptual (apply `linear_to_srgb` to
`base`/`layer`/`comp` before the mix and `srgb_to_linear` after), clamp all `comp` to `0..1`, and route Overlay to
the Soft-light `f`. Everything else is identical.

## 1.8 Fidelity caveats (Blend modes)

- **`safe_div` must match exactly** (`|num|<=EPSILON→0`, clamp `±1e6`) or Dodge/Burn/Divide/Vivid-light highlights
  and zeros diverge.
- **Unclamped `f`** (Addition, Subtract, Grain extract/merge, Linear burn): clamped to `0..255` at output on 8-bit
  legacy; in float they may exceed `0..1` transiently before storage. Match GIMP's clamp point per family.
- **Legacy Overlay == Soft light** is a deliberately preserved bug; reproduce for legacy XCF fidelity.
- **8-bit legacy rounding** (docs are on `0..255` ints): `Multiply: E=(M·I)/255`, `Dodge: E=(I·256)/(256−M)`,
  `Burn: E=255−((255−I)·256)/(M+1)`, `Divide: E=(I·256)/(M+1)`, `Grain extract: E=(I−M)+128`. The `+1`/`·256` are
  integer-overflow guards; float Default uses `safe_div`. Byte-match only if you must match legacy XCFs.
- **Versions:** 2.8 had only the legacy set (perceptual, Overlay=Soft-light, no LCh/Luminance/Linear-light family).
  2.10 added the Default linear set + blend/composite-space machinery + user-selectable composite modes. 3.0 is
  formula-identical to 2.10.

**Sources:** GIMP `gimpoperationlayermode-blend.c`, `gimpoperationlayermode-composite.c`, `gimp-layer-modes.c`;
GIMP Developer "Compositing and layer modes"; GIMP 2.10 docs (Layer Modes / Legacy Layer Modes).

---

# 2. Tone / Point Operations

All formulas verified against GIMP/GEGL source. GIMP 3.0 keeps the 2.10 math. GIMP 2.10/3.0 add a per-tool
**Linear / Perceptual** TRC toggle on Levels and Curves that swaps `prepare()` between `"RGBA float"` and
`"R'G'B'A float"` — the per-pixel math is identical, only the domain changes. sRGB↔linear conversion is the global
`srgb_to_linear` / `linear_to_srgb` helper.

## 2.1 Curves

GIMP path: `GimpCurve` → `gimp_curve_map_pixels` (`app/core/gimpcurve-map.c`), op `gimp:curves`.

**Spline → LUT.** Each channel's smooth curve is precomputed into a sample LUT, **default 256 samples**
(`GIMP_CURVE_SMOOTH`). GIMP 2.10/3.0 build the smooth curve with a **piecewise cubic Bézier** between control points
(`gimp_curve_plot`). The inner control points are at thirds in x (`x1=⅔x0+⅓x3`, `x2=⅓x0+⅔x3`). Evaluate
`y=y0(1-t)³+3y1(1-t)²t+3y2(1-t)t²+y3t³` with the following handle heights.

- A left neighbor sets the left tangent parallel to the line from that neighbor to the right endpoint.
  A right neighbor sets the right tangent parallel to the line from the left endpoint to that neighbor.
- With only a right neighbor, calculate `y2` from the right tangent, then set `y1=y0+(y2-y0)/2`.
  With only a left neighbor, calculate `y1` from the left tangent, then set `y2=y3+(y1-y3)/2`.
- With neither neighbor, set `y1=y0+(y3-y0)/3` and `y2=y0+2(y3-y0)/3` for a straight line.

`GIMP_CURVE_FREE` stores the LUT directly (no interpolation).

**LUT lookup** (per channel `v ∈ 0..1`):
```glsl
float curve_map(sampler2D lut /*256*/, float v) {
    v = clamp(v, 0.0, 1.0);
    float x = v * 255.0;
    int i = int(x); float f = x - float(i);
    return mix(sample(i), sample(i+1), f);    // linear interp between LUT samples
}
```

**Channel order.** Five curves: 0 = **value (master)**, 1–4 = R,G,B,A. Per pixel each color channel is mapped
through its own per-channel curve **then** the value curve: `out_c = value_curve( channel_curve(in_c) )`. Alpha gets
**only** the alpha curve, never the value curve. Output clamped to `0..1`. Default domain **perceptual**
`"R'G'B'A float"`; TRC toggle → **linear** `"RGBA float"`.

**GLSL:** bake the spline to a 256×1 (or 256×5) texture on the CPU/TS side; the shader only does the lerp lookup.

> **Fidelity caveat:** GIMP **2.8** used a Catmull-Rom-style spline; 2.10+ uses the Bézier scheme above, so the same
> control points produce subtly different curves across versions.

## 2.2 Levels

GIMP op `gimp:levels` (`app/operations/gimpoperationlevels.c`, `gimp_operation_levels_map`). Per channel:

```glsl
float levels_map(float v,
                 float low_in, float high_in,    // 0..1
                 float inv_gamma,                // = 1.0 / gamma_midtone
                 float low_out, float high_out,
                 bool clamp_in, bool clamp_out) {
    if (high_in != low_in)
        v = (v - low_in) / (high_in - low_in);   // input black/white
    if (clamp_in) v = clamp(v, 0.0, 1.0);
    if (inv_gamma != 1.0 && v > 0.0)
        v = pow(v, inv_gamma);                    // midtone gamma
    if (high_out >= low_out)
        v = v * (high_out - low_out) + low_out;   // output black/white
    if (clamp_out) v = clamp(v, 0.0, 1.0);
    return v;
}
```

- **`inv_gamma = 1.0 / gamma`.** The UI "gamma" slider (`0.1..10`, default 1.0): gamma > 1 brightens midtones; the
  exponent used is the **reciprocal**.
- Apply **per-channel** levels (curve index `channel+1`) first, then the **value/master** levels (index 0); alpha
  skips the value pass.
- Default domain **perceptual** `"R'G'B'A float"`; TRC toggle → **linear** `"RGBA float"`.

> **Fidelity caveat:** the generic `gegl:levels` (`operations/common/levels.c`) is a *simplified* op with only
> `in_low/in_high/out_low/out_high`, **no gamma**, linear `"RGBA float"`. Do **not** use it as the model for the
> GIMP Levels tool — use the GIMP operation above.

## 2.3 Brightness-Contrast

**Two different formulas** — match the one your UI mimics.

**(a) GIMP tool (2.10/3.0 default)** — `gimp:brightness-contrast`
(`app/operations/gimpoperationbrightnesscontrast.c`). Properties `brightness, contrast ∈ [-1, 1]`. Per color
channel:

```glsl
// precompute (CPU): slant = tan((contrast + 1.0) * PI/4)
//                   b = brightness * 0.5
float bc_map(float v, float b, float slant) {
    v = (b < 0.0) ? v * (1.0 + b)
                  : v + (1.0 - v) * b;      // brightness (asymmetric)
    v = (v - 0.5) * slant + 0.5;            // contrast pivot at 0.5
    return v;
}
```
**`brightness` is halved** (`config->brightness / 2.0`) and applied **asymmetrically** (multiplicative toward black
for negative, toward white for positive). Contrast uses `slant = tan((contrast+1)·π/4)`: contrast=0 → 1 (identity),
+1 → ∞, −1 → 0. Runs in **perceptual** `"R'G'B'A float"`. No clamp in the map (output conversion clamps on store).

**(b) Raw GEGL `gegl:brightness-contrast`** (`operations/common/brightness-contrast.c`) — different and
**linear-light** `"RGBA float"`, `contrast∈[-5,5]` default 1, `brightness∈[-3,3]` default 0:
```glsl
out = (in - 0.5) * contrast + brightness + 0.5;   // applied in LINEAR light
```
This is *not* what the GIMP slider does.

> **Fidelity caveat:** GIMP **2.8** legacy brightness-contrast was a simple symmetric integer
> `out = (in-0.5)*tan(...) + 0.5` with brightness added directly on `0..255`; the 2.10 asymmetric/halved perceptual
> form gives noticeably different results near the endpoints.

## 2.4 Exposure

GEGL `gegl:exposure` (`operations/common/exposure.c`), **linear light** (`"RGBA float"`). Properties: `black-level`
(default 0), `exposure` in **stops**.

```glsl
// precompute (CPU):
//   white = exp2(-exposure);                 // NOTE: NEGATED exposure
//   diff  = max(white - black_level, 1e-6);
//   gain  = 1.0 / diff;
float exposure_map(float v, float black_level, float gain) {
    return (v - black_level) * gain;          // per color channel, alpha untouched
}
```
So `gain = 1 / (2^(-exposure) - black_level)`; with `black_level=0`, `gain = 2^exposure` (+1 stop doubles linear
intensity). **Must** run in linear light. No clamp in-op.

## 2.5 Threshold

GEGL `gegl:threshold` (`operations/common/threshold.c`). Operates on **perceptual luma** `"Y'A float"`
(gamma-encoded luminance, *not* linear Y). Properties `value`/low (default 0.5), high (default 1.0):

```glsl
// in.x = Y' (sRGB-gamma-weighted luma), in.y = alpha
float thr(float Yp, float low, float high) {
    return (Yp >= low && Yp <= high) ? 1.0 : 0.0;   // alpha passes through
}
```
babl computes `Y'` from perceptual R'G'B' using the space's luma weights (Rec.709 for sRGB). Hard 0/1 output (no AA).

## 2.6 Invert

Two distinct GEGL ops — GIMP exposes both ("Invert" = perceptual, "Linear Invert" = linear):

- **`gegl:invert-gamma`** (perceptual; `INVERT_GAMMA="~"`): format `"R~G~B~A float"` — sRGB-gamma domain.
- **`gegl:invert-linear`** (`INVERT_GAMMA=""`): format `"RGBA float"` — linear light.

```glsl
out.rgb = 1.0 - in.rgb;   // per color channel
out.a   = in.a;           // alpha untouched
```

> **Fidelity caveat:** the two give visibly different mid-tones. The default "Colors ▸ Invert" is the **perceptual**
> (gamma) invert; reproduce that (invert sRGB-encoded values), not `1-linear`.

## 2.7 Desaturate

GIMP op `gimp:desaturate` (`app/operations/gimpoperationdesaturate.c`). Five modes; **the color space differs per
mode** — the most-missed fidelity detail. Weights `(rl,gl,bl)` from `babl_space_get_rgb_luminance()` (Rec.709
`0.2126/0.7152/0.0722` for sRGB). Output is gray (all channels = `value`), alpha preserved.

| Mode | Formula | Domain |
|---|---|---|
| **Luminance** | `value = rl*R + gl*G + bl*B` | **linear** `"RGBA float"` |
| **Luma** | `value = rl*R' + gl*G' + bl*B'` (same weights) | **perceptual** `"R'G'B'A float"` |
| **Lightness (HSL)** | `value = (max(R',G',B') + min(R',G',B')) / 2` | **perceptual** |
| **Average (HSI Intensity)** | `value = (R'+G'+B') / 3` | **perceptual** |
| **Value (HSV)** | `value = max(R',G',B')` | **perceptual** |

```glsl
float v_lum   = dot(linRGB,  vec3(0.2126, 0.7152, 0.0722));   // LUMINANCE: inputs LINEAR
float v_luma  = dot(srgbRGB, vec3(0.2126, 0.7152, 0.0722));   // LUMA: inputs sRGB-ENCODED, same weights
float v_light = 0.5*(max(max(r,g),b) + min(min(r,g),b));      // sRGB-encoded
float v_avg   = (r+g+b)/3.0;                                  // sRGB-encoded
float v_val   = max(max(r,g),b);                              // sRGB-encoded
out.rgb = vec3(value);
```
**Luminance and Luma use identical weights but different domains** (linear vs gamma) — not the same gray.

> **Fidelity caveat:** GIMP 2.8 lacked the Luminance mode and used integer Rec.709 luma; linear Luminance is a 2.10
> addition.

## 2.8 Posterize

GEGL `gegl:posterize` (`operations/common/posterize.c`). Format **`"R~G~B~A float"`** — babl-**perceptual** (sRGB
gamma), *not* linear. Property `levels ∈ [1,64]`, default 8.

```glsl
float posterize(float v, float levels) {   // v in perceptual domain
    return rint(v * levels) / levels;       // round-to-nearest-even, then / levels (NOT levels-1)
}
// applied to R,G,B; alpha untouched
```
Reachable output set is `{0, 1/levels, …, levels/levels}`. `rint` is round-half-to-even; on GPU emulate with
`floor(v*levels + 0.5)` (tiny tie-break differences acceptable).

> **Fidelity caveat:** must posterize in sRGB-gamma; doing it in linear light spaces the bands differently.

**Sources (Tone):** babl `babl/base/util.h`, `babl-trc.c`; GIMP `gimpoperationbrightnesscontrast.c`,
`gimpbrightnesscontrastconfig.c`, `gimpoperationlevels.c`, `gimpcurve-map.c`, `gimpcurve.c`,
`gimpoperationdesaturate.c`; GEGL `brightness-contrast.c`, `levels.c`, `exposure.c`, `threshold.c`, `posterize.c`,
`invert-common.h`/`invert-linear.c`/`invert-gamma.c`.

---

## 2. Shadows–Highlights (`shadows-highlights`)

**Sources:** GEGL [`shadows-highlights.c`](https://github.com/GNOME/gegl/blob/master/operations/common-gpl3%2B/shadows-highlights.c)
and [`shadows-highlights-correction.c`](https://github.com/GNOME/gegl/blob/master/operations/common-gpl3%2B/shadows-highlights-correction.c),
with babl [`extensions/CIE.c`](https://github.com/GNOME/babl/blob/master/extensions/CIE.c)
for the D50 Lab conversion. This is the GEGL operation used by GIMP's Shadows-Highlights filter.

**Domain:** linear sRGB input/output; correction in CIE Lab, normalized as
`a = (L/100, A/128, B/128)`. Convert linear RGB through the D50-adapted sRGB matrix
(rows `(.43603515625,.38511657715,.14305114746)`,
`(.22248840332,.71690368652,.06060791016)`,
`(.013916015625,.097061157227,.713928222656)`) and D50 white
`(.964202880,1,.824905400)`. Lab uses epsilon `216/24389`, kappa `24389/27`,
`f(t)=cbrt(t)` above epsilon, `(kappa*t+16)/116` otherwise; its inverse uses the same threshold.
The output uses the inverse matrix without clipping out-of-gamut float RGB.

**Mask:** Gaussian-blur linear RGB with alpha-weighted samples and clamp-to-edge boundaries,
then convert the blurred linear luminance to Lab lightness. This is algebraically equivalent
to GEGL's premultiplied `YaA` blur followed by conversion to `CIE L` (up to native texture
quantization). Put `b = 1 - blurredL/100`. Do not blur Lab lightness or sRGB values.
Transparent RGB contributes no luminance; output alpha always comes from the original pixel.

**Mask of new adjustments (not GEGL's):** a node with the hidden setting `stopsAtEdges: 1`, which every newly added one
carries, takes the blurred luminance from `src/engine/ops/areaLightness.ts`: the same blur, but only over what is about as
light as the pixel's surroundings, so a bright window leaves no dark cloud on the wall beside it. Saved nodes without the
setting, very small radii and RGBA8 targets keep the Gaussian mask. The correction below is the same for both.

**Correction:** UI shadows/highlights `s,h` are in `[-1,1]`, corresponding to GEGL percentages
`100*s,100*h`. Retain GEGL defaults: compression `c=.5`, white point adjustment `0`,
shadow color correction `1`, highlight color correction `.5`. These are fixed, not extra sliders.
Highlight correction precedes shadow correction. For each active region, let
`w=min(1,1-b/(1-c))` when `b<1-c` (highlights), or
`w=min(1,(b-c)/(1-c))` when `b>c` (shadows).
Process squared strength `(2*h)^2` or `(2*s)^2` in at most four chunks `q=min(remaining,1)`.
For each chunk, with current `l=a.x`, `t=q*w`, define:

```
sgn(x) = x < 0 ? -1 : 1
r = sgn(l) / max(abs(l), .01)
u = sgn(1-l) / max(abs(1-l), .01)
v = (b-.5) * direction * sgn(1-l) + .5
blend = l > .5 ? 1-(1-2*(l-.5))*(1-v) : 2*l*v
lNew = l*(1-t) + blend*t
```

For highlights, `direction=sgn(-h)` and chroma multiplier is
`1-t + (lNew*r*.5 + (1-lNew)*u*.5)*t`.
For shadows, `direction=sgn(s)`, `cc=sgn(s)*.5+.5`, and multiplier is
`1-t + (lNew*r*cc + (1-lNew)*u*(1-cc))*t`.
Multiply both Lab chroma channels by that factor and replace `a.x` with `lNew` each chunk.
This preserves Lab hue as in GEGL; gamut clipping on RGBA8 can still affect the displayed hue.

**Native contract:** `s=h=0` bypasses the layer-effect cache, conversion and blur, retaining the source texture; a pixel outside
both active masks also copies its original RGBA. Radius is Gaussian sigma in pixels, `.1..1500`;
the stored value `0` selects an image-relative default `clamp(min(width,height)*.05,.1,1500)`.
The registry exposes `0..1500`, default `0`, and explains the auto setting beside the slider.
The existing Gaussian FIR/pyramid implementation supplies the neighborhood pass. RGBA8 stores
quantized intermediate RGB; RGBA16F stores half floats. These native quantization differences
are expected, and neither changes the original alpha.

---

# 3. Hue-Saturation, Color Balance & Color-Model Conversions

These three operations all operate on **non-linear (sRGB-encoded / perceptual) RGB**, on **straight alpha**, alpha
passed through unchanged. This matches GIMP 2.8 behavior, so for these tools 2.8 and 2.10/3.0 agree (unlike
Curves/Levels/Brightness-Contrast). Inputs `0..1`.

## 3.1 RGB ↔ HSL and RGB ↔ HSV (babl `extensions/HSL.c`, `extensions/HSV.c`)

These underpin Hue-Saturation, Color Balance's preserve-luminosity, and the HSL/HSV blend modes.

**Critical color-space caveat.** babl's `HSLA`/`HSVA` are defined relative to the format's RGB space, registered
between `"R'G'B'A float"` and `"HSLA"/"HSVA"` — i.e. the **prime non-linear sRGB encoding**. The internal step
functions take a *linear* RGBA, apply `linear_to_gamma_2_2()` (= the sRGB TRC, the global `linear_to_srgb` helper)
first, then run hexcone math on the encoded values. **If you already keep a non-linear sRGB buffer, feed `R'G'B'`
straight into the hexcone math below — skip the gamma step.** `EPSILON` here ~1e-7 (babl).

```glsl
// RGB' -> HSL  (babl rgb_nonlinear_to_hsl_step). c = sRGB-encoded. out hsl in 0..1.
vec3 rgb2hsl(vec3 c){
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float L  = (mx + mn) * 0.5;
  float h = 0.0, s = 0.0;
  float d = mx - mn;
  if (d > EPSILON) {
    float sum = mx + mn;
    s = (L > 0.5) ? d / (2.0 - sum) : d / sum;       // NOTE denominator (2.0 - sum), sum = max+min
    if      (mx == c.r) h = (c.g - c.b)/d + (c.g < c.b ? 6.0 : 0.0);
    else if (mx == c.g) h = (c.b - c.r)/d + 2.0;
    else                h = (c.r - c.g)/d + 4.0;
    h /= 6.0;
  }
  return vec3(h, s, L);
}

// HSL -> RGB'  (babl hsl_to_rgb_nonlinear_step + hue2cpn)
float hue2cpn(float p, float q, float h){
  if (h < 0.0) h += 1.0;
  if (h > 1.0) h -= 1.0;
  if (h < 1.0/6.0) return p + (q - p) * 6.0 * h;
  if (h < 1.0/2.0) return q;
  if (h < 2.0/3.0) return p + (q - p) * (2.0/3.0 - h) * 6.0;
  return p;
}
vec3 hsl2rgb(vec3 hsl){
  float h = hsl.x, s = hsl.y, L = hsl.z;
  if (s < 1e-7) return vec3(L);
  float q = (L < 0.5) ? L*(1.0+s) : L + s - L*s;
  float p = 2.0*L - q;
  h = fract(h);
  return vec3(hue2cpn(p,q,h + 1.0/3.0), hue2cpn(p,q,h), hue2cpn(p,q,h - 1.0/3.0));
}

// RGB' -> HSV  (babl rgba_to_hsv_step)
vec3 rgb2hsv(vec3 c){
  float v, mn;
  if (c.r > c.g){ v = max(c.r, c.b); mn = min(c.g, c.b); }
  else          { v = max(c.g, c.b); mn = min(c.r, c.b); }
  float chroma = v - mn;
  float s = (v < EPSILON) ? 0.0 : chroma / v;
  float h = 0.0;
  if (s >= EPSILON){
    if      (abs(c.r - v) < EPSILON){ h = (c.g - c.b)/chroma; if (h < 0.0) h += 6.0; }
    else if (abs(c.g - v) < EPSILON)  h = 2.0 + (c.b - c.r)/chroma;
    else                              h = 4.0 + (c.r - c.g)/chroma;
    h /= 6.0;
  }
  return vec3(h, s, v);
}

// HSV -> RGB'  (babl hsv_to_rgba_step)
vec3 hsv2rgb(vec3 hsv){
  float chroma = hsv.y * hsv.z;
  float h = fract(hsv.x) * 6.0;
  float x = chroma * (1.0 - abs(mod(h, 2.0) - 1.0));
  vec3 rgb = vec3(0.0);
  if      (h < 1.0) rgb = vec3(chroma, x, 0.0);
  else if (h < 2.0) rgb = vec3(x, chroma, 0.0);
  else if (h < 3.0) rgb = vec3(0.0, chroma, x);
  else if (h < 4.0) rgb = vec3(0.0, x, chroma);
  else if (h < 5.0) rgb = vec3(x, 0.0, chroma);
  else              rgb = vec3(chroma, 0.0, x);
  return rgb + (hsv.z - chroma);           // add min = value - chroma
}
```

> **Fidelity note:** GIMP's older libgimpcolor `gimp_rgb_to_hsl`/`gimp_hsv_to_rgb` are mathematically equivalent;
> the current GEGL ops route through babl, so reproduce the babl versions. The EPSILON-based max-channel branch
> selection (`abs(channel - v) < EPSILON`) is what babl ships (naive `==` is fine in practice).

## 3.2 Hue-Saturation (`gimp:hue-saturation`, `gimpoperationhuesaturation.c`)

**Format:** `prepare()` requests `"HSLA float"`; babl does RGB'→HSL (§3.1, sRGB-encoded) before the loop — the op
never sees RGB. **All math is in HSL over non-linear sRGB.** Alpha straight, copied through.

**Ranges.** 7 logical ranges by `GimpHueRange`: `ALL`(master)=0, `R`=1, `Y`=2, `G`=3, `C`=4, `B`=5, `M`=6. Config:
three `[7]` arrays `hue[]`, `saturation[]`, `lightness[]` (each slider normalized to `-1..1`; the UI's ±180° hue and
±100 sat/light divided down) plus `overlap ∈ 0..1`.

**Map functions** (on the HSL channels; `range` = selected R/Y/G/C/B/M index):
```c
map_hue(value)        = wrap01( value + (hue[ALL] + hue[range]) / 2.0 );           // AVERAGED with master
map_saturation(value) = clamp( value * (1.0 + saturation[ALL] + saturation[range]), 0, 1 );
v = lightness[ALL] + lightness[range];
map_lightness(value)  = (v < 0) ? value * (v + 1.0)            // darken (multiplicative)
                                : value + v * (1.0 - value);   // lighten (toward white)
// overlap-blended hue (only hue cross-fades):
map_hue_overlap(value): v = hue[primary]*primary_intensity + hue[secondary]*secondary_intensity;
                        return wrap01( value + (hue[ALL] + v) / 2.0 );
```

**Per-pixel range selection + GLSL (in HSL space):**
```glsl
// hueArr/satArr/lgtArr: float[7], index 0 = master(ALL). overlap in 0..1.
vec3 hueSaturation(vec3 hsl){
  float h6 = hsl.x * 6.0;                    // hue in sextants 0..6
  int prim = 0; int sec = 0; float pI = 1.0, sI = 0.0; bool useSec = false;
  for (int n = 0; n < 7; n++){
    float thr = float(n) + 0.5;              // sextant boundary
    if (h6 < thr + overlap){
      prim = n;
      if (overlap > 0.0 && h6 > thr - overlap){
        useSec = true; sec = n + 1;
        sI = (h6 - thr + overlap) / (2.0*overlap); pI = 1.0 - sI;   // linear triangular crossfade
      }
      break;
    }
  }
  int pr = (prim % 6) + 1;                   // -> R..M index 1..6
  int sr = (sec  % 6) + 1;
  float hv = useSec ? (hueArr[pr]*pI + hueArr[sr]*sI) : hueArr[pr];
  float H = fract(hsl.x + (hueArr[0] + hv) * 0.5);
  float S = clamp(hsl.y * (1.0 + satArr[0] + satArr[pr]), 0.0, 1.0);    // primary range only
  float lv = lgtArr[0] + lgtArr[pr];                                    // primary range only
  float L = (lv < 0.0) ? hsl.z * (lv + 1.0) : hsl.z + lv*(1.0 - hsl.z);
  return vec3(H, S, L);
}
```
Then convert back HSL→RGB' (§3.1).

> **Fidelity caveats:** (a) hue rotation is **averaged** with master `(hue[ALL]+hue[range])/2` — adding them
> directly is a common bug. (b) Saturation and lightness apply with the **primary range only** even under overlap;
> only hue cross-fades. (c) `overlap` units are sextants (UI 0..100% → 0..1 → ±60° half-width). (d) Math unchanged
> across 2.8/2.10/3.0.

## 3.3 Color Balance (`gimp:color-balance`, `gimpoperationcolorbalance.c`)

**Format:** `prepare()` requests `"R'G'B'A float"` — non-linear sRGB. An internal `"HSLA"` fish reads each pixel's
**HSL lightness** as the tone-mask driver (and for preserve-luminosity). Alpha straight, copied through.

**Sliders.** `cyan_red[t]`, `magenta_green[t]`, `yellow_blue[t]` for `t ∈ {SHADOWS, MIDTONES, HIGHLIGHTS}`, each
already normalized to `-1..1` (UI ±100 / 100). **No extra scaling.** Positive cyan_red → red channel, magenta_green
→ green, yellow_blue → blue. Purely additive per channel, driven by the pixel's HSL lightness:

```glsl
// cr/mg/yb: vec3 sliders packed as (shadows, midtones, highlights), each -1..1
float cbMap(float v, float L, float sh, float mid, float hi){
  const float a = 0.25, b = 0.333, scale = 0.7;
  sh  *= clamp((L - b)/-a + 0.5, 0.0, 1.0) * scale;                              // shadows ramp
  mid *= clamp((L - b)/ a + 0.5, 0.0, 1.0) *
         clamp((L + b - 1.0)/-a + 0.5, 0.0, 1.0) * scale;                       // midtones tent
  hi  *= clamp((L + b - 1.0)/ a + 0.5, 0.0, 1.0) * scale;                       // highlights ramp
  return clamp(v + sh + mid + hi, 0.0, 1.0);
}
vec3 colorBalance(vec3 rgb /*sRGB-encoded*/, vec3 cr, vec3 mg, vec3 yb){
  float L = rgb2hsl(rgb).z;                  // lightness from §3.1, same sRGB space
  return vec3(cbMap(rgb.r, L, cr.x, cr.y, cr.z),
             cbMap(rgb.g, L, mg.x, mg.y, mg.z),
             cbMap(rgb.b, L, yb.x, yb.y, yb.z));
}
```
Constants: `a = 0.25`, `b = 0.333`, `scale = 0.7`. Shadows weight full at low L, 0 by L≈0.458; midtones tent peaks
near L=0.5; highlights rise from L≈0.542 to 1.

**Preserve luminosity.** When set, restore the original HSL lightness into the adjusted pixel:
```glsl
vec3 cb = colorBalance(rgb, cr, mg, yb);
if (preserveLuminosity){
  vec3 a = rgb2hsl(cb);
  a.z   = rgb2hsl(rgb).z;        // original HSL L (= (max+min)/2 in sRGB), NOT perceptual Y
  cb    = hsl2rgb(a);
}
```

> **Fidelity caveats:** everything is additive and in non-linear sRGB — do **not** linearize. The tone masks are
> driven by the *input* pixel's HSL L. Preserve-luminosity preserves HSL Lightness `(max+min)/2` in sRGB, not
> photometric Y. Math is identical across 2.8/2.10/3.0.

**Sources (Color):** GIMP `gimpoperationhuesaturation.c`, `gimphuesaturationconfig.c`,
`gimpoperationcolorbalance.c`; babl `extensions/HSL.c`, `extensions/HSV.c`, `babl/base/util.h`.

---

# 4. Spatial Filters

GEGL operates on **0..1 float**; most blur/sharpen/pixelize ops run in **linear light with premultiplied alpha**
(`"RaGaBaA float"`). sRGB↔linear is the global helper.

## 4.1 Gaussian Blur (`gegl:gaussian-blur` → two `gegl:gblur-1d` passes)

**Architecture.** `gegl:gaussian-blur` is a meta-op: two 1D blurs (X then Y). Gaussian blur is **fully separable**.
The direct GPU path uses one render pass per nonzero axis; the large-σ pyramid path described below adds
downsample and upsample passes around those separable FIR passes.

**Parameterization (key fact).** GEGL's parameter *is the standard deviation σ in pixels* ("Size X/Y" in the GIMP
3.0 UI). There is **no separate radius** in the modern op — `std_dev_x` default `1.5`, range `0..1500`, UI
`0.24..100`. (Legacy 2.8 `plug-in-gauss` exposed a radius/diameter instead.)

**Color/alpha.** **Linear, premultiplied** (`"RaGaBaA float"`). Premultiplication makes the blur correct across
alpha edges. Abyss policy enum `none/clamp/black/white`, default **`clamp`** (edge replication).

**FIR path (small σ).** Per-tap Gaussian PDF, then re-normalize by the *actual* sum:
```c
gaussian_func_1d(x, sigma) = (1.0 / (sigma * sqrt(2*PI))) * exp(-(x*x) / (2*sigma*sigma));
clen = sigma > EPSILON ? ceil(sigma * 6.5) : 1;   // total length ~= 6.5*sigma
clen = clen + ((clen + 1) % 2);                   // force ODD
half = (clen - 1) / 2;                            // radius in taps (~= +/-3.25 sigma)
// cmatrix[i] = gaussian_func_1d(i - half, sigma); then cmatrix[i] /= sum(cmatrix)
```
**Divide by the actual sum, not the analytic integral** — this corrects truncation energy loss so DC gain is
exactly 1.0 (most third-party impls get this wrong).

**IIR path (large σ).** 3rd-order Young–van Vliet recursive filter (forward then backward), O(1) per pixel:
```c
q  = sigma >= 2.5 ? 0.98711*sigma - 0.96330
                  : 3.97156 - 4.14554*sqrt(1 - 0.26891*sigma);
// K1=2.44413, K2=1.4281, K3=0.422205
b0 = 1.57825 + q*(K1 + q*(K2 + q*K3));
b1 =           q*(K1 + q*(2*K2 + q*3*K3));
b2 =          -K2*q*q - K3*3*q*q*q;
b3 =           K3*q*q*q;
// a1=b1/b0, a2=b2/b0, a3=b3/b0; B = 1 - (a1+a2+a3)
// forward:  w[n]   = B*in[n] + a1*w[n-1]   + a2*w[n-2]   + a3*w[n-3]
// backward: out[n] = B*w[n]  + a1*out[n+1] + a2*out[n+2] + a3*out[n+3]
```
(GEGL uses van Vliet's variant, **not** Deriche.)

**AUTO selection:** `filter = (std_dev < 1.0) ? FIR : IIR;` per axis.

**GLSL two-pass FIR** (matches GEGL's σ parameterization). Inputs **linear, premultiplied** (`vec4(rgb*a, a)`):
```glsl
// uniforms: sampler2D src; vec2 texel = 1/resolution; vec2 dir = (1,0) or (0,1); float sigma;
// HALF compiled as a constant = ((ceil(sigma*6.5) | 1) - 1)/2  (compute on CPU/TS)
vec4 acc = vec4(0.0);
float wsum = 0.0;
float inv2s2 = 1.0 / (2.0*sigma*sigma);
for (int i = -HALF; i <= HALF; ++i) {
    float w = exp(-float(i*i) * inv2s2);                          // 1/(sigma*sqrt(2pi)) cancels in normalize
    acc  += w * texture(src, uv + dir * texel * float(i));        // src premultiplied linear
    wsum += w;
}
fragColor = acc / wsum;                                            // re-normalize -> DC gain 1, matches GEGL
```
- Bake `HALF` as a `#define`/specialization constant (GLSL loop bounds must be constant).
- Stay in linear, premultiplied; unpremultiply at the very end. Use `CLAMP_TO_EDGE` to reproduce default `clamp`
  abyss. Avoid bilinear two-tap folding if exact match matters.
- **Exact constant-channel identity (CP-METAL, 2026-09-10).** A normalized FIR must return
  `c` exactly when every sampled value of a premultiplied channel equals `c`:
  `sum(w*c)/sum(w) = c`. The shader tracks exact equality to the center sample per RGBA
  channel and selects that value after normalization, before unpremultiplication. This
  preserves constant RGB as well as alpha across intermediate storage. Varying channels
  retain the convolution above, including legitimate near-opaque alpha and transparent
  edges; there is no epsilon-based snap. Chromium/ANGLE Metal otherwise stored opaque
  alpha as `0.99951171875` at sigma 1.25 in RGBA16F, while SwiftShader stored 1.

**Shipped GPU path.** `src/engine/ops/gaussianPyramid.ts` sets `GAUSSIAN_DIRECT_SIGMA_MAX = 40`.
`applyGaussianBlur` in `src/engine/ops/executor.ts` keeps the direct FIR path when the plan has no
pyramid levels. Otherwise it downsamples by powers of two per axis, runs the residual FIR at the
reduced resolution, and bilinearly upsamples through the saved dimensions. An axis at σ≤40 is
not reduced, so an anisotropic blur does not downsample an axis that needs no reduction.

For an axis with σ>40 and extent `n`, the planner uses
`k = min(ceil(log2(σ / 40)), floor(log2(max(1, n))))` downsample levels and residual `σ / 2^k`.
Dimensions are halved with integer flooring and never fall below one pixel. When the extent
limits reduction, the residual can still exceed 40; `gaussianHalf` in
`src/engine/ops/curveMath.ts` caps the FIR half-kernel at 160 taps. The pyramid premultiplies on
the first downsample, stays in linear premultiplied RGBA through the residual blur, and
unpremultiplies only on the final upsample.

> **Fidelity caveat:** GEGL's FIR and IIR paths differ in their approximation and edge handling.
> The GPU uses no recursive IIR path. Its large-σ downsample / residual-FIR / bilinear-upsample
> pipeline is an approximation to a full-resolution Gaussian, not the full-resolution FIR
> kernel or GEGL's IIR result. No universal sub-percent error bound is asserted for that path.

## 4.2 Unsharp Mask (`gegl:unsharp-mask`) — GIMP "Sharpen (Unsharp Mask)"

A meta-op graph built from gaussian-blur + subtract + multiply + add + a threshold mask sub-chain
(absolute/threshold/mask-multiply). Inherits gaussian-blur's **linear-light, premultiplied** processing.

```
blurred = gaussian_blur(base, std_dev)
diff    = base - blurred                       // high-pass
result  = base + scale * diff                  // = base + amount*(base - gaussian(base))
```

**Parameters:** `std_dev` ("Radius") default **3.0**, range 0..1500, UI 0..40; `scale` ("Amount") default **0.5**,
range 0..300, UI 0..10; `threshold` default **0.0**, range 0..1.

**Threshold semantics:** compute `|diff|`, feed through `gegl:threshold` (value ← public `threshold`) → 0/1 mask,
multiply the correction by that mask. Sharpening applies **only where `|base − blurred| > threshold`** (compared in
**linear** 0..1); below it, `result = base`.

```glsl
// base, blurred linear. Sharpen straight-alpha rgb for premult correctness.
vec3 diff = base.rgb - blurred.rgb;
vec3 corr = (threshold <= 0.0)
          ? scale * diff
          : scale * diff * step(threshold, abs(diff));   // per-channel gate ~ |diff|>thr
fragColor.rgb = base.rgb + corr;
fragColor.a   = base.a;
// GEGL does not hard-clamp here; clamp to [0,1] only if your pipeline is not HDR
```

> **Fidelity caveat:** GIMP 2.8's legacy `plug-in-unsharp-mask` worked in perceptual/gamma sRGB; 2.10+ in linear, so
> the **same Amount looks visibly different (generally stronger/cleaner)**. This is the biggest 2.8-vs-2.10
> sharpening difference. The exact GEGL mask is built from channel-wise `abs(diff)`; per-channel `step` (shown) is
> the common close approximation.

## 4.3 Sharpen

There is **no distinct modern "Sharpen"** — the old plug-in was merged into and replaced by §4.2 (menu label
"Sharpen (Unsharp Mask)"). **Recommendation:** implement Sharpen as Unsharp Mask with small `std_dev` (≈0.5–1.0),
which is what GIMP does. A legacy 3×3 high-pass via `gegl:convolution-matrix` (run in linear, premultiplied, clamp
edges) exists only for very-old-GIMP parity:
```
 0   -a    0
-a  1+4a  -a       (normalized; a = strength)
 0   -a    0
```

## 4.4 Noise

**4.4a RGB / Gaussian noise (`gegl:noise-rgb`).** Per-channel `red`/`green`/`blue` default **0.20**, `alpha` default
**0.0**, range 0..1. `gaussian` (default **true**) → Gaussian deviate (Kinderman–Monahan ratio-of-uniforms, const
√(8/e)=1.71552776992141); false → uniform `rand*2-1`. `independent` → per-channel sample vs shared (tinted).
`correlated` false (additive) → `out = in + amount*noise`; true (multiplicative) → `out = in + in*noise`. Result
clamped `[0,1]`. `linear` (default **true**) → `"RGBA float"`; false → `"R'G'B'A float"` (2.8-style perceptual
noise). GLSL: per-pixel hash/PRNG, Gaussian via Box–Muller (distribution matches, not bit-identical).

**4.4b HSV noise (`gegl:noise-hsv`).** Color space `"HSVA float"` built from **perceptual** R'G'B'. Params:
`holdness`/"Dulling" int default **2** (1..8; higher = less random), `hue_distance` default **3.0** (0..180°),
`saturation_distance` default **0.04** (0..1), `value_distance` default **0.04** (0..1). Per channel
`new = now + (±1)*fmod(rand_max*rand_val, steps)` (hue wraps mod 1.0; S,V clamp). "Dulling" takes the **min of
`holdness` uniform samples**. GLSL: linear→sRGB→HSV, perturb, back; often simpler on CPU.

**4.4c Hurl (`gegl:noise-hurl`) + pick/slur.** Replaces a pixel's RGB with fully random values with probability
`pct_random` (default **50.0**, 0..100), repeated `repeat` times (default 1, 1..100). Alpha preserved. Color space
`"R'G'B'A float"` (perceptual). `pick` (averages a neighbor) and `slur` (downward-biased neighbor) share the
parameterization. GLSL: `fragColor = (hash(uv,seed)*100 <= pct) ? vec4(hash3(uv,seed), in.a) : in;` in perceptual.

## 4.5 Pixelize (`gegl:pixelize`) — block average

`size_x`/`size_y` default **16×16** (1..MAXINT, UI 1..2048); `offset_x/y` shift the grid; `ratio_x/y` (0..1, default
1.0) shrink the painted cell; `norm` enum `diamond` (L1) / `round` (L2) / `square` (L∞, default). Per block,
**arithmetic mean** of all pixels (all 4 channels), then paint the cell. **Color space `"RaGaBaA float"` — linear,
premultiplied** (averaging premultiplied-linear gives the correct result vs averaging gamma-encoded straight RGB).

GLSL: snap `uv` to the block grid (`block = floor((px - offset)/size)`), average a **linear premultiplied** texture,
unpremultiply. For large blocks precompute a box-filtered mip or summed-area table and upsample nearest-neighbor.

> **Fidelity caveats (Spatial):** linear-premultiplied (2.10+) vs perceptual-straight (2.8 plug-ins) is the dominant
> visual difference for blur/unsharp/pixelize. σ-vs-radius: 2.10 uses σ directly; legacy visual match ≈ `σ ≈ radius/3`
> (FIR truncation ≈ ±3.25σ). FIR/IIR seam at σ≈1.0 in AUTO. Unsharp threshold compared in linear 0..1.

**Sources (Spatial):** GEGL `gblur-1d.c`, `gaussian-blur.c`, `unsharp-mask.c`, `noise-rgb.c`, `noise-hsv.c`,
`noise-hurl.c`, `pixelize.c`; GIMP 2.10 "Sharpen (Unsharp Mask)" docs; Young & van Vliet; Triggs & Sdika.

---

# 5. Selections, Fuzzy-Select, Bucket Fill, Feather, Antialias & Marching Ants

The **selection mask** is single-channel float in `[0,1]` (`1.0` = fully selected, `0.0` = unselected, intermediates
= partial). In GIMP this is a `GimpChannel` ("Y float"). Primary source: `app/core/gimppickable-contiguous-region.cc`,
`app/gegl/gimp-gegl-apply-operation.c`, `app/gegl/gimp-gegl-mask-combine.cc` (~3.0).

## 5.1 The similarity metric (shared by Fuzzy Select, Bucket Fill, Select by Color)

All three call the same `pixel_difference()` with a per-tool `threshold` and a `GimpSelectCriterion`. Two critical
facts hold for all color criteria:

- **Color space is PERCEPTUAL (sRGB-gamma), NOT linear-light.** `choose_format()` picks
  `GIMP_PRECISION_FLOAT_NON_LINEAR` / `"R'G'B'A float"`. **Run the similarity test on sRGB-encoded `[0,1]` values.**
  Comparing in linear gives visibly wrong selections (especially in dark regions).
- The metric is a **max-of-absolute-differences (Chebyshev / L∞)**, not Euclidean. "Composite" = the **maximum**
  absolute per-channel difference across color channels (alpha excluded unless selecting transparency).

**Threshold scale.** UI threshold is `0..255`; the tool divides by 255 → `[0,1]` (default Fuzzy/Bucket = 15/255 ≈
0.0588). The by-color path adds `EPSILON ≈ 1e-4` to absorb conversion error (matters when threshold = 0).

| Criterion | Sample format | Difference `max` |
|---|---|---|
| COMPOSITE | non-linear R'G'B'(A) | `max over color channels of fabs(col1[b]-col2[b])` |
| RGB_RED / GREEN / BLUE | `R'G'B'A float` | `fabs(col1[i]-col2[i])`, i = 0/1/2 |
| ALPHA | `R'G'B'A float` | `fabs(col1[3]-col2[3])` |
| HSV_HUE | `HSVA float` | circular: `m=fabs(h1-h2); max=MIN(m,1-m)`; if exactly one pixel unsaturated (`S<=EPSILON`) → `max=10.0` |
| HSV_SATURATION | `HSVA float` | `fabs(s1-s2)` |
| HSV_VALUE | `HSVA float` | `fabs(v1-v2)` |
| LCH_LIGHTNESS | `CIE L alpha float` | `fabs(L1-L2)/100.0` |
| LCH_CHROMA | `CIE LCH(ab) alpha float` | `fabs(C1-C2)/100.0` |
| LCH_HUE | `CIE LCH(ab) alpha float` | circular over 360°: `m=fabs(H1-H2)/360; max=MIN(m,1-m)`; `C<=100*EPSILON` → `max=10.0` |

**Transparency:** `if (!select_transparent && has_alpha && col2[alpha]==0) return 0.0;`. With `select_transparent`
on, `max = fabs(col1[a]-col2[a])`. Straight alpha throughout.

**Threshold → selection value (where antialiasing lives):**
```glsl
// cRef, cCand are sRGB-encoded vec3 (NOT linear). thr in [0,1].
float compositeDiff(vec3 a, vec3 b){ vec3 d=abs(a-b); return max(d.r,max(d.g,d.b)); }

float selectValue(float diff, float thr, bool antialias){
    if (antialias && thr > 0.0){
        float aa = 1.5 - diff/thr;
        if (aa <= 0.0) return 0.0;          // diff >= 1.5*thr -> not selected
        return (aa < 0.5) ? aa*2.0 : 1.0;   // ramp in (thr, 1.5*thr); diff<=thr -> 1.0
    }
    return diff > thr ? 0.0 : 1.0;          // hard binary edge
}
```
Partial values only appear in `threshold < diff < 1.5*threshold`, ramping `1.0 → 0.0`. This is a *value*-based AA on
the similarity gradient — it does **not** geometrically supersample the contour. AA is a no-op when `threshold == 0`.

## 5.2 Fuzzy Select (Magic Wand) — contiguous flood fill

`gimp_pickable_contiguous_region_by_seed(...)` (`find_contiguous_region`/`find_contiguous_segment`):

1. Sample the seed pixel at `(x,y)`.
2. **Scanline flood fill** with a segment queue (not naive 4-pixel recursion). `find_contiguous_segment` walks left
   and right along the row writing each pixel's `pixel_difference(seed, pixel)` into the mask until a pixel's `diff`
   yields `0.0`.
3. Each completed run pushes rows `y-1`, `y+1`. `diagonal_neighbors=false` → child span `[start, end)`
   (4-connectivity); `true` → `[start-1, end+1)` (8-connectivity). Only the set-difference vs the scanned parent is
   enqueued.
4. The mask stores the **antialiased `[0,1]` value** from §5.1 — the soft edge is baked into the flood fill.
   Comparison is **always against the original seed color** (seed-relative growing), never the running neighbor.

```ts
// src: Float32Array (interleaved, sRGB-encoded). mask: Float32Array(W*H), zero-init.
function fuzzySelect(
  src: Float32Array, W: number, H: number, ch: number,
  sx: number, sy: number, thr: number, antialias: boolean, diagonal: boolean,
  diff: (a: number /*idx*/, b: number /*idx*/) => number,   // returns max-abs-diff
): Float32Array {
  const mask = new Float32Array(W * H);
  const seen = new Uint8Array(W * H);
  const seedBase = (sy * W + sx) * ch;
  const sel = (d: number) =>
    antialias && thr > 0
      ? (d >= 1.5 * thr ? 0 : d <= thr ? 1 : 2 * (1.5 - d / thr))
      : (d > thr ? 0 : 1);

  const q: number[] = [sy * W + sx];
  while (q.length) {
    const p = q.pop()!;
    const y = (p / W) | 0, px = p - y * W;
    if (seen[p]) continue;
    let xl = px;                                  // scan left
    while (xl >= 0) {
      const i = y * W + xl;
      if (seen[i]) break;
      const v = sel(diff(seedBase, i * ch));
      if (v <= 0) break;
      mask[i] = v; seen[i] = 1; xl--;
    }
    xl++;
    let xr = px + 1;                              // scan right
    while (xr < W) {
      const i = y * W + xr;
      if (seen[i]) break;
      const v = sel(diff(seedBase, i * ch));
      if (v <= 0) break;
      mask[i] = v; seen[i] = 1; xr++;
    }
    xr--;
    const a = diagonal ? Math.max(0, xl - 1) : xl;
    const b = diagonal ? Math.min(W - 1, xr + 1) : xr;
    for (const ny of [y - 1, y + 1]) {
      if (ny < 0 || ny >= H) continue;
      for (let nx = a; nx <= b; nx++) {
        const ni = ny * W + nx;
        if (!seen[ni]) q.push(ni);
      }
    }
  }
  return mask;
}
```
Antialiased boundary pixels have `v>0` but are still terminal (the next pixel out is `0`), so they correctly halt
expansion.

## 5.3 Bucket Fill

Same metric/threshold. Two modes:
- **"Fill similar colors" (contiguous off):** `gimp_pickable_contiguous_region_by_color` — evaluate
  `pixel_difference(seed, pixel)` for **every** pixel in the ROI (no connectivity).
- **"Fill whole selection" / contiguous on:** identical seed flood fill as §5.2.

"Fill by" = the criterion enum. AA works identically. The fill composites color over the drawable using the mask as
opacity (straight-alpha compositing in the working space).

## 5.4 Select by Color

`gimp_pickable_contiguous_region_by_color(...)` — the "fill similar colors" path: every ROI pixel compared against a
**reference color** (not a seed *location*); `mask = sel(pixel_difference(refColor, pixel))`. Same metric,
threshold, criterion, AA; no connectivity constraint.

**Reference color vs. reference index (Creative Gates implementation note).** GIMP's signature takes a `GimpRGB color`, so
the reference is a *color*, and the seed *location* is only ever a convenience for the wand. `selectByColor` in
`src/tools/select/fuzzy.ts` therefore accepts either: a pixel index (the wand's non-contiguous mode reads the clicked
pixel) **or** an explicit `{ r, g, b, a }` reference in 8-bit sRGB (the `Select ▸ Color Range…` dialog passes a
swatch). Both forms feed the identical `pixel_difference` / `selectValue` path — nothing else about the metric,
threshold, criterion, `EPSILON`, or AA changes. Alpha of an explicit reference defaults to fully opaque, which is
what the `alpha` criterion compares against.

## 5.5 Feather

A **Gaussian blur of the selection mask** via `gimp_gegl_apply_feather` → `gegl:gaussian-blur`. Exact mapping:
```c
// the 3.5 factor is "completely magic" (matches legacy appearance)
gimp_gegl_apply_gaussian_blur(..., radius_x / 3.5, radius_y / 3.5, abyss_policy);
```
So **`σ = radius / 3.5`** per axis (gegl:gaussian-blur takes σ directly). `edge_lock=true` →
`GAUSSIAN_BLUR_ABYSS_CLAMP` (border selections stay solid); `false` → `ABYSS_NONE` (soften toward edge). Blur the
raw single-channel `[0,1]` coverage (it is not gamma-encoded color — just blur the coverage values), re-clamp `[0,1]`.
GLSL/CPU: separable Gaussian (§4.1) with σ = R/3.5, kernel radius ≈ ceil(3σ), clamp-to-edge iff edge_lock.

> **Fidelity caveat:** the `/3.5` factor is specific to GIMP ≥2.10's GEGL path; 2.8 used
> `std_dev = sqrt(-(r²)/(2·ln(1/255)))`. Match 2.10/3.0 with `σ = R/3.5`.

## 5.6 Grow / Shrink / Border

GIMP GEGL ops on the mask (`gimp:grow`, `gimp:shrink`, `gimp:border`):
- **Grow (dilate):** morphological **maximum** over a structuring element of radius (rx, ry) (ellipse/diamond).
- **Shrink (erode):** morphological **minimum**; `edge_lock` controls whether the canvas border counts as selected
  during erosion.
- **Border:** band around the edge, built from **grow + shrink + subtract** ≈ `clamp(grow(mask,r) − shrink(mask,r))`
  (width ~2r). `GimpChannelBorderStyle`: `HARD` (binary), `SMOOTH` (antialiased), `FEATHERED` (Gaussian-feathered,
  σ from radius per §5.5).

CPU: a separable horizontal-then-vertical 1-D max/min over the radius is an adequate approximation; exact GEGL uses
a true 2-D circular/diamond element.
Select > Modify uses an octagon for Grow and Shrink (`src/lib/selection/roundSelectionResize.ts`) and a per-pixel majority
for Smooth (`smoothSelection.ts`), both as Photoshop does; cut-out and Ask code keeps the square max/min.

## 5.7 Mask combination (Add / Subtract / Intersect / Replace)

From `gimp_gegl_mask_combine_buffer` (`mask` = existing, `add_on` = new), result re-clamped `[0,1]`:
```glsl
float combine(int op, float m, float a){
  float v = op==0 ? a            // REPLACE: overwrite
          : op==1 ? m + a        // ADD: clamped sum     (NOT max())
          : op==2 ? m - a        // SUBTRACT: clamped diff (NOT m*(1-a))
          :         min(m, a);   // INTERSECT
  return clamp(v, 0.0, 1.0);
}
```
> **Fidelity note:** ADD is **clamped addition** `min(m+a,1)`, not `max(m,a)`; SUBTRACT is **clamped difference**
> `max(m−a,0)`, not multiplicative `m*(1−a)`. For soft masks these differ — two 0.6 edges ADD to 1.0, not 0.6.

## 5.8 Marching ants (UI overlay)

Purely a UI rendering of the mask's iso-contour (not stored):
1. Trace the boundary where the mask crosses the **0.5** iso-line (`gimp_boundary_find`).
2. Render as a dashed polyline (alternating black/white, classic ~4px on / 4px off).
3. **Animate** by advancing the dash phase: `dashOffset = (dashOffset + speed) % dashPeriod`. In WebGL2/canvas use
   `setLineDash([4,4])` + per-frame `lineDashOffset`, or in a shader `mod(arcLength*scale - time, period)`.

For antialiased/feathered selections the ants still follow the 0.5 contour (the soft transition is not shown by the
ants, only applied when the mask is used).

## 5.9 Intelligent Scissors — livewire / magnetic lasso (`app/tools/gimpiscissorstool.c`)

GIMP's Intelligent Scissors is a **livewire**: the boundary between two user anchors is the *least-cost path* through
a per-pixel cost field that is cheap on strong edges and expensive on flat regions. Pinned from GIMP master
`app/tools/gimpiscissorstool.c` (2026-08-05).

### 5.9.1 The gradient map

> This heading is the *Intelligent Scissors gradient map*, not the editor’s
> colour operation. For the non-destructive **Gradient Map** adjustment, the
> implementation samples perceptual source luminance through the authored
> sRGB ramp, converts the sampled RGB once to linear working space, and writes
> `out.a = source.a × ramp.a`. Stop opacity is therefore real output coverage,
> never an undocumented RGB mix amount.

Two 8-bit planes per pixel, built once per region:

1. **Luminance** of the sRGB-encoded source (the same non-linear domain as §5.1 — edges are judged perceptually).
2. **Gaussian smooth** the luminance (σ ≈ 1) to suppress noise; separable, clamp-to-edge (§4.1).
3. **Sobel** (§4.3 kernels) → `gx`, `gy`.
4. `magnitude = hypot(gx, gy)`, normalized to `0..255` (see *contrast* below).
5. `direction` = the gradient **orientation**, i.e. `atan2(gy, gx) mod π`, quantized to `0..254`.
   **`255` is the reserved "undefined direction" sentinel** (zero gradient, or a pixel outside the region).

> **Orientation, not signed direction.** The LUT below is symmetric about a half turn: `dv[127][…]` must land on a
> gradient at exactly 90°. Creative Gates therefore maps `θ ∈ [0, π)` onto `0..254` with `i = round(θ / π · 254)`, so
> `i = 0 → 0°`, `i = 63 → 44.6°`, `i = 127 → 90°`, `i = 191 → 135.4°`. Reserving 255 keeps the sentinel unreachable
> from a real orientation.

### 5.9.2 Cost of one 8-connected link

Weights (GIMP constants): **`OMEGA_G = 0.8`** (gradient term), **`OMEGA_D = 0.2`** (direction term). GIMP's
scissors has **no** Laplacian zero-crossing term — it is a two-term cost, not the three-term cost of the original
Mortensen–Barrett paper.

**The gradient is inverted into a cost — a strong edge is cheap:**
```
grad_cost = 255 - magnitude          // 0 on the strongest edge, 255 on flat ground
```

Link geometry: the 8 neighbours collapse into **four link classes** (a link and its opposite share a class):

| class `k` | link offsets | ideal gradient orientation (edge ⟂ gradient) |
|---|---|---|
| 0 | `(0,±1)` vertical | 90° (`i = 127`) is the **worst**; 0° is free |
| 1 | `(±1,0)` horizontal | 0° is the worst; 90° (`i = 127`) is free |
| 2 | `(±1,±1)` "\" diagonal | 135° (`i = 191`) is free |
| 3 | `(±1,∓1)` "/" diagonal | 45° (`i = 63`) is free |

**Direction penalty LUT** `dv[256][4]` (higher = worse alignment between the local edge and the travel direction):
```
dv[i][0] = (127 - |127 - i|) * 2
dv[i][1] =        |127 - i|  * 2
dv[i][2] =        |191 - i|  * 2
dv[i][3] =        | 63 - i|  * 2
dv[255][k] = 255                     // undefined direction: flat max penalty, all four classes
```

**Link cost** from pixel `p` to 8-neighbour `q` in class `k`, with `dir1 = direction[p]`, `dir2 = direction[q]`:
```
base = cardinal ? grad_cost(q)
                : floor(grad_cost(q) * sqrt(2))          // diagonal steps pay for their extra length
cost = base * OMEGA_G + (dv[dir1][k] + dv[dir2][k]) * OMEGA_D
```
`grad_cost` is read at the **entered** pixel `q` (the cost of arriving), while the direction term reads both
endpoints, so a link is penalized when *either* end's edge orientation disagrees with the direction of travel.
Costs are non-negative, which is what makes Dijkstra admissible.

### 5.9.3 Shortest path

Single-source **Dijkstra** wavefront from the seed anchor over the region; the live boundary to the cursor is a
**backtrace** of parent links from the cursor pixel. GIMP packs the wavefront into one 32-bit plane as
`(cum_cost << 8) | link`, capping cumulative cost at 24 bits.

> **Representation difference (Creative Gates).** We keep the two fields apart — a `Float32Array` of cumulative cost plus an
> `Int8Array` of the incoming link index (`-1` at the seed) — and drive the frontier with a **typed-array binary
> heap** (`Int32Array` node slots + `Float32Array` keys, no per-pop allocation). This removes GIMP's 24-bit cost cap
> and its packing/unpacking arithmetic, and is exactly equivalent otherwise: same costs, same admissible order. Ties
> are broken by insertion order, which makes the traced path deterministic for a given cost map.

### 5.9.4 Windowing (Creative Gates implementation note)

A full-document Dijkstra per pointer move is not viable (the wand's measured precedent: 589.7 ms cold at 4000×3000
for a *cheaper* op). Creative Gates bounds every livewire computation to a **region of interest**:

- The ROI is the bounding box of `(last committed anchor, cursor)` padded by **64 px** and clamped to the document.
- The cost map **and** the Dijkstra field are built once per ROI, from the seed = last anchor.
- Each pointer move only **backtraces** inside the existing field — `O(path length)`, no re-solve.
- The ROI is rebuilt when a new anchor lands, or when the cursor leaves the current ROI (checked against the ROI
  rect, so a cursor circling inside a big ROI never triggers a rebuild).
- A cursor outside the document, or a ROI whose seed/target degenerates, yields a straight segment — the tool never
  blocks on pathfinding.

Because the ROI always contains both endpoints plus padding, the windowed path equals the full-document path whenever
the optimal path stays inside the window; the padding is what buys that in practice. This is an approximation by
construction and is documented as such rather than claimed exact.

### 5.9.5 Contrast, anchoring and commit

- **Contrast** (0–100 UI) scales magnitude normalization before inversion: `magnitude = clamp255(raw * gain)` with
  `gain = 2^((contrast - 50) / 25)`. Higher contrast makes weak edges register as edges; the default 50 is unity gain.
- A click sets an anchor. While the pointer follows an edge, anchors also drop by themselves (Creative Gates, not GIMP): one
  every 48 screen px along the live path, except in the last 24 px under the pointer, where the path still swings. They
  lie on the path, not on the pointer, so the boundary is the one already shown. Closing the boundary (double-click, click within 4 px of the first anchor, or Enter)
  appends the final anchor→first-anchor livewire segment and rasterizes the accumulated polyline.
- The committed boundary is **decimated** (Douglas–Peucker, tolerance 0.75 px) before `rasterizePolygon`. A raw
  livewire trace is one vertex per pixel — an ordinary anchor hop produces ~1 000 vertices — and the old per-pixel
  point-in-polygon fill was `O(W·H·N)`: **21.4 s** for a 116-vertex boundary on a 4000×3000 document. `rasterizePolygon`
  is now an even-odd **scanline** fill (`O(H·N + W·H)`, **133 ms** for the same case, bit-identical output), so
  decimation is no longer load-bearing for the commit — it still runs because it shrinks the stored boundary by ~9×
  at a 0.75 px tolerance, which is below the quantization of a pixel-stepping trace and therefore visually lossless.
- Feather and the Add/Subtract/Intersect combine mode then flow through the shared `applyFeatherRadius` /
  `applySelection` helpers — identical to marquee, lasso, and wand (§5.5, §5.7).

**Sources (Intelligent Scissors):** GIMP `app/tools/gimpiscissorstool.c` (`OMEGA_G`, `OMEGA_D`, `direction_value`,
`calculate_link`, `find_max_gradient`); Mortensen & Barrett, "Intelligent Scissors for Image Composition"
(SIGGRAPH 1995).

> **Cross-version (Selections):** 2.10/3.0 compare in perceptual sRGB; AA ramp `1.5 - max/thr`; feather `σ=radius/3.5`;
> ADD/SUBTRACT clamped sum/diff; LCH criteria + `diagonal_neighbors` (8-connectivity) are 2.10+. 2.8: 8-bit int
> pipeline, no LCH criteria, feather `σ=sqrt(-(r²)/(2·ln(1/255)))`.

**Sources (Selections):** GIMP `gimppickable-contiguous-region.cc` (+ `.h`), `gimp-gegl-apply-operation.c`,
`gimp-gegl-mask-combine.cc`; issue #1554; docs Fuzzy Select / Bucket Fill / Gaussian Blur.

---

# 6. Paint Engine, Gradient/Blend Tool & GEGL Pipeline Conventions

Sources: GIMP `app/paint/{gimppaintcore.c, gimppaintcore-loops.cc, gimpbrushcore.c}`, `app/core/gimpbrushgenerated.c`,
`gimpdrawable-bucket-fill.c`, `app/gegl/gimp-gegl-loops.cc`, `app/operations/gimpoperationgradient.c`,
`app/operations/layer-modes/gimpoperationlayermode.c`; GEGL ops reference; babl color-management docs; GIMP 3.0 docs.

## 6.0 GEGL / babl conventions

- **Graph model.** GEGL is a lazy DAG of nodes (operations) over tiled `GeglBuffer`s. For a WebGL2 editor you don't
  need the graph, but you must respect each op's **format contract** (babl inserts conversions automatically). babl
  format notation and premultiplication are covered in the global conventions.
- **Composite space vs blend space** (reused from §1): each layer-mode op carries an independently selectable
  **blend_space** (`RGB_LINEAR`/`RGB_PERCEPTUAL`/`LAB`) and **composite_space** (almost always `RGB_LINEAR`
  premultiplied). `gimp_layer_mode_get_format()` picks the babl format; the inner loop converts `composite→blend`
  only when they differ. Default (non-legacy) modes blend in **linear**; legacy modes blend in **perceptual** — expose
  a per-mode `legacy` flag.

## 6.1 Brush stroke: dab stamping & spacing

The tool delivers sparse pointer samples; the paint core synthesizes dense dabs between them
(`gimp_paint_core_interpolate` → `gimp_brush_core_interpolate`).

**Spacing → pitch.** `core->spacing = Spacing% / 100` (default 10% ⇒ 0.1). Pitch is a fraction of the brush's
*footprint along the stroke direction* (brush-normalized space, projected onto the scaled/rotated/aspect-warped
brush axes), not fixed pixels:
```text
delta      = cur - last                       // pointer move, image px
dist       = 0.5 * sqrt( (delta·ax/|ax|²)² + (delta·ay/|ay|²)² )   // brush units
dt         = spacing / dist                    // param step per dab
num_points = floor( (1 - t0) / dt ) + 1        // dabs this segment
```
A running fractional remainder (`core->distance`, carried via `t0`) keeps **even pitch across the whole stroke**.

**Per-dab interpolation.** `t = t0 + n*dt` (position, linear between samples); `p = n/num_points` (dynamics):
```text
coords.x        = last.x + t * delta.x
coords.y        = last.y + t * delta.y
coords.pressure = last.pressure + p * (cur.pressure - last.pressure)   // tilt/wheel similar
```
**GPU guidance:** do this on CPU/TS (branchy, stateful) — emit a list of dab transforms `{cx, cy, scale, angle,
hardness, flow}` per pointer-move, carrying the fractional `t0` in stroke state; stamp on the GPU.

## 6.2 Hardness falloff (generated soft brush)

From `gimpbrushgenerated.c`. Hardness → exponent; distance `d` (after aspect/spike/shape warping) → profile:
```glsl
// exponent = (1 - hardness < 4e-7) ? 1e6 : 0.4 / (1.0 - hardness)
float gauss(float f){                 // f in [0,1]
    if (f < 0.5) return 1.0 - 2.0*f*f;
    float g = 1.0 - f;
    return 2.0*g*g;
}
float brush_value(float d, float radius, float exponent){
    if (d >= radius + 1.0) return 0.0;          // hard zero past edge+1px
    float f = pow(d / radius, exponent);
    return gauss(clamp(f, 0.0, 1.0));
}
// shape: circle d=length(p); square d=max(|p.x|,|p.y|); diamond d=|p.x|+|p.y|
```
`hardness=1.0` → exponent ≈ 1e6 → near step (1-px AA from the `+1` edge); `hardness→0` → exponent → 0.4 → broad bell.
Aspect scales `p.y`, angle rotates `p`, spikes>2 fold the angle into a wedge.

> **Caveat:** this is the *parametric* (generated) brush. Raster `.gbr`/`.gih` brushes are sampled masks (bilinearly
> resampled when scaled, no analytic falloff).

## 6.3 Flow vs Opacity, CONSTANT vs INCREMENTAL

GIMP separates **paint_opacity** (per-dab strength, driven by *Flow*) from **image_opacity** (the *Opacity* slider,
applied once when the accumulated stroke is blitted). Two modes (`gimp_paint_core_paste`):

**GIMP_PAINT_CONSTANT (default Paintbrush).** A stroke-lifetime `canvas_buffer` (coverage, init 0) accumulates a
ceiling. Per dab, merged via `gimp_gegl_combine_mask_weird`:
```text
// non-stipple (ordinary brush): coverage cannot exceed paint_opacity ceiling
if (paint_opacity > canvas[i])
    canvas[i] += (paint_opacity - canvas[i]) * mask[i] * paint_opacity;

// stipple==TRUE (airbrush): unbounded build-up toward 1
canvas[i] += (1.0 - canvas[i]) * mask[i] * paint_opacity;
```
The *accumulated* `canvas_buffer` is then composited with `image_opacity` as the outer envelope — overlapping dabs
within one stroke level off at Flow, the whole stroke capped at Opacity, so back-and-forth painting doesn't darken
indefinitely.

**GIMP_PAINT_INCREMENTAL.** No ceiling — each dab composites straight with `paint_opacity`, so overlaps accumulate
toward full opacity (real marker/airbrush build-up).

**Airbrush** = CONSTANT + stipple branch + a timer that re-stamps while held (rate/pressure → extra paint_opacity).

**GPU recipe (CONSTANT):**
1. Render each dab's coverage (§6.2 falloff) into a stroke-coverage texture (R8/R16F, cleared at stroke start).
2. Accumulate via read-modify-write (ping-pong): `cov += (flow - cov)*mask*flow` (ordinary) or
   `cov += (1-cov)*mask*flow` (airbrush). `GL_MAX` approximates the ordinary ceiling only when `flow=1`.
3. Composite `color.rgb` with alpha `= cov * image_opacity` over the layer in premultiplied-linear src-over.

**Where our brush departs from GIMP.** Below Flow 100% the ceiling is soft: the first dab lays the flow, then
overlapping dabs keep adding `(1-cov)*mask*b`, so scrubbing in one stroke builds toward Opacity.
`b = 1-(1-flow)^(spacing/2)` makes a pass worth the same at any spacing (`coverageAfterDab` in
`src/tools/paint/brush.ts`, mirrored in the sequential dab shader in `src/engine/gpuPaint.ts`).

## 6.4 Pencil vs Paintbrush vs Eraser

- **Pencil** forces a **hard threshold** on the brush mask (binarized, `hardness` ignored, aliased); CONSTANT by default.
- **Paintbrush** uses the full AA falloff (§6.2).
- **Eraser** reuses the paint core but composites with `GIMP_LAYER_MODE_ERASE`: on a layer with alpha it **subtracts
  coverage from alpha**; without alpha it paints the background color. "Anti-erase" restores alpha. Coverage/opacity/
  flow/hardness machinery is identical; only the final layer-mode differs.
```glsl
// erase on RGBA (straight alpha), coverage c = cov*image_opacity:
out.a   = dst.a * (1.0 - c);
out.rgb = dst.rgb;            // premultiplied form: out.rgba = dst.rgba*(1-c)
```

## 6.5 Bucket fill (paint-engine view)

`gimp_drawable_bucket_fill`. **Fill whole selection** (flat) or **Fill similar colors** (flood via
`gimp_pickable_contiguous_region_by_seed`, criteria/threshold/AA per §5). **Sample-merged** seeds from the composited
projection. **Line-art fill (2.10+)** (`gimp_pickable_contiguous_region_by_line_art`) detects strokes, closes small
gaps, fills the enclosed region, feathers + optionally grows the stroke so fills tuck under inked lines (cel/comic
coloring; not a plain threshold flood). Flood fill is a CPU/scanline (or compute) algorithm — not a plain fragment
shader.

## 6.6 Gradient / Blend tool (`gimpoperationgradient.c`)

A pixel maps to a scalar `rat`, optionally offset/repeated/dithered, then interpolated in the chosen blend space.
`vec = end - start`, `dist = |vec|`, `p` = pixel, `s` = start.

**Shape → factor `rat`:**
```text
LINEAR:              rat = dot(p - s, vec) / (dist*dist)            // projection along axis
BILINEAR:            rat = |linear factor|, folded (mirror) about start
RADIAL:              rat = length(p - s) / dist
SQUARE:              rat = max(|dx|, |dy|) / dist                   // Chebyshev
CONICAL_SYMMETRIC:   a = angle((p-s), vec);  rat = acos(cos a)/PI   // 0 at axis both sides
CONICAL_ASYMMETRIC:  ang = atan2(...) - atan2(vec); if(ang<0) ang+=2PI; rat = ang/(2PI)
SPIRAL (CW/CCW):     rat = frac( ang/(2PI) + length(p-s)/dist )
SHAPEBURST (angular/spherical/dimpled): rat = distance-transform field, then identity / sin / cos
```

**Offset / repeat / reverse (on `rat` before lookup):**
```text
offset01 = offset / 100;
rat = (rat - offset01) / (1 - offset01);        // most shapes; conical uses pow(rat, offset/10+1)
NONE:        outside [0,1] -> transparent/black (or clamp)
SAWTOOTH:    rat = rat - floor(rat)
TRIANGULAR:  k = floor(rat); rat = rat - k; if (k & 1) rat = 1 - rat
TRUNCATE:    outside [0,1] -> transparent
reverse:     rat = 1 - rat
```

**Color interpolation space (fidelity-critical), `blend_color_space`:**
- `GIMP_GRADIENT_BLEND_RGB_PERCEPTUAL` (**default 2.10/3.0**) — interpolate in gamma-encoded `R'G'B'A`.
- `GIMP_GRADIENT_BLEND_RGB_LINEAR` — interpolate in linear-light `RGBA`.
- `GIMP_GRADIENT_BLEND_CIE_LAB` — interpolate in CIE Lab (perceptually even).

`gimp_gradient_get_color_at(...)` does per-segment interpolation; each segment also has its own blend function
(linear/curved/sine/sphere-inc/dec) and per-segment HSV-vs-RGB coloring.

**Dithering** (post-lookup): per channel add ≈ ±1/512 LSB white noise to break banding:
```text
noise   = (rand_byte / 256.0 / 256.0) - (0.5 / 256.0)
out.rgb = clamp(color.rgb + noise_per_channel, 0, 1)   // grayscale gradient -> same noise all channels
```
(GIMP draws bytes from a `GRand`; reproduce with a hash/PRNG of pixel coords.)

**Supersampling** is adaptive (`gimp_adaptive_supersample_area`); on GPU just evaluate the analytic factor per
fragment (optionally manual SSAA) — don't replicate adaptive subdivision.

**GPU guidance:** bake the gradient into a 256–1024px **1-D LUT** *in the chosen blend space* (precompute stops in
linear/perceptual/Lab on CPU, store as linear-light RGBA). Per fragment: compute `rat`, apply offset/repeat/reverse,
`texture(lut, rat)`, add dither, output premultiplied-linear.

> **Fidelity caveat:** GIMP 2.8 always interpolated gradients in perceptual sRGB; the linear/Lab options and explicit
> `blend_color_space` arrived with the 2.10 GEGL port. Pick the right default (perceptual) or strokes won't match.

## 6.7 Dodge / Burn (`gimp_gegl_dodgeburn`)

GIMP applies Dodge/Burn to non-linear, perceptual `R'G'B'` values. Let `v` be one encoded channel in `[0,1]` and
`e = exposure / 100`, where the UI exposure is `[-100,100]`. Dodge uses positive `e`; Burn is the same operation
with a negated exposure. Alpha is copied unchanged and the result is clamped to `[0,1]`.

```text
HIGHLIGHTS:
    factor = 1 + e * 0.333333
    v'     = v * factor

MIDTONES:
    factor = e < 0 ? 1 - e * 0.333333 : 1 / (1 + e)
    v'     = odd_powf(v, factor)

SHADOWS, e >= 0:
    factor = 0.333333 * e
    v'     = factor + v - factor * v

SHADOWS, e < 0:
    factor = -0.333333 * e
    v'     = v < factor ? 0 : (v - factor) / (1 - factor)
```

`odd_powf` is GIMP's sign-preserving power helper. Inputs here are clamped non-negative values, so ordinary
`pow(v, factor)` is equivalent. At `e = 0`, every branch is the identity. The shadows divisor cannot be zero for
the admitted `e ∈ [-1,1]`: its minimum is `1 - 0.333333`. Source: GIMP master (consulted 2026-08-05),
`app/gegl/gimp-gegl-loops.cc`, `gimp_gegl_dodgeburn()`.

Creative Gates evaluates this transform in the GPU coverage pass, in the drawable's native texture precision. The
stroke-start drawable is restored before the accumulated coverage is reapplied, so overlapping dabs in one stroke
blend once from the original value rather than compounding.

## 6.8 Sponge (Creative Gates extension)

GIMP has no Sponge paint tool. This extension uses the same perceptual RGB↔HSL primitives as this repository's
Hue-Saturation operation (§3.1–3.2). Convert the non-linear `R'G'B'` pixel to HSL, change saturation only, convert
back, and preserve alpha, hue, and lightness:

```text
r = rate / 100                                      // UI rate [0,100], r in [0,1]
SATURATE:   S' = clamp01(S * (1 + 0.333333 * r))
DESATURATE: S' = S * (1 - 0.333333 * r)
```

At `r = 0` the operation is the identity. Achromatic pixels (`S = 0`) remain achromatic; the HSL hue convention at
that degenerate point therefore cannot affect the result. Creative Gates evaluates the transform in the GPU coverage
pass at native texture precision and, like Dodge/Burn, reapplies accumulated stroke coverage to the restored
stroke-start drawable (non-compounding within one stroke).

## 6.9 Blur / Sharpen paint (`gimpconvolve.c`)

GIMP's Convolve paint core uses a normalized 3×3 kernel with a center weight of 64 down to 0.25 (Blur) or -512 up to
-64 (Sharpen). Creative Gates does not: at the default rate that kernel moves a 10 MP photo by about 2 levels of 255, and
even at 100% it is less than one pixel wide. It keeps GIMP's stroke rules and uses a gaussian whose width follows the
photo's long side `L` (in drawable pixels). For UI `rate ∈ [0,100]`:

```text
strength = min(rate / 50, 2) ^ 1.3

BLUR:    sigma = min(16, strength * max(1.2, L / 1800)),  gain = 1
SHARPEN: sigma = clamp(L / 3000, 1, 4),                   gain = -0.8 * strength

result = self + gain * (gaussian(sigma, radius = ceil(3 * sigma)) - self)
```

Rate 0 is the identity. The gaussian runs as two passes, across and then down, on sRGB-encoded RGB; sample coordinates
clamp at drawable edges. Each tap counts by its alpha and gives the rest of its weight to the pixel's own color, so color
stored under transparency never shows, and alpha is copied unchanged. The kernel is evaluated from a pristine
stroke-start snapshot, then mixed with that same snapshot by accumulated brush coverage: overlapping dabs in one stroke
do not compound, and a second stroke blurs further. The GPU pass and the 8-bit CPU fallback (`convolve.ts`) do the same
arithmetic.

Source: GIMP master (consulted 2026-08-05), `app/paint/gimpconvolve.c`, for the stroke rules and the replaced matrix.

## 6.10 Smudge paint (`gimpsmudge.c`)

Smudge is iterative and is the exception to the replace-canvas rule. For each dab, `I` is the current evolving
canvas beneath the dab and `Accum` is a persistent per-stroke pickup buffer:

```text
r     = rate / 100                                  // UI rate [0,100], r in [0,1]
Accum = r * Accum + (1 - r) * I
Paint = Accum
out   = mix(I, Paint, dabCoverage)
```

Initialize `Accum` from the pixels under the first dab. Each later dab consumes the output left by earlier dabs;
the drawable is never restored between pointer moves. At `r = 0`, Accum immediately becomes the current canvas;
at `r = 1`, the initially picked-up pixels persist. Zero coverage leaves the canvas unchanged. V1 implements
GIMP's `flow = 0` case only (no mixing with the foreground brush color) and does not implement GIMP's no-erasing
option. It works through an evolving 8-bit sRGB CPU buffer and preserves the sampled alpha through the same
coverage interpolation.

Up to Spacing 25% dabs land at most 2% of the size apart, at the same `r`: the pickup slips back by `1 - r` of each
gap, so the drag length does not change. GIMP stamps once per pitch, which repeats any finer detail like beads.

Source: GIMP master (consulted 2026-08-05), `app/paint/gimpsmudge.c`, accumulator update and paint-buffer blend.

**Sources (Paint/Gradient):** GIMP `app/paint`, `app/core`, `app/gegl`, `app/operations`; GEGL operations reference;
babl color management; GIMP 3.0 Gradient tool docs.

---

# 7. Lens & Geometric Corrections

Sections 1–6 cover per-pixel and neighbourhood operations that leave geometry alone. This section
covers the first **geometric** correction: a backward coordinate remap that undoes (or applies) the
radial distortion a real lens imprints on a frame.

## 7.0 Corrective vs. creative (naming, and why both exist)

Creative Gates ships two radially-distorting ops and they are deliberately different products:

| | `lens-distortion` ("Lens Distortion") | `lens-correction` ("Lens Correction") |
|---|---|---|
| Intent | creative warp | photographic correction |
| Coordinate space | normalized UV, aspect-compensated | **pixel** coordinates, GEGL's `norm` |
| Params | `main`, `edge`, `zoom` in −1..1 | GEGL's six in −100..100 + two CA |
| Optical centre | fixed at the frame centre | movable (`x_shift` / `y_shift`) |
| Vignette | none | `brighten` (correct or apply fall-off) |
| Chromatic aberration | none | per-channel `ca_red` / `ca_blue` |

The creative op is a hand-tuned polynomial with no GEGL ancestry; it is **not** a faithful port and
is left untouched. Everything below describes only `lens-correction`.

## 7.1 Lens Correction (`gegl:lens-distortion`)

Source: GEGL master (consulted 2026-08-05), `operations/common-gpl3+/lens-distortion.c`, itself the
port of GIMP's `plug-ins/common/lens-distortion.c`. Working domain: **linear-light RGBA**, straight
(non-premultiplied) alpha, matching every other pass in `engine/ops/executor.ts`.

**Parameters.** Six GEGL parameters, all in `−100..100` with default `0`, plus the two Creative Gates
chromatic-aberration parameters of §7.2:

| Param | Meaning |
|---|---|
| `main` | quadratic (r²) distortion term — the barrel / pincushion control |
| `edge` | quartic (r⁴) term — corner-weighted residual after `main` |
| `zoom` | rescale about the optical centre, to crop the black corners a correction opens up |
| `x_shift` | optical-centre offset along x, as a percentage of width |
| `y_shift` | optical-centre offset along y, as a percentage of height |
| `brighten` | radial brightness correction (vignette removal at negative values) |

**Derived constants** (computed once per pass, `width`/`height` in pixels):

```
norm            = 4 / (width² + height²)
centre_x        = width  * (100 + x_shift) / 200
centre_y        = height * (100 + y_shift) / 200
mult_sq         = main / 200
mult_qd         = edge / 200
rescale         = 2^(-zoom / 100)
brighten_factor = -brighten / 10
```

`norm` normalizes the squared radius so that `r2 = 1` at half the frame diagonal — this is what makes
`main`/`edge` resolution-independent, and it is why the remap runs in **pixel** coordinates rather
than UV.

**Backward remap.** For each *destination* pixel centre `(x, y)` in pixel coordinates, find the
source coordinate to sample (this is `lens_get_source_coord()` in GEGL):

```
ox    = x - centre_x
oy    = y - centre_y
r2    = (ox² + oy²) * norm
mag   = r2 * mult_sq + r2² * mult_qd
rm    = rescale * (1 + mag)
src_x = centre_x + rm * ox
src_y = centre_y + rm * oy
```

Mind the direction, because it inverts twice. This is a *backward* map, so `main > 0` reads the
source at a **larger** radius than the destination, which pulls content **inward** — a pincushion
effect on the output, and therefore the setting that **corrects barrel** distortion (the bulging
edges of a wide-angle lens). `main < 0` does the reverse: it corrects **pincushion**. `edge` applies
the same sign of correction weighted towards the corners, for the residual `main` alone cannot fit.
`zoom > 0` samples closer to the centre, i.e. it magnifies — which is how the transparent corners a
correction opens up are cropped away.

**Vignette term (`brighten`).** GEGL scales the interpolated pixel by `1 + mag * brighten_factor`,
where `mag` is the *same* magnitude the remap computed at that pixel — so the correction is radial
and free. That multiplier is defined against GIMP's 8-bit, sRGB-encoded pipeline, while this pass
runs in linear-light (§ Global conventions), so the equivalent linear-light factor is the perceptual
factor raised to the sRGB TRC exponent:

```
b       = max(0, 1 + mag * brighten_factor)
RGB    *= b^2.4          # linear-light; alpha untouched
```

The exponent is 2.4 — the sRGB transfer function's exponent, not a tunable. When `brighten = 0`,
`brighten_factor = 0`, `b = 1`, and the term must be **skipped entirely** rather than computed, so
the default op is a pure resample.

## 7.2 Per-channel chromatic-aberration correction (Creative Gates extension)

**This is a Creative Gates extension, not GEGL.** GEGL's `lens-distortion` has no chromatic-aberration
parameter; lateral CA is a lens defect that appears as a tiny per-channel difference in radial
magnification, so it is corrected by evaluating §7.1's remap three times with a per-channel
quadratic term:

```
mult_sq_red   = (main + ca_red)  / 200
mult_sq_green =  main            / 200          # green is the reference channel
mult_sq_blue  = (main + ca_blue) / 200
```

`ca_red`, `ca_blue` ∈ `−10..10`, default `0`. Every other constant (`mult_qd`, `rescale`, `norm`,
the centre) is shared, so the three evaluations differ only in the r² coefficient — a pure
differential radial scale, which is exactly the shape of lateral CA. The output pixel is:

```
R = red_sample.r    from the red   remap, brightened by its own mag
G = green_sample.g  from the green remap, brightened by its own mag
B = blue_sample.b   from the blue  remap, brightened by its own mag
A = green_sample.a                                  # alpha follows the reference channel
```

Alpha follows **green** because green is the unshifted reference evaluation; taking alpha from a
CA-shifted channel would move the frame's edge by the CA amount. With `ca_red = ca_blue = 0` all
three evaluations collapse to the identical remap and the op is exactly §7.1.

## 7.3 Sampling and edge policy

- **Sampling** is bilinear, from the same `sampleBilinear()` helper every Distort op uses.
- **Out-of-bounds source coordinates produce transparent black** (`vec4(0)`), not a clamped edge
  pixel and not a mirrored one. This matches the existing Distort family (`twirl`, `pinch`,
  `lens-distortion` and `polar-coords` return `vec4(0.0)` outside `0..1` UV, as do `ripple` and
  `waves` nodes without the hidden `mirroredFrame: 1`; new ones mirror the picture there), so
  the corners a barrel correction opens up read as transparency the user can crop or `zoom` away.
- The op is a single fragment pass; it never allocates per pixel on the CPU.

## 7.4 Fidelity caveats (Lens correction)

- **Interpolation.** GEGL resamples with a 4×4 Catmull-Rom cubic (`lens_cubic_interpolate`); this
  port uses bilinear. The deviation is deliberate and consistent — every Distort op in this repo
  samples bilinearly — and is visible only as slightly softer detail at large magnifications.
- **Abyss policy.** GEGL pads the source buffer with a pseudo-mirror before interpolating; this port
  returns transparent black instead, matching the repo-wide Distort edge policy above.
- **Brighten domain.** GEGL multiplies in its own working format; this port multiplies in
  linear-light with the `^2.4` conversion of §7.1. Values agree at `brighten = 0` exactly.
- **Alpha.** GEGL interpolates all four bands per channel-remap. This port takes RGB from the three
  per-channel remaps and alpha from the green remap only (§7.2).

---

# 8. Multi-Image Operations

Sections 1–7 all consume a single source image. This section covers the first operations that
consume **N images at once** and emit one: the two canonical photographic merges. Both are CPU
algorithms over document-space 8-bit sRGB buffers, both share one Laplacian-pyramid blend, and both
are deterministic.

## 8.0 Conventions for this section

- **Domain.** Unlike the GPU passes, these run in the **gamma domain**: channel values are the
  sRGB-encoded bytes of a composite readback, mapped to `0..1` by `/255`. Both algorithms are
  defined in the literature over display-referred values, and the well-exposedness term in
  particular is meaningless in linear light because it is centred on mid-*grey*, not mid-luminance.
- **Inputs.** `N` images, `2 ≤ N ≤ 8`, all exactly document-sized and pixel-aligned. Each is one
  source layer rendered alone in document space, so its offset, rotation, mask, and effect stack are
  already baked in.
- **Alignment.** The inputs are assumed to be **already aligned**. Neither algorithm registers,
  warps, or de-ghosts; a hand-held bracket that was not stabilised will ghost.
- **Grayscale.** Where a scalar image is needed, it is Rec. 709 luma of the gamma-domain values:
  `gray = 0.2126·R + 0.7152·G + 0.0722·B`.
- **Determinism.** Fixed kernels, fixed epsilons, fixed tie-breaks, no RNG, no parallel reduction
  order. The same inputs always produce byte-identical output.

## 8.1 Exposure fusion (Mertens–Kautz–Van Reeth, 2007)

Reference: Mertens, Kautz & Van Reeth, *"Exposure Fusion"*, Pacific Graphics 2007. Exposure fusion
skips the HDR detour entirely: rather than recovering a radiance map and tone-mapping it back down,
it blends the bracket directly in the display domain, weighting each pixel of each exposure by how
*good* that pixel looks.

**Per-image quality measures**, evaluated per pixel `p` of image `k` with `R,G,B ∈ 0..1`:

```
contrast          C = |laplacian3x3(gray)|          kernel [[0,1,0],[1,-4,1],[0,1,0]]
saturation        S = stddev(R, G, B)
                    = sqrt( ((R-μ)² + (G-μ)² + (B-μ)²) / 3 ),  μ = (R+G+B)/3
well-exposedness  E = exp( -((R-0.5)² + (G-0.5)² + (B-0.5)²) / (2·σ²) ),  σ = 0.2
```

`C` favours the exposure that resolves local detail, `S` the one that has not desaturated into
clipping, and `E` the one whose channels sit near mid-grey — `E` is the product of the paper's three
per-channel Gaussians, which collapses to the single exponential above.

**Weight** (the paper's exponents `w_C = w_S = w_E = 1`, fixed in v1) and normalization across the
stack:

```
w_k = (C + ε) · (S + ε) · (E + ε) · A_k ,   ε = 1e-12
Σ   = Σ_k w_k
Ŵ_k = w_k / Σ           if Σ > 0
Ŵ_k = 0 for all k       if Σ = 0    → the output pixel is fully transparent
```

`ε` keeps a pixel that scores zero on one measure from annihilating the whole product, and
guarantees a non-zero total for any opaque input. `A_k` is §8.4's alpha rule.

**Fusion.** Averaging with `Ŵ` directly produces seams and halos, because the weights vary faster
than the image content in places. The paper's fix is to do the blend once per spatial frequency
band: blend the Laplacian pyramid of each image using the *Gaussian* pyramid of its weight map, then
collapse (§8.3).

## 8.2 Focus stacking

Focus stacking answers the opposite question from a focus bracket: not "which exposure is best
exposed here" but "which frame is *in focus* here".

**Per-image sharpness**, per pixel of image `k`:

```
blur  = gaussian(gray, σ = 2)                       separable, radius = ceil(3σ) = 6
M     = | laplacian3x3(blur) |                      same kernel as §8.1
```

The Gaussian pre-blur is what makes this a Laplacian-of-Gaussian rather than a raw Laplacian: it
suppresses sensor noise, which is otherwise indistinguishable from fine detail and would let the
noisiest frame win everywhere.

**Winner-take-all decision map**, then smoothing:

```
k*    = argmax_k M_k        over the images with A_k > 0; ties → lowest k
w_k   = 1 if k = k*, else 0
w_k  ← gaussian(w_k, σ = 4)                          per image, independently
w_k  ← w_k · A_k                                     §8.4, re-applied after smoothing
Ŵ_k   = w_k / Σ_j w_j       if Σ_j w_j > 0, else 0
```

The raw decision map is binary and therefore noisy at the pixel level; the σ = 4 Gaussian turns it
into a soft selection so the pyramid blend has smooth weights to work with. Ties break to the lowest
image index so a synthetic or flat-region tie is deterministic rather than dependent on iteration
order.

**Blending** is then *exactly* §8.3 — the same code path as exposure fusion, differing only in how
`Ŵ` was produced.

## 8.3 Laplacian-pyramid blend (shared by §8.1 and §8.2)

Reference: Burt & Adelson, *"A Multiresolution Spline With Application to Image Mosaics"* (1983).

```
kernel  = [1, 4, 6, 4, 1] / 16                       separable 5-tap, replicate-edge
depth   = clamp( floor(log2(min(width, height))) - 1, 1, 8 )
```

- `reduce(I)` — separable 5-tap blur, then drop every other sample. Dimensions go
  `ceil(w / 2) × ceil(h / 2)`, floored at 1.
- `expand(I, w, h)` — bilinear upsample to `w × h`. (Burt & Adelson's zero-insert-then-blur expand
  and a bilinear expand differ only below the blend's noise floor here, and bilinear is what the
  collapse of a smoothly-varying residual needs.)
- Gaussian pyramid `G_0 = I`, `G_{l+1} = reduce(G_l)`, for `l < depth`.
- Laplacian pyramid `L_l = G_l − expand(G_{l+1}, size(G_l))` for `l < depth − 1`, and
  `L_{depth-1} = G_{depth-1}` (the residual, kept in full so the collapse is exact).

Blend and collapse, per colour channel, over the `N` images:

```
Blend_l = Σ_k  G_l(Ŵ_k) · L_l(I_k)                   for every level l
Out     = Blend_{depth-1}
Out     = Blend_{l} + expand(Out, size(Blend_l))      for l = depth-2 … 0
```

**Round-trip identity.** With `N = 1` and `Ŵ_0 ≡ 1`, `collapse(build(I)) = I` to within float error;
this is the property the unit tests pin, because it is what proves `reduce`/`expand`/residual
handling are mutually consistent.

Intermediates are `Float32Array` planes; the final result is clamped to `0..1` and quantized back to
8-bit sRGB bytes.

## 8.4 Alpha rule (Creative Gates)

The literature assumes fully-opaque inputs. Layers are not, so Creative Gates defines:

- **Alpha multiplies the weight.** A transparent pixel contributes nothing:
  `w_k ← w_k · A_k`, with `A_k ∈ 0..1` the input's straight alpha at that pixel. In focus stacking,
  images with `A_k = 0` are excluded from the `argmax` outright.
- **A fully-transparent column is transparent out.** If `Σ_k w_k = 0` at a pixel — every input
  transparent, or every quality measure zero on a transparent pixel — the output pixel is fully
  transparent (RGBA = 0) rather than an arbitrary average.
- **Output alpha is a flat weighted average**, `A_out = Σ_k Ŵ_k · A_k`, computed at full resolution
  and *not* pyramid-blended. Band-limiting an alpha edge would ring it; a straight weighted average
  keeps the matte crisp. With all inputs opaque, `A_out = 1` exactly.
- **RGB is blended straight (non-premultiplied)**, consistent with the layer model.

## 8.5 Fidelity caveats (Multi-image operations)

- **No registration.** Neither op aligns, scales, rotates, or de-ghosts its inputs (§8.0).
- **No de-ghosting.** Moving subjects in an exposure bracket produce a blended ghost, not a
  consistency-checked pick. The paper's optional consistency terms are not implemented.
- **Fixed exponents / parameters.** `w_C = w_S = w_E = 1`, `σ_E = 0.2`, `σ_LoG = 2`, `σ_decision = 4`
  and the pyramid depth cap are literature defaults, not exposed as UI parameters in v1.
- **Gamma-domain blend.** The blend is performed on sRGB-encoded values as the paper specifies, not
  in the linear-light domain the GPU compositor uses. This is intentional; it is also why the merge
  output is committed as a plain raster layer rather than as a node in the effect graph.
- **8-bit round trip.** Inputs come from an 8-bit sRGB composite readback and the result is written
  back as 8-bit, so the merge is not a 16-bit-float path even though the intermediates are float.

---

## Implementation priority & mapping

`Pass` column: **GPU** = fragment-shader pass; **CPU** = TypeScript or compute for branchy, stateful, or
topological work; **Hybrid** = CPU precomputation (LUT, coefficients, or dab list) plus GPU per-pixel work.
Priority: **P0** core/MVP, **P1** important, **P2** later. The location column is a placement guide, not a
current source-file inventory; confirm current paths before editing.

| Algorithm | Intended codebase location | Pass | Priority | Notes |
|---|---|---|---|---|
| `srgb_to_linear` / `linear_to_srgb` | engine/shaders (common GLSL include) + TS color util | GPU + CPU | **P0** | Foundation; exact babl constants. |
| RGB↔HSL / RGB↔HSV | engine/shaders (common) + TS color util | GPU + CPU | **P0** | Hexcone math on sRGB-encoded RGB. |
| RGB↔Lab, CIE-Y weights | engine/shaders + TS (profile-aware) | Hybrid | **P1** | Needed for LCh modes, Luminance, Lab gradients. |
| Layer blend modes (per-channel `f`) | engine/shaders `blend.frag` (dispatcher §1.6) | GPU | **P0** | Per-mode blend/composite space table is data-driven. |
| Layer compositing (UNION / CLIP_TO_BACKDROP) | engine/shaders `blend.frag` | GPU | **P0** | Straight-alpha math with explicit alpha weighting. |
| Component modes (HSV/HSL/LCh/Luminance) | engine/shaders `blend.frag` (or dedicated pass) | GPU | **P1** | Whole-pixel; LCh/Luminance may go CPU if Lab is awkward. |
| Dissolve | engine/shaders `blend.frag` | GPU | **P2** | Deterministic `hash(x,y)` vs effective alpha. |
| Legacy mode variants | engine/shaders (flag in dispatcher) | GPU | **P2** | Perceptual blend+composite, Overlay=Soft-light. |
| Curves | tools/curves (TS spline→LUT) + ops/curves shader | Hybrid | **P0** | CPU bakes 256-sample Bézier LUT; GPU does lerp lookup. |
| Levels | ops/levels shader | GPU | **P0** | Per-channel + master; TRC toggle. |
| Brightness-Contrast (GIMP tool form) | ops/brightness-contrast shader | GPU | **P0** | CPU precompute `slant`, `b`; perceptual. |
| Exposure | ops/exposure shader | GPU | **P1** | Linear-light; CPU precompute `gain`. |
| Shadows-Highlights | engine/shaders/ops/shadowsHighlights.ts + engine/ops/areaLightness.ts (saved nodes: existing Gaussian passes) | GPU | **P1** | GEGL Lab correction with default compression and color correction; alpha-weighted linear luminance mask that stops at strong edges; neutral source bypass. |
| Threshold | ops/threshold shader | GPU | **P1** | On perceptual luma Y'. |
| Invert (gamma) / Linear Invert | ops/invert shader | GPU | **P1** | Default = perceptual. |
| Desaturate (5 modes) | ops/desaturate shader | GPU | **P1** | Per-mode domain (linear vs perceptual). |
| Posterize | ops/posterize shader | GPU | **P2** | Perceptual `R~G~B~`. |
| Hue-Saturation | ops/hue-saturation shader | GPU | **P1** | HSL space; range/overlap loop; CPU passes float[7] arrays. |
| Color Balance | ops/color-balance shader | GPU | **P1** | Perceptual sRGB; HSL-lightness tone masks. |
| Gaussian Blur (direct FIR / large-σ pyramid) | engine/ops `executor.ts` + `gaussianPyramid.ts`; engine/shaders/ops `blur.ts` | GPU | **P0** | Linear premultiplied; CPU computes `HALF`; large σ uses downsample / residual FIR / bilinear upsample (§4.1). |
| Gaussian Blur (IIR) | — (optional GEGL reference) | CPU | **P2** | Serial per-row; not implemented in the GPU path; fidelity limits in §4.1. |
| Unsharp Mask | ops/unsharp (reuses blur + final pass) | GPU | **P1** | Linear premultiplied; threshold-gated. |
| Convolution sharpen (legacy 3×3) | ops/convolution | GPU | **P2** | Only for very-old-GIMP parity. |
| Noise RGB / HSV / Hurl | ops/noise shaders | GPU | **P2** | Hash/PRNG; HSV/Hurl in perceptual. |
| Pixelize | ops/pixelize shader | GPU | **P2** | Linear premultiplied block average. |
| Similarity metric (`pixel_difference`) | tools/select (TS) + optional shader | CPU | **P0** | Chebyshev on sRGB-encoded; drives select/bucket. |
| Fuzzy Select (flood fill) | tools/fuzzy-select (TS scanline queue) | CPU | **P0** | Connectivity → CPU; writes `[0,1]` mask. |
| Select by Color | tools/select-by-color (TS) | CPU | **P1** | Non-contiguous; GPU-able as a per-pixel pass. |
| Bucket Fill (+ line-art) | tools/bucket-fill (TS) + GPU composite | Hybrid | **P1** | Flood on CPU; line-art is P2. |
| Feather | ops feather → reuse `gblur.frag` | GPU | **P1** | σ = radius/3.5 on the mask. |
| Grow / Shrink / Border | ops/morphology shaders | GPU | **P2** | Separable max/min; border = grow−shrink. |
| Mask combine (Add/Sub/Intersect/Replace) | engine/selection (TS) or shader | GPU | **P1** | Clamped sum/diff, not max/min. |
| Marching ants | ui/overlay (canvas/WebGL, TS) | GPU/UI | **P1** | 0.5 iso-contour, animated dash phase. |
| Brush dab interpolation/spacing | tools/paint (TS stroke state) | CPU | **P1** | Emit dab transforms; carry fractional `t0`. |
| Brush hardness falloff | engine/shaders `dab.frag` | GPU | **P1** | Parametric profile; raster brushes = textures. |
| Flow/Opacity accumulation (CONSTANT) | engine/paint (ping-pong coverage tex) | GPU | **P1** | RMW ceiling; image_opacity outer envelope. |
| Pencil / Eraser variants | tools/paint + `blend.frag` | GPU | **P2** | Hard-threshold mask / ERASE layer mode. |
| Gradient/Blend tool | tools/gradient (TS LUT bake) + ops/gradient shader | Hybrid | **P1** | Shape factor on GPU; LUT in chosen blend space; dither. |
| Lens Correction (§7) | engine/shaders/ops/distort.ts `lens-correction` | GPU | **P1** | Backward remap in pixel space; three per-channel evaluations; brighten in linear-light. |
| 3D LUT (`.cube`) | engine/shaders/ops/color.ts `lut3dFragmentShader` | GPU | **P1** | Linear RGB domain normalization, highp shader trilinear interpolation over exact `TEXTURE_3D` texel fetches; alpha unchanged. |
| Exposure fusion (§8.1) | lib/exposureFusion.ts + lib/imagePyramid.ts | CPU | **P1** | 2–8 document-space reads; dynamic import only. |
| Focus stacking (§8.2) | lib/focusStack.ts + lib/imagePyramid.ts | CPU | **P1** | LoG sharpness → smoothed winner-take-all → the §8.3 blend. |
