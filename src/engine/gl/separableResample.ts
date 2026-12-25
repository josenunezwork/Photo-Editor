import { resampleWeights } from '@/lib/export/resampleWeights';

import { Program } from './program';
import type { FullscreenQuad } from './quad';
import { Texture } from './texture';

/** Rows drawn per pass are chosen so the intermediate strip stays within this. */
const STRIP_BYTES = 8 * 1024 * 1024;
const WEIGHT_TEXTURE_WIDTH = 1024;

const VERTEX = `#version 300 es
layout(location=0) in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }`;

/**
 * One axis of `resampleSnapshot` in documentGeometryResources.ts; both read the same weights in the same order.
 * The first pass turns straight colour into colour times coverage, the second turns it back.
 */
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D u_input;
uniform sampler2D u_mask;
uniform sampler2D u_source;
uniform sampler2D u_weights;
uniform ivec2 u_input_origin;
uniform ivec2 u_source_origin;
uniform ivec2 u_source_size;
uniform ivec2 u_target_size;
uniform int u_row;
uniform int u_first;
uniform int u_coverage;
uniform int u_has_mask;
uniform int u_stride;
uniform int u_limit;
uniform int u_premultiplied;
out vec4 outColor;
vec4 weightsAt(int index) { return texelFetch(u_weights, ivec2(index % ${WEIGHT_TEXTURE_WIDTH}, index / ${WEIGHT_TEXTURE_WIDTH}), 0); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int target = u_first == 1 ? p.y + u_row : p.x;
  int base = target * u_stride;
  ivec4 range = ivec4(weightsAt(base));
  int start = range.x, count = range.y, coreStart = range.z, coreEnd = range.w;
  vec4 weights = vec4(0.0);
  vec4 sum = vec4(0.0);
  vec4 low = vec4(1e30), high = vec4(-1e30);
  vec3 lowColour = vec3(1e30), highColour = vec3(-1e30);
  for (int k = 0; k < count; k++) {
    int i = start + k;
    if ((k & 3) == 0) weights = weightsAt(base + 1 + (k >> 2));
    ivec2 q = u_input_origin + (u_first == 1 ? ivec2(p.x, i) : ivec2(i, p.y - u_row));
    vec4 v = texelFetch(u_input, q, 0);
    vec3 colour = v.rgb;
    if (u_coverage == 1) {
      if (u_first == 1) {
        if (u_has_mask == 1) v.a *= texelFetch(u_mask, q * textureSize(u_mask, 0) / textureSize(u_input, 0), 0).r;
        v.rgb *= v.a;
      } else if (v.a > 0.0) colour = v.rgb / v.a;
    }
    sum += v * weights[k & 3];
    if (u_limit == 1 && i >= coreStart && i < coreEnd) {
      low = min(low, v);
      high = max(high, v);
      if (v.a > 0.0) { lowColour = min(lowColour, colour); highColour = max(highColour, colour); }
    }
  }
  if (u_limit == 1) {
    sum = clamp(sum, low, high);
    // Colour over its coverage stays between the colours it came from, so a soft edge cannot pick up a new one.
    if (u_coverage == 1 && sum.a > 0.0) sum.rgb = clamp(sum.rgb, lowColour * sum.a, highColour * sum.a);
  }
  if (u_first == 0 && u_coverage == 1 && u_premultiplied == 0) {
    if (sum.a > 0.0) sum.rgb /= sum.a;
    else {
      // Fully clear pixels keep the colour beneath them for tools that bring it back.
      vec2 at = (vec2(p) + 0.5) * vec2(u_source_size) / vec2(u_target_size);
      sum = vec4(texelFetch(u_source, u_source_origin + min(ivec2(at), u_source_size - 1), 0).rgb, 0.0);
    }
  }
  outColor = sum;
}`;

export interface SeparableResampleInput {
  readonly source: Texture;
  /** Multiplied into the coverage, so the result needs no mask of its own. */
  readonly mask?: Texture | null;
  /** True for a photo layer, whose alpha says how much each colour counts. False for a mask. */
  readonly coverage: boolean;
  /** Leaves colour multiplied by its coverage, for a result that is smoothed again when it is drawn. */
  readonly premultiplied?: boolean;
  /** The part of `source` to read, counted from the bottom as the texture is. */
  readonly window: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly target: Texture;
  readonly rows?: { readonly start: number; readonly end: number };
}

interface WeightTexture { readonly texture: Texture; readonly stride: number }

/**
 * Resizes a texture as the export does (Lanczos, limited ringing) in two passes over short strips, so the memory
 * beyond the result stays fixed. Leaves scissor, blend and dither as they were, and the viewport
 * and framebuffer for the caller to set.
 */
export class SeparableResampler {
  private readonly program: Program;
  private readonly framebuffers: readonly WebGLFramebuffer[];
  private readonly pairs = new Map<string, WebGLUniformLocation | null>();
  private readonly weightCache = new Map<string, WeightTexture>();

  constructor(private readonly gl: WebGL2RenderingContext, private readonly quad: FullscreenQuad, private readonly float: boolean) {
    this.program = new Program(gl, VERTEX, FRAGMENT, 'separable-resample');
    this.framebuffers = [gl.createFramebuffer(), gl.createFramebuffer()];
  }

  private weights(source: number, target: number): WeightTexture {
    const key = `${source}:${target}`;
    const cached = this.weightCache.get(key);
    if (cached) {
      // The newest again: `draw` asks for two tables, and making the second must not throw the first away.
      this.weightCache.delete(key);
      this.weightCache.set(key, cached);
      return cached;
    }
    const gl = this.gl;
    const axis = resampleWeights(source, target);
    const stride = 1 + Math.ceil(axis.reduce((most, entry) => Math.max(most, entry.values.length), 0) / 4);
    const height = Math.ceil(stride * target / WEIGHT_TEXTURE_WIDTH);
    const data = new Float32Array(WEIGHT_TEXTURE_WIDTH * height * 4);
    axis.forEach((entry, i) => {
      data.set([entry.start, entry.values.length, entry.coreStart, entry.coreEnd], i * stride * 4);
      data.set(entry.values, (i * stride + 1) * 4);
    });
    const texture = new Texture(gl, {
      width: WEIGHT_TEXTURE_WIDTH, height, internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
    });
    texture.uploadPixels(data);
    if (this.weightCache.size >= 8) {
      const [oldest, entry] = this.weightCache.entries().next().value!;
      entry.texture.destroy();
      this.weightCache.delete(oldest);
    }
    const entry = { texture, stride };
    this.weightCache.set(key, entry);
    return entry;
  }

  private attach(framebuffer: WebGLFramebuffer, texture: Texture): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Resample target is incomplete.');
  }

  draw({ source, mask = null, premultiplied = false, coverage, window, target, rows = { start: 0, end: target.height } }: SeparableResampleInput): void {
    const gl = this.gl;
    const vertical = this.weights(window.height, target.height);
    const horizontal = this.weights(window.width, target.width);
    const stripRows = Math.max(1, Math.min(rows.end - rows.start, Math.floor(STRIP_BYTES / (window.width * (this.float ? 16 : 4)))));
    const strip = new Texture(gl, {
      width: window.width,
      height: stripRows,
      internalFormat: this.float ? gl.RGBA32F : gl.RGBA8,
      format: gl.RGBA,
      type: this.float ? gl.FLOAT : gl.UNSIGNED_BYTE,
      filter: gl.NEAREST,
      wrap: gl.CLAMP_TO_EDGE,
    });
    const { program } = this;
    const sampler = (value: number) => ({ kind: 'sampler2D' as const, value });
    const int = (value: number) => ({ kind: 'int' as const, value });
    const pair = (name: string, x: number, y: number) => {
      if (!this.pairs.has(name)) this.pairs.set(name, gl.getUniformLocation(program.handle, name));
      gl.uniform2i(this.pairs.get(name)!, x, y);
    };
    const [stripBuffer, targetBuffer] = this.framebuffers as [WebGLFramebuffer, WebGLFramebuffer];
    const pass = (first: boolean, input: Texture, output: Texture, row: number, count: number) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, first ? stripBuffer : targetBuffer);
      gl.viewport(0, first ? 0 : row, output.width, count);
      input.bind(0);
      (first && mask ? mask : input).bind(1);
      source.bind(2);
      (first ? vertical : horizontal).texture.bind(3);
      pair('u_input_origin', first ? window.x : 0, first ? window.y : 0);
      pair('u_source_origin', window.x, window.y);
      pair('u_source_size', window.width, window.height);
      pair('u_target_size', target.width, target.height);
      program.setUniform('u_row', int(row));
      program.setUniform('u_first', int(first ? 1 : 0));
      program.setUniform('u_has_mask', int(first && mask ? 1 : 0));
      program.setUniform('u_stride', int((first ? vertical : horizontal).stride));
      program.setUniform('u_limit', int((first ? window.height > target.height : window.width > target.width) ? 1 : 0));
      this.quad.drawFullscreen(program);
    };
    const switches = [gl.SCISSOR_TEST, gl.BLEND, gl.DITHER].filter(name => gl.isEnabled(name));
    try {
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.BLEND);
      gl.disable(gl.DITHER);
      this.attach(stripBuffer, strip);
      this.attach(targetBuffer, target);
      program.use();
      program.setUniform('u_input', sampler(0));
      program.setUniform('u_mask', sampler(1));
      program.setUniform('u_source', sampler(2));
      program.setUniform('u_weights', sampler(3));
      program.setUniform('u_premultiplied', int(premultiplied ? 1 : 0));
      program.setUniform('u_coverage', int(coverage ? 1 : 0));
      for (let row = rows.start; row < rows.end; row += stripRows) {
        const count = Math.min(stripRows, rows.end - row);
        pass(true, source, strip, row, count);
        pass(false, strip, target, row, count);
      }
    } finally {
      for (const framebuffer of this.framebuffers) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
      }
      for (let unit = 1; unit < 4; unit += 1) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
      gl.activeTexture(gl.TEXTURE0);
      strip.destroy();
      for (const name of switches) gl.enable(name);
    }
  }

  destroy(): void {
    for (const { texture } of this.weightCache.values()) texture.destroy();
    this.weightCache.clear();
    for (const framebuffer of this.framebuffers) this.gl.deleteFramebuffer(framebuffer);
    this.program.destroy();
  }
}
