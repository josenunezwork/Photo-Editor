import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

import { FboPool } from './gl/fboPool';
import { Framebuffer } from './gl/framebuffer';
import { Program } from './gl/program';
import { FullscreenQuad } from './gl/quad';
import { Texture } from './gl/texture';
import { OpExecutor } from './ops/executor';
import { fullscreenVertexShader } from './shaders/common';

const styleAlphaFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uOffset;
out vec4 outColor;
void main() {
  vec2 uv = vUv - uOffset;
  float a = (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? 0.0 : texture(uSource, uv).a;
  outColor = vec4(0.0, 0.0, 0.0, a);
}
`;

// Composite a flat-colored style (using uStyle's alpha channel as coverage) over the backdrop, Normal/src-over.
const styleOverFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uStyle;
uniform sampler2D uClipBase;
uniform vec3 uColor;
uniform float uOpacity;
uniform int uHasClipBase;
out vec4 outColor;
void main() {
  vec4 base = texture(uBase, vUv);
  float clipBase = (uHasClipBase == 1) ? texture(uClipBase, vUv).a : 1.0;
  float a = clamp(texture(uStyle, vUv).a * uOpacity * clipBase, 0.0, 1.0);
  float outA = a + base.a * (1.0 - a);
  vec3 outRgb = (outA > 1e-6) ? (uColor * a + base.rgb * base.a * (1.0 - a)) / outA : vec3(0.0);
  outColor = vec4(outRgb, outA);
}
`;

// Stroke: coverage = how close this pixel is to the alpha edge of uSource (ring-sampled), used with styleOver.
const styleStrokeFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
const float TAU = 6.283185307179586;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uWidth;
uniform int uPlacement;
out vec4 outColor;
void main() {
  float here = texture(uSource, vUv).a;
  float maxOut = 0.0;
  float minIn = 1.0;
  for (int i = 0; i < 16; i++) {
    float ang = float(i) / 16.0 * TAU;
    vec2 dir = vec2(cos(ang), sin(ang)) * uTexel * uWidth;
    float s = texture(uSource, vUv + dir).a;
    maxOut = max(maxOut, s);
    minIn = min(minIn, s);
  }
  float inside = here;
  float outside = 1.0 - here;
  float cov = 0.0;
  if (uPlacement == 0) cov = inside * (1.0 - minIn);
  else if (uPlacement == 1) cov = outside * maxOut;
  else cov = max(inside * (1.0 - minIn), outside * maxOut);
  outColor = vec4(0.0, 0.0, 0.0, clamp(cov, 0.0, 1.0));
}
`;

// Color overlay: tint the layer within its alpha (coverage = layer alpha), used with styleOver.
const styleOverlayAlphaFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
out vec4 outColor;
void main() {
  outColor = vec4(0.0, 0.0, 0.0, texture(uSource, vUv).a);
}
`;

// Inner shadow: coverage inside the shape where the alpha (sampled toward the light) has receded.
const styleInnerShadowFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
const float TAU = 6.283185307179586;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform vec2 uOffset;
uniform float uSize;
out vec4 outColor;
void main() {
  float a = texture(uSource, vUv).a;
  float s = 0.0;
  for (int i = 0; i < 8; i++) {
    float ang = float(i) / 8.0 * TAU;
    vec2 d = uOffset + vec2(cos(ang), sin(ang)) * uTexel * uSize;
    s += texture(uSource, vUv + d).a;
  }
  s /= 8.0;
  outColor = vec4(0.0, 0.0, 0.0, clamp(a - s, 0.0, 1.0));
}
`;

// Inner glow: coverage inside the shape near any edge (a ring neighbour falls outside the alpha).
const styleInnerGlowFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
const float TAU = 6.283185307179586;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uSize;
out vec4 outColor;
void main() {
  float a = texture(uSource, vUv).a;
  float mn = 1.0;
  for (int i = 0; i < 12; i++) {
    float ang = float(i) / 12.0 * TAU;
    mn = min(mn, texture(uSource, vUv + vec2(cos(ang), sin(ang)) * uTexel * uSize).a);
  }
  outColor = vec4(0.0, 0.0, 0.0, clamp(a * (1.0 - mn), 0.0, 1.0));
}
`;

// Bevel & Emboss: estimate a faux surface normal from the alpha gradient over a `size` window, light it
// with a directional light, and pack highlight (toward light) into .r and shadow (away) into .g, clipped to
// the shape interior (inner bevel). .a carries the shape alpha for reference.
const styleBevelFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uSize;
uniform float uDepth;
uniform vec2 uLight;
out vec4 outColor;
float alphaAt(vec2 o) {
  return texture(uSource, vUv + o).a;
}
void main() {
  float a = texture(uSource, vUv).a;
  vec2 s = uTexel * max(0.5, uSize);
  float aL = alphaAt(vec2(-s.x, 0.0));
  float aR = alphaAt(vec2(s.x, 0.0));
  float aT = alphaAt(vec2(0.0, -s.y));
  float aB = alphaAt(vec2(0.0, s.y));
  vec2 grad = vec2(aR - aL, aB - aT);
  float mag = length(grad);
  float hi = 0.0;
  float sh = 0.0;
  if (mag > 0.001) {
    vec2 n = grad / mag;
    float lit = -dot(n, uLight);
    float edge = clamp(mag, 0.0, 1.0) * max(0.0, uDepth);
    hi = clamp(lit, 0.0, 1.0) * edge * a;
    sh = clamp(-lit, 0.0, 1.0) * edge * a;
  }
  outColor = vec4(hi, sh, 0.0, a);
}
`;

// Bevel composite: highlight (screen toward uHi) then shadow (multiply toward uSh) over the base, weighted by
// the packed bevel map and overall opacity. Output alpha is the base alpha (bevel adds no coverage).
const styleBevelOverFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uBevel;
uniform sampler2D uClipBase;
uniform vec3 uHi;
uniform vec3 uSh;
uniform float uOpacity;
uniform int uHasClipBase;
out vec4 outColor;
void main() {
  vec4 base = texture(uBase, vUv);
  vec4 bev = texture(uBevel, vUv);
  float clipBase = (uHasClipBase == 1) ? texture(uClipBase, vUv).a : 1.0;
  float op = clamp(uOpacity * clipBase, 0.0, 1.0);
  float hi = clamp(bev.r, 0.0, 1.0) * op;
  float sh = clamp(bev.g, 0.0, 1.0) * op;
  vec3 c = base.rgb;
  vec3 screened = 1.0 - (1.0 - c) * (1.0 - uHi);
  c = mix(c, screened, hi);
  vec3 multiplied = c * uSh;
  c = mix(c, multiplied, sh);
  outColor = vec4(c, base.a);
}
`;

// Gradient overlay: fill the layer alpha with a linear gradient (linear-RGB colors), composited src-over.
const styleGradientOverFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uStyle;
uniform sampler2D uClipBase;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform float uAngle;
uniform float uOpacity;
uniform int uHasClipBase;
out vec4 outColor;
void main() {
  vec4 base = texture(uBase, vUv);
  float clipBase = (uHasClipBase == 1) ? texture(uClipBase, vUv).a : 1.0;
  float a = clamp(texture(uStyle, vUv).a * uOpacity * clipBase, 0.0, 1.0);
  float rad = radians(uAngle);
  vec2 dir = vec2(cos(rad), sin(rad));
  float t = clamp(dot(vUv - 0.5, dir) + 0.5, 0.0, 1.0);
  vec3 col = mix(uColor1, uColor2, t);
  float outA = a + base.a * (1.0 - a);
  vec3 outRgb = (outA > 1e-6) ? (col * a + base.rgb * base.a * (1.0 - a)) / outA : vec3(0.0);
  outColor = vec4(outRgb, outA);
}
`;

const styledLayerFadeFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBackdrop;
uniform sampler2D uStyled;
uniform float uOpacity;
out vec4 outColor;
void main() {
  vec4 backdrop = texture(uBackdrop, vUv);
  vec4 styled = texture(uStyled, vUv);
  if (all(equal(backdrop, styled))) {
    outColor = backdrop;
    return;
  }
  vec4 faded = mix(vec4(backdrop.rgb * backdrop.a, backdrop.a), vec4(styled.rgb * styled.a, styled.a), uOpacity);
  outColor = faded.a > 0.0 ? vec4(faded.rgb / faded.a, faded.a) : vec4(0.0);
}
`;


/** Owns layer-style shaders, passes, and pooled intermediate resources. */
export class LayerStyleRenderer {
  private readonly styleAlphaProgram: Program;
  private readonly styleOverProgram: Program;
  private readonly styleStrokeProgram: Program;
  private readonly styleOverlayAlphaProgram: Program;
  private readonly styleGradientOverProgram: Program;
  private readonly styleInnerShadowProgram: Program;
  private readonly styleInnerGlowProgram: Program;
  private readonly styleBevelProgram: Program;
  private readonly styleBevelOverProgram: Program;
  private readonly styledLayerFadeProgram: Program;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly pool: FboPool,
    private readonly quad: FullscreenQuad,
    private readonly ops: OpExecutor,
    private readonly drawTextureLayer: (
      base: Framebuffer,
      target: Framebuffer,
      layerTexture: Texture,
      layer: Layer,
      document: Document,
      layerIsDocument: boolean,
      clipBase: Texture | null,
    ) => boolean,
    private readonly copyTexture: (source: Texture, destination: Texture) => void,
  ) {
    this.styleAlphaProgram = new Program(gl, fullscreenVertexShader, styleAlphaFragmentShader);
    this.styleOverProgram = new Program(gl, fullscreenVertexShader, styleOverFragmentShader);
    this.styleStrokeProgram = new Program(gl, fullscreenVertexShader, styleStrokeFragmentShader);
    this.styleOverlayAlphaProgram = new Program(gl, fullscreenVertexShader, styleOverlayAlphaFragmentShader);
    this.styleGradientOverProgram = new Program(gl, fullscreenVertexShader, styleGradientOverFragmentShader);
    this.styleInnerShadowProgram = new Program(gl, fullscreenVertexShader, styleInnerShadowFragmentShader);
    this.styleInnerGlowProgram = new Program(gl, fullscreenVertexShader, styleInnerGlowFragmentShader);
    this.styleBevelProgram = new Program(gl, fullscreenVertexShader, styleBevelFragmentShader);
    this.styleBevelOverProgram = new Program(gl, fullscreenVertexShader, styleBevelOverFragmentShader);
    this.styledLayerFadeProgram = new Program(gl, fullscreenVertexShader, styledLayerFadeFragmentShader);
  }

  dispose(): void {
    this.styleAlphaProgram.destroy();
    this.styleOverProgram.destroy();
    this.styleStrokeProgram.destroy();
    this.styleOverlayAlphaProgram.destroy();
    this.styleGradientOverProgram.destroy();
    this.styleInnerShadowProgram.destroy();
    this.styleInnerGlowProgram.destroy();
    this.styleBevelProgram.destroy();
    this.styleBevelOverProgram.destroy();
    this.styledLayerFadeProgram.destroy();
  }

  private styleColorLinear(hex: string): [number, number, number] {
    const match = /^#?([0-9a-f]{6})$/i.exec((hex || '').trim());
    const value = match ? parseInt(match[1], 16) : 0;
    const toLinear = (channel: number) => {
      const s = channel / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return [toLinear((value >> 16) & 255), toLinear((value >> 8) & 255), toLinear(value & 255)];
  }

  private buildShadowOrGlow(effected: Texture, width: number, height: number, style: Layer['styles'][number]): Framebuffer {
    const isShadow = style.type === 'drop-shadow';
    const distance = isShadow ? Number(style.params.distance ?? 8) : 0;
    const rad = (Number(style.params.angle ?? 135) * Math.PI) / 180;
    const size = Number(style.params.size ?? (isShadow ? 8 : 14));
    const offsetAlpha = this.pool.acquire(width, height);

    try {
      offsetAlpha.bind();
      this.styleAlphaProgram.use();
      effected.bind(0);
      this.styleAlphaProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.styleAlphaProgram.setUniform('uOffset', [(Math.cos(rad) * distance) / width, (-Math.sin(rad) * distance) / height]);
      this.quad.drawFullscreen(this.styleAlphaProgram);
      return this.ops.blurTexture(offsetAlpha.texture, width, height, Math.max(0.01, size * 0.5));
    } finally {
      this.pool.release(offsetAlpha);
    }
  }

  private buildStrokeOrOverlay(effected: Texture, width: number, height: number, style: Layer['styles'][number]): Framebuffer {
    const target = this.pool.acquire(width, height);
    try {
    target.bind();

    if (style.type === 'stroke') {
      const placement = String(style.params.placement ?? 'outside');
      this.styleStrokeProgram.use();
      effected.bind(0);
      this.styleStrokeProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.styleStrokeProgram.setUniform('uTexel', [1 / width, 1 / height]);
      this.styleStrokeProgram.setUniform('uWidth', Math.max(1, Number(style.params.width ?? 3)));
      this.styleStrokeProgram.setUniform('uPlacement', { kind: 'int', value: placement === 'inside' ? 0 : placement === 'center' ? 2 : 1 });
      this.quad.drawFullscreen(this.styleStrokeProgram);
    } else if (style.type === 'inner-shadow') {
      const rad = (Number(style.params.angle ?? 135) * Math.PI) / 180;
      const distance = Number(style.params.distance ?? 8);
      this.styleInnerShadowProgram.use();
      effected.bind(0);
      this.styleInnerShadowProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.styleInnerShadowProgram.setUniform('uTexel', [1 / width, 1 / height]);
      this.styleInnerShadowProgram.setUniform('uOffset', [(Math.cos(rad) * distance) / width, (-Math.sin(rad) * distance) / height]);
      this.styleInnerShadowProgram.setUniform('uSize', Math.max(0.5, Number(style.params.size ?? 6)));
      this.quad.drawFullscreen(this.styleInnerShadowProgram);
    } else if (style.type === 'inner-glow') {
      this.styleInnerGlowProgram.use();
      effected.bind(0);
      this.styleInnerGlowProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.styleInnerGlowProgram.setUniform('uTexel', [1 / width, 1 / height]);
      this.styleInnerGlowProgram.setUniform('uSize', Math.max(0.5, Number(style.params.size ?? 14)));
      this.quad.drawFullscreen(this.styleInnerGlowProgram);
    } else if (style.type === 'bevel-emboss') {
      const rad = (Number(style.params.angle ?? 135) * Math.PI) / 180;
      this.styleBevelProgram.use();
      effected.bind(0);
      this.styleBevelProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.styleBevelProgram.setUniform('uTexel', [1 / width, 1 / height]);
      this.styleBevelProgram.setUniform('uSize', Math.max(0.5, Number(style.params.size ?? 8)));
      this.styleBevelProgram.setUniform('uDepth', Math.max(0, Number(style.params.depth ?? 1)));
      this.styleBevelProgram.setUniform('uLight', [Math.cos(rad), -Math.sin(rad)]);
      this.quad.drawFullscreen(this.styleBevelProgram);
    } else {
      this.styleOverlayAlphaProgram.use();
      effected.bind(0);
      this.styleOverlayAlphaProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.quad.drawFullscreen(this.styleOverlayAlphaProgram);
    }

    return target;
    } catch (error) {
      this.pool.release(target);
      throw error;
    }
  }

  private compositeGradientOver(
    base: Framebuffer,
    target: Framebuffer,
    styleAlpha: Texture,
    color1: [number, number, number],
    color2: [number, number, number],
    angle: number,
    opacity: number,
    clipBase: Texture | null,
  ): void {
    target.bind();
    this.styleGradientOverProgram.use();
    base.texture.bind(0);
    styleAlpha.bind(1);
    this.styleGradientOverProgram.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    this.styleGradientOverProgram.setUniform('uStyle', { kind: 'sampler2D', value: 1 });
    this.styleGradientOverProgram.setUniform('uColor1', color1);
    this.styleGradientOverProgram.setUniform('uColor2', color2);
    this.styleGradientOverProgram.setUniform('uAngle', angle);
    this.styleGradientOverProgram.setUniform('uOpacity', Math.min(1, Math.max(0, opacity)));

    if (clipBase) {
      clipBase.bind(2);
      this.styleGradientOverProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 2 });
      this.styleGradientOverProgram.setUniform('uHasClipBase', { kind: 'int', value: 1 });
    } else {
      this.styleGradientOverProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 0 });
      this.styleGradientOverProgram.setUniform('uHasClipBase', { kind: 'int', value: 0 });
    }

    this.quad.drawFullscreen(this.styleGradientOverProgram);
  }

  private compositeBevelOver(
    base: Framebuffer,
    target: Framebuffer,
    bevel: Texture,
    highlight: [number, number, number],
    shadow: [number, number, number],
    opacity: number,
    clipBase: Texture | null,
  ): void {
    target.bind();
    this.styleBevelOverProgram.use();
    base.texture.bind(0);
    bevel.bind(1);
    this.styleBevelOverProgram.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    this.styleBevelOverProgram.setUniform('uBevel', { kind: 'sampler2D', value: 1 });
    this.styleBevelOverProgram.setUniform('uHi', highlight);
    this.styleBevelOverProgram.setUniform('uSh', shadow);
    this.styleBevelOverProgram.setUniform('uOpacity', Math.min(1, Math.max(0, opacity)));

    if (clipBase) {
      clipBase.bind(2);
      this.styleBevelOverProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 2 });
      this.styleBevelOverProgram.setUniform('uHasClipBase', { kind: 'int', value: 1 });
    } else {
      this.styleBevelOverProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 0 });
      this.styleBevelOverProgram.setUniform('uHasClipBase', { kind: 'int', value: 0 });
    }

    this.quad.drawFullscreen(this.styleBevelOverProgram);
  }

  private compositeStyleOver(
    base: Framebuffer,
    target: Framebuffer,
    styleAlpha: Texture,
    color: [number, number, number],
    opacity: number,
    clipBase: Texture | null,
  ): void {
    target.bind();
    this.styleOverProgram.use();
    base.texture.bind(0);
    styleAlpha.bind(1);
    this.styleOverProgram.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    this.styleOverProgram.setUniform('uStyle', { kind: 'sampler2D', value: 1 });
    this.styleOverProgram.setUniform('uColor', color);
    this.styleOverProgram.setUniform('uOpacity', Math.min(1, Math.max(0, opacity)));

    if (clipBase) {
      clipBase.bind(2);
      this.styleOverProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 2 });
      this.styleOverProgram.setUniform('uHasClipBase', { kind: 'int', value: 1 });
    } else {
      this.styleOverProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 0 });
      this.styleOverProgram.setUniform('uHasClipBase', { kind: 'int', value: 0 });
    }

    this.quad.drawFullscreen(this.styleOverProgram);
  }

  private buildDocumentAlignedStyleSource(effected: Texture, layer: Layer, document: Document): Framebuffer {
    let transparent: Framebuffer | null = null;
    let aligned: Framebuffer | null = null;
    try {
      transparent = this.pool.acquire(document.width, document.height);
      aligned = this.pool.acquire(document.width, document.height);
      transparent.bind();
      this.gl.clearColor(0, 0, 0, 0);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
      const sourceLayer: Layer = {
        ...layer,
        adjustmentScope: 'backdrop',
        blendMode: 'normal',
        // This draw lands on a framebuffer that was just cleared to transparent, so every texel's
        // backdrop reads (0,0,0). A non-default Underlying-Layer band would test against that black
        // and annihilate the style source. Blend If belongs to the final composite, not here.
        blendIf: undefined,
        clipToBelow: false,
        effects: [],
        opacity: 1,
        styles: [],
      };
      this.drawTextureLayer(transparent, aligned, effected, sourceLayer, document, false, null);
      // Transfer the aligned lease to render(); its finally owns the returned
      // source, while this finally continues to own only transparent.
      const result = aligned;
      aligned = null;
      return result;
    } finally {
      if (aligned) this.pool.release(aligned);
      if (transparent) this.pool.release(transparent);
    }
  }

  render(
    base: Framebuffer,
    target: Framebuffer,
    layer: Layer,
    effected: Texture,
    document: Document,
    clipBase: Texture | null,
  ): boolean {
    const width = document.width;
    const height = document.height;
    const styles = layer.styles.filter((style) => style.enabled);
    const below = styles.filter((style) => style.type === 'drop-shadow' || style.type === 'outer-glow');
    const above = styles.filter(
      (style) =>
        style.type === 'inner-shadow' ||
        style.type === 'inner-glow' ||
        style.type === 'bevel-emboss' ||
        style.type === 'stroke' ||
        style.type === 'color-overlay' ||
        style.type === 'gradient-overlay',
    );
    const styleSource = this.buildDocumentAlignedStyleSource(effected, layer, document);

    let acc: Framebuffer = base;
    const advance = (next: Framebuffer) => {
      if (acc !== base) {
        this.pool.release(acc);
      }
      acc = next;
    };

    try {
      for (const style of below) {
        const styleTex = this.buildShadowOrGlow(styleSource.texture, width, height, style);
        let next: Framebuffer | null = null;
        try {
          next = this.pool.acquire(width, height);
          this.compositeStyleOver(acc, next, styleTex.texture, this.styleColorLinear(String(style.params.color ?? '#000000')), Number(style.params.opacity ?? 0.55), clipBase);
        } catch (error) {
          if (next) this.pool.release(next);
          throw error;
        } finally {
          this.pool.release(styleTex);
        }
        if (!next) throw new Error('Layer-style intermediate target was not acquired.');
        advance(next);
      }

      const layerResult = this.pool.acquire(width, height);
      try {
        const fullOpacityLayer = layer.opacity < 1 ? { ...layer, opacity: 1 } : layer;
        this.drawTextureLayer(acc, layerResult, effected, fullOpacityLayer, document, false, clipBase);
      } catch (error) {
        this.pool.release(layerResult);
        throw error;
      }
      advance(layerResult);

      for (const style of above) {
        const styleTex = this.buildStrokeOrOverlay(styleSource.texture, width, height, style);
        let next: Framebuffer | null = null;

        try {
        next = this.pool.acquire(width, height);
        if (style.type === 'gradient-overlay') {
          this.compositeGradientOver(
            acc,
            next,
            styleTex.texture,
            this.styleColorLinear(String(style.params.color1 ?? '#ff5e7a')),
            this.styleColorLinear(String(style.params.color2 ?? '#5b8cff')),
            Number(style.params.angle ?? 90),
            Number(style.params.opacity ?? 0.85),
            clipBase,
          );
        } else if (style.type === 'bevel-emboss') {
          this.compositeBevelOver(
            acc,
            next,
            styleTex.texture,
            this.styleColorLinear(String(style.params.highlightColor ?? '#ffffff')),
            this.styleColorLinear(String(style.params.shadowColor ?? '#000000')),
            Number(style.params.opacity ?? 0.75),
            clipBase,
          );
        } else {
          this.compositeStyleOver(acc, next, styleTex.texture, this.styleColorLinear(String(style.params.color ?? '#ffffff')), Number(style.params.opacity ?? 1), clipBase);
        }

        } catch (error) {
          if (next) this.pool.release(next);
          throw error;
        } finally {
          this.pool.release(styleTex);
        }
        if (!next) throw new Error('Layer-style intermediate target was not acquired.');
        advance(next);
      }

      if (layer.opacity < 1) {
        // Keep the real backdrop in the style and layer passes so blend modes and Blend If see it.
        // Mixing the completed composite once prevents overlapping styles from stacking opacity.
        target.bind();
        this.styledLayerFadeProgram.use();
        base.texture.bind(0);
        acc.texture.bind(1);
        this.styledLayerFadeProgram.setUniform('uBackdrop', { kind: 'sampler2D', value: 0 });
        this.styledLayerFadeProgram.setUniform('uStyled', { kind: 'sampler2D', value: 1 });
        this.styledLayerFadeProgram.setUniform('uOpacity', layer.opacity);
        this.quad.drawFullscreen(this.styledLayerFadeProgram);
      } else {
        this.copyTexture(acc.texture, target.texture);
      }
      return true;
    } finally {
      if (acc !== base) {
        this.pool.release(acc);
      }

      this.pool.release(styleSource);
    }
  }

}
