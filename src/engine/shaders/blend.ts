/** The formulas a layer's blend mode and the brush's paint mode of the same name share; both work on sRGB-coded colour. */
const sharedBlendGLSL = `
float channel_overlay(float base, float layer) {
  return (base < 0.5) ? 2.0 * base * layer : 1.0 - 2.0 * (1.0 - layer) * (1.0 - base);
}

vec3 apply_hsv_value(vec3 base, vec3 layer) {
  float dest_v = max(max(base.r, base.g), base.b);
  float src_v = max(max(layer.r, layer.g), layer.b);
  return (abs(dest_v) > EPSILON) ? base * (src_v / dest_v) : vec3(src_v);
}

vec3 apply_hsl_color(vec3 base, vec3 layer) {
  float dest_l = (min(min(base.r, base.g), base.b) + max(max(base.r, base.g), base.b)) * 0.5;
  float src_l = (min(min(layer.r, layer.g), layer.b) + max(max(layer.r, layer.g), layer.b)) * 0.5;

  if (abs(src_l) <= EPSILON || abs(1.0 - src_l) <= EPSILON) {
    return vec3(dest_l);
  }

  bool dest_high = dest_l > 0.5;
  bool src_high = src_l > 0.5;
  dest_l = min(dest_l, 1.0 - dest_l);
  src_l = min(src_l, 1.0 - src_l);
  float ratio = dest_l / src_l;
  float offset = 0.0;

  if (dest_high) {
    offset += 1.0 - 2.0 * dest_l;
  }

  if (src_high) {
    offset += 2.0 * dest_l - ratio;
  }

  return layer * ratio + vec3(offset);
}
`;

/**
 * The pixel a stroke is laid over. With its transparent pixels locked a layer keeps every alpha, so the paint only turns
 * one colour into another: a half-clear edge pixel has to end in the colour an opaque one gets. Weighing by its alpha,
 * right while a stroke also fills the transparent part, would leave nearly plain paint there: a line round a cut-out.
 */
export const paintedUnderGLSL = `
uniform int uKeepAlpha;
vec4 paintedUnder(vec4 dst) {
  return uKeepAlpha == 1 && dst.a > 0.0 ? vec4(dst.rgb, 1.0) : dst;
}
`;

/**
 * A tool's color on a pixel whose layer has its transparent pixels locked: the pixel keeps its alpha, so the color moves by
 * the tool's own strength alone, and a clear pixel stays whole. Its own branch, so that a layer without the lock keeps the
 * bits `srcOver` gives it.
 */
export const paintedInsideGLSL = `
uniform int uKeepAlpha;
vec4 paintedInside(vec4 dst, vec4 src, float alpha) {
  return dst.a > 0.0 ? vec4(mix(dst.rgb, src.rgb, clamp(src.a * alpha, 0.0, 1.0)), dst.a) : dst;
}
`;

/**
 * What a stroke's colour becomes on the pixel under it. `uBlendMode` is `paintBlendModeIndex`; the host shader declares
 * it, EPSILON and the colour conversions. A mode blends only against the backdrop's opaque fraction: over the
 * transparent rest the paint lands unblended, so a faint edge does not become a solid black or white fringe.
 */
export const paintBlendGLSL = `${sharedBlendGLSL}
vec3 paintBlend(vec4 dst, vec4 src) {
  if (dst.a <= 1e-6 || uBlendMode == 0) return src.rgb;
  vec3 blended = src.rgb;
  if (uBlendMode == 1) blended = dst.rgb * src.rgb;
  else if (uBlendMode == 2) blended = 1.0 - (1.0 - dst.rgb) * (1.0 - src.rgb);
  else {
    vec3 base = linear_to_srgb(clamp(dst.rgb, 0.0, 1.0));
    vec3 paint = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
    if (uBlendMode == 3) blended = vec3(channel_overlay(base.r, paint.r), channel_overlay(base.g, paint.g), channel_overlay(base.b, paint.b));
    else if (uBlendMode == 4) blended = (1.0 - base) * base * paint + base * (1.0 - (1.0 - base) * (1.0 - paint));
    else if (uBlendMode == 5) blended = apply_hsl_color(base, paint);
    else blended = apply_hsv_value(base, paint);
    blended = srgb_to_linear(clamp(blended, 0.0, 1.0));
  }
  return mix(src.rgb, blended, clamp(dst.a, 0.0, 1.0));
}
`;

export const blendModeGLSL = `
const float EPSILON = 1e-6;
${sharedBlendGLSL}const float SAFE_DIV_MAX = 1e6;

float safe_div(float a, float b) {
  if (abs(a) <= EPSILON) {
    return 0.0;
  }

  return clamp(a / b, -SAFE_DIV_MAX, SAFE_DIV_MAX);
}

vec3 safe_div(vec3 a, vec3 b) {
  return vec3(
    safe_div(a.r, b.r),
    safe_div(a.g, b.g),
    safe_div(a.b, b.b)
  );
}

// GIMP's color-erase subtractive blend derives the minimum retained alpha for one channel.
// Clamping plus the epsilon branch guarantees the selected denominator is > EPSILON, so this
// deliberately does not use safe_div() or bias the denominator (GIMP_ALGORITHMS.md §1.5.1).
float color_erase_channel_retention(float base, float eraseColor) {
  float color = clamp(base, 0.0, 1.0);
  float background = clamp(eraseColor, 0.0, 1.0);
  float delta = color - background;

  if (abs(delta) <= EPSILON) {
    return 0.0;
  }

  return (delta > 0.0)
    ? delta / (1.0 - background)
    : (-delta) / background;
}

float channel_hard_light(float base, float layer) {
  return (layer > 0.5)
    ? min(1.0 - (1.0 - base) * (1.0 - (layer - 0.5) * 2.0), 1.0)
    : min(base * (layer * 2.0), 1.0);
}

float channel_vivid_light(float base, float layer) {
  return (layer <= 0.5)
    ? max(1.0 - safe_div(1.0 - base, 2.0 * layer), 0.0)
    : min(safe_div(base, 2.0 * (1.0 - layer)), 1.0);
}

float channel_linear_light(float base, float layer) {
  return (layer <= 0.5) ? base + 2.0 * layer - 1.0 : base + 2.0 * (layer - 0.5);
}

float channel_pin_light(float base, float layer) {
  return (layer > 0.5) ? max(base, 2.0 * (layer - 0.5)) : min(base, 2.0 * layer);
}

vec3 apply_hsv_hue(vec3 base, vec3 layer) {
  float src_max = max(max(layer.r, layer.g), layer.b);
  float src_min = min(min(layer.r, layer.g), layer.b);
  float src_delta = src_max - src_min;

  if (src_delta <= EPSILON) {
    return base;
  }

  float dest_max = max(max(base.r, base.g), base.b);
  float dest_min = min(min(base.r, base.g), base.b);
  float dest_s = (dest_max > 0.0) ? (dest_max - dest_min) / dest_max : 0.0;
  float ratio = dest_s * dest_max / src_delta;
  float offset = dest_max - src_max * ratio;
  return layer * ratio + vec3(offset);
}

vec3 apply_hsv_saturation(vec3 base, vec3 layer) {
  float dest_max = max(max(base.r, base.g), base.b);
  float dest_min = min(min(base.r, base.g), base.b);
  float dest_delta = dest_max - dest_min;

  if (dest_delta <= EPSILON) {
    return vec3(dest_max);
  }

  float src_max = max(max(layer.r, layer.g), layer.b);
  float src_min = min(min(layer.r, layer.g), layer.b);
  float src_s = (src_max > 0.0) ? (src_max - src_min) / src_max : 0.0;
  float ratio = src_s * dest_max / dest_delta;
  float offset = (1.0 - ratio) * dest_max;
  return base * ratio + vec3(offset);
}

float lumY(vec3 lin) {
  return dot(lin, vec3(0.2225, 0.7169, 0.0606));
}

vec3 apply_luminance(vec3 base, vec3 layer) {
  float ratio = safe_div(lumY(layer), lumY(base));
  return base * ratio;
}

vec3 lin_to_xyz(vec3 c) {
  return vec3(
    0.4124564 * c.r + 0.3575761 * c.g + 0.1804375 * c.b,
    0.2126729 * c.r + 0.7151522 * c.g + 0.0721750 * c.b,
    0.0193339 * c.r + 0.1191920 * c.g + 0.9503041 * c.b
  );
}

vec3 xyz_to_lin(vec3 c) {
  return vec3(
     3.2404542 * c.x - 1.5371385 * c.y - 0.4985314 * c.z,
    -0.9692660 * c.x + 1.8760108 * c.y + 0.0415560 * c.z,
     0.0556434 * c.x - 0.2040259 * c.y + 1.0572252 * c.z
  );
}

float lab_f(float t) {
  return (t > 0.008856451679) ? pow(t, 1.0 / 3.0) : (7.787037037 * t + 0.1379310345);
}

float lab_inv_f(float t) {
  float t3 = t * t * t;
  return (t3 > 0.008856451679) ? t3 : (t - 0.1379310345) / 7.787037037;
}

vec3 lin2lab(vec3 c) {
  vec3 xyz = lin_to_xyz(c) / vec3(0.95047, 1.0, 1.08883);
  vec3 f = vec3(lab_f(xyz.x), lab_f(xyz.y), lab_f(xyz.z));
  return vec3(116.0 * f.y - 16.0, 500.0 * (f.x - f.y), 200.0 * (f.y - f.z));
}

vec3 lab2lin(vec3 lab) {
  float fy = (lab.x + 16.0) / 116.0;
  float fx = lab.y / 500.0 + fy;
  float fz = fy - lab.z / 200.0;
  vec3 xyz = vec3(lab_inv_f(fx), lab_inv_f(fy), lab_inv_f(fz)) * vec3(0.95047, 1.0, 1.08883);
  return xyz_to_lin(xyz);
}

vec3 apply_lch_hue(vec3 base, vec3 layer) {
  float c2 = length(layer.yz);

  if (c2 > EPSILON) {
    float c1 = length(base.yz);
    return vec3(base.x, c1 * layer.y / c2, c1 * layer.z / c2);
  }

  return base;
}

vec3 apply_lch_chroma(vec3 base, vec3 layer) {
  float c1 = length(base.yz);

  if (c1 > EPSILON) {
    float c2 = length(layer.yz);
    return vec3(base.x, c2 * base.y / c1, c2 * base.z / c1);
  }

  return base;
}

vec3 apply_f(int fIndex, vec3 base, vec3 layer) {
  if (fIndex == 0) {
    return layer;
  }

  if (fIndex == 2) {
    return base * layer;
  }

  if (fIndex == 3) {
    return 1.0 - (1.0 - base) * (1.0 - layer);
  }

  if (fIndex == 4) {
    return vec3(
      channel_overlay(base.r, layer.r),
      channel_overlay(base.g, layer.g),
      channel_overlay(base.b, layer.b)
    );
  }

  if (fIndex == 5) {
    return abs(base - layer);
  }

  if (fIndex == 6) {
    return 0.5 - 2.0 * (base - 0.5) * (layer - 0.5);
  }

  if (fIndex == 7) {
    return base + layer;
  }

  if (fIndex == 8) {
    return base - layer;
  }

  if (fIndex == 9) {
    return min(base, layer);
  }

  if (fIndex == 10) {
    return max(base, layer);
  }

  if (fIndex == 11) {
    return safe_div(base, layer);
  }

  if (fIndex == 12) {
    return safe_div(base, 1.0 - layer);
  }

  if (fIndex == 13) {
    return 1.0 - safe_div(1.0 - base, layer);
  }

  if (fIndex == 14) {
    return vec3(
      channel_hard_light(base.r, layer.r),
      channel_hard_light(base.g, layer.g),
      channel_hard_light(base.b, layer.b)
    );
  }

  if (fIndex == 15) {
    vec3 mult = base * layer;
    vec3 scr = 1.0 - (1.0 - base) * (1.0 - layer);
    return (1.0 - base) * mult + base * scr;
  }

  if (fIndex == 16) {
    return base - layer + 0.5;
  }

  if (fIndex == 17) {
    return base + layer - 0.5;
  }

  if (fIndex == 18) {
    return base + layer - 1.0;
  }

  if (fIndex == 19) {
    return vec3(
      channel_vivid_light(base.r, layer.r),
      channel_vivid_light(base.g, layer.g),
      channel_vivid_light(base.b, layer.b)
    );
  }

  if (fIndex == 20) {
    return vec3(
      channel_linear_light(base.r, layer.r),
      channel_linear_light(base.g, layer.g),
      channel_linear_light(base.b, layer.b)
    );
  }

  if (fIndex == 21) {
    return vec3(
      channel_pin_light(base.r, layer.r),
      channel_pin_light(base.g, layer.g),
      channel_pin_light(base.b, layer.b)
    );
  }

  if (fIndex == 22) {
    return vec3(
      (base.r + layer.r < 1.0) ? 0.0 : 1.0,
      (base.g + layer.g < 1.0) ? 0.0 : 1.0,
      (base.b + layer.b < 1.0) ? 0.0 : 1.0
    );
  }

  if (fIndex == 23) {
    return apply_hsv_hue(base, layer);
  }

  if (fIndex == 24) {
    return apply_hsv_saturation(base, layer);
  }

  if (fIndex == 25) {
    return apply_hsl_color(base, layer);
  }

  if (fIndex == 26) {
    return apply_hsv_value(base, layer);
  }

  if (fIndex == 27) {
    return apply_luminance(base, layer);
  }

  if (fIndex == 28) {
    return apply_lch_hue(base, layer);
  }

  if (fIndex == 29) {
    return apply_lch_chroma(base, layer);
  }

  if (fIndex == 30) {
    return vec3(base.x, layer.y, layer.z);
  }

  if (fIndex == 31) {
    return vec3(layer.x, base.y, base.z);
  }

  // Luma darken / Luma lighten (GIMP gimpoperationlayermode-blend.c): compare the WHOLE-PIXEL luma
  // of base vs layer (not per-channel) using the linear luminance weights, and emit the darker /
  // lighter full RGB triple. Blend space is RGB linear, so lumY() runs on the linear inputs here.
  if (fIndex == 33) {
    return (lumY(base) <= lumY(layer)) ? base : layer;
  }

  if (fIndex == 34) {
    return (lumY(base) >= lumY(layer)) ? base : layer;
  }

  return layer;
}

uint hash_uvec2(uvec2 v) {
  uint h = v.x * 0x8da6b343u;
  h ^= v.y * 0xd8163841u;
  h ^= h >> 16;
  h *= 0x7feb352du;
  h ^= h >> 15;
  h *= 0x846ca68bu;
  h ^= h >> 16;
  return h;
}

float hash01(vec2 pixel) {
  return float(hash_uvec2(uvec2(max(pixel, vec2(0.0))))) / 4294967295.0;
}

vec4 composite_union(vec3 baseRgb, vec3 layerRgb, vec3 compRgb, float baseA, float layerA, float opacity) {
  float compA = clamp(layerA * opacity, 0.0, 1.0);
  float newA = compA + (1.0 - compA) * baseA;
  vec3 outRgb;

  if (compA == 0.0 || newA == 0.0) {
    outRgb = baseRgb;
  } else if (baseA == 0.0) {
    outRgb = layerRgb;
  } else {
    float ratio = compA / newA;
    outRgb = ratio * (baseA * (compRgb - layerRgb) + layerRgb - baseRgb) + baseRgb;
  }

  return vec4(outRgb, newA);
}

vec4 composite_atop(vec3 baseRgb, vec3 compRgb, float baseA, float layerA, float opacity) {
  float compA = clamp(layerA * opacity, 0.0, 1.0);
  return vec4(compRgb * compA + baseRgb * (1.0 - compA), baseA);
}

vec4 blend_rgba(
  vec4 base,
  vec4 layer,
  float opacity,
  int fIndex,
  int blendSpace,
  int compositeAtop,
  int legacyComposite,
  int clampBlend,
  vec2 pixelCoord
) {
  if (fIndex == 1) {
    float visible = (hash01(pixelCoord) <= clamp(layer.a * opacity, 0.0, 1.0)) ? 1.0 : 0.0;
    vec4 dissolvedLayer = vec4(layer.rgb, visible);
    return composite_union(base.rgb, dissolvedLayer.rgb, dissolvedLayer.rgb, base.a, dissolvedLayer.a, 1.0);
  }

  // Color erase (subtractive, Default-only): fuse GIMP's color-erase blend and subtractive
  // CLIP_TO_BACKDROP composite. opacity already folds layer opacity * mask * clip-base coverage.
  // Return before ordinary blend-space / legacy mixing; RGB stays straight and unclamped.
  if (fIndex == 38) {
    float eraseCoverage = clamp(layer.a * opacity, 0.0, 1.0);

    if (base.a == 0.0 || eraseCoverage == 0.0) {
      return base;
    }

    vec3 channelRetention = vec3(
      color_erase_channel_retention(base.r, layer.r),
      color_erase_channel_retention(base.g, layer.g),
      color_erase_channel_retention(base.b, layer.b)
    );
    float retainedAlpha = max(max(channelRetention.r, channelRetention.g), channelRetention.b);
    vec3 unmixed = (retainedAlpha > EPSILON)
      ? (base.rgb - layer.rgb) / retainedAlpha + layer.rgb
      : vec3(0.0);
    float retainedCoverage = retainedAlpha * eraseCoverage;
    float alphaScale = 1.0 - eraseCoverage + retainedCoverage;
    vec3 resultRgb = base.rgb;

    if (retainedCoverage != 0.0) {
      resultRgb = mix(base.rgb, unmixed, retainedCoverage / alphaScale);
    }

    return vec4(resultRgb, base.a * alphaScale);
  }

  // Erase (structural): the upper layer's coverage subtracts backdrop alpha instead of painting
  // color. comp_a = layer.a * opacity (opacity already folds in layer opacity * mask * clip base);
  // result.a = base.a * (1 - comp_a); color passes straight through from the backdrop. Structural
  // modes are family-independent, so this returns before any blend-space / legacy composite mixing.
  if (fIndex == 32) {
    float eraseA = clamp(layer.a * opacity, 0.0, 1.0);
    return vec4(base.rgb, base.a * (1.0 - eraseA));
  }

  // Merge (structural, gimp:merge, UNION composite): src-over that flattens the layer onto the
  // backdrop, capping the backdrop's remaining coverage. layerAlpha = layer.a * opacity (opacity folds
  // layer opacity * mask * clip base); inAlpha = min(base.a, 1 - layerAlpha); out.a = inAlpha + layerAlpha;
  // out.rgb = base.rgb + (layer.rgb - base.rgb) * (layerAlpha / out.a). Family-independent -> return early.
  if (fIndex == 35) {
    float layerAlpha = clamp(layer.a * opacity, 0.0, 1.0);
    float inAlpha = min(base.a, 1.0 - layerAlpha);
    float mergeA = inAlpha + layerAlpha;
    vec3 mergeRgb = (mergeA > 0.0)
      ? base.rgb + (layer.rgb - base.rgb) * (layerAlpha / mergeA)
      : base.rgb;
    return vec4(mergeRgb, mergeA);
  }

  // Split (structural, gimp:split, CLIP_TO_BACKDROP composite): the alpha-difference inverse of Merge.
  // out.a = max(base.a - layer.a * opacity, 0); color passes straight through from the backdrop.
  if (fIndex == 36) {
    float layerAlpha = clamp(layer.a * opacity, 0.0, 1.0);
    return vec4(base.rgb, max(base.a - layerAlpha, 0.0));
  }

  // Anti-erase (structural, gimp:anti-erase, UNION composite): restores alpha into the backdrop's
  // transparent region. out.a = base.a + (1 - base.a) * layer.a * opacity; color = backdrop.
  if (fIndex == 37) {
    float value = clamp(layer.a * opacity, 0.0, 1.0);
    return vec4(base.rgb, base.a + (1.0 - base.a) * value);
  }

  vec3 b = (blendSpace == 0) ? base.rgb : (blendSpace == 1) ? linear_to_srgb(base.rgb) : lin2lab(base.rgb);
  vec3 l = (blendSpace == 0) ? layer.rgb : (blendSpace == 1) ? linear_to_srgb(layer.rgb) : lin2lab(layer.rgb);
  vec3 cs = apply_f(fIndex, b, l);
  vec3 comp = (blendSpace == 0) ? cs : (blendSpace == 1) ? srgb_to_linear(cs) : lab2lin(cs);

  if (clampBlend == 1 || legacyComposite == 1) {
    comp = clamp(comp, 0.0, 1.0);
  }

  if (legacyComposite == 1) {
    vec3 baseP = linear_to_srgb(base.rgb);
    vec3 layerP = linear_to_srgb(layer.rgb);
    vec3 compP = (blendSpace == 1) ? clamp(cs, 0.0, 1.0) : linear_to_srgb(clamp(comp, 0.0, 1.0));
    vec4 perceptual = compositeAtop == 1
      ? composite_atop(baseP, compP, base.a, layer.a, opacity)
      : composite_union(baseP, layerP, compP, base.a, layer.a, opacity);
    return vec4(srgb_to_linear(clamp(perceptual.rgb, 0.0, 1.0)), perceptual.a);
  }

  return compositeAtop == 1
    ? composite_atop(base.rgb, comp, base.a, layer.a, opacity)
    : composite_union(base.rgb, layer.rgb, comp, base.a, layer.a, opacity);
}
`;
