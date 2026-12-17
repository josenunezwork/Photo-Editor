import { Framebuffer } from './framebuffer';
import { Program } from './program';
import type { FullscreenQuad } from './quad';
import type { Texture } from './texture';

/** The part of a texture to read, in texels counted from the top row, as the draft window gives it. */
export interface DraftSourceRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Above this many source texels per output pixel one pass would loop too long, so an exact 4:1 average runs first. */
const MAX_SINGLE_PASS_FOOTPRINT = 6;
const PRE_PASS_FOOTPRINT = 4;

const VERTEX = `#version 300 es
layout(location=0) in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }`;

/**
 * Each output pixel averages the source area beneath it with the weights the canvas uses when it shows a photo
 * zoomed out (`documentColor` in Compositor.shaders.ts): a box as wide as the pixel's footprint, narrowed to 0.8 of
 * it near 1:1 so a slight shrink does not look softer than the photo. Colour is weighted by its coverage, so a
 * transparent neighbour adds no dark or light rim; a mask averages its values as they are, on the same grid.
 * The canvas renders in linear light, and so does this: the textures it reads hold linear values.
 */
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D u_source;
uniform vec4 u_rect;
uniform vec2 u_target;
uniform int u_coverage;
uniform int u_narrow;
out vec4 outColor;
void main() {
  ivec2 size = textureSize(u_source, 0);
  vec2 footprint = u_rect.zw / u_target;
  vec2 down = vec2(gl_FragCoord.x, u_target.y - gl_FragCoord.y);
  vec2 centreDown = u_rect.xy + down * footprint;
  if (centreDown.x < 0.0 || centreDown.y < 0.0 || centreDown.x >= float(size.x) || centreDown.y >= float(size.y)) {
    outColor = vec4(0.0);
    return;
  }
  vec2 centre = vec2(centreDown.x, float(size.y) - centreDown.y);
  vec2 narrow = u_narrow == 1 ? mix(vec2(0.8), vec2(1.0), clamp((footprint - 1.5) / 1.5, 0.0, 1.0)) : vec2(1.0);
  vec2 reach = max(footprint * narrow, vec2(1.0)) * 0.5;
  ivec2 last = size - 1;
  ivec2 from = max(ivec2(floor(centre - reach)), ivec2(0));
  ivec2 to = min(ivec2(ceil(centre + reach)) - 1, last);
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int y = from.y; y <= to.y; y++) {
    float rows = min(centre.y + reach.y, float(y + 1)) - max(centre.y - reach.y, float(y));
    for (int x = from.x; x <= to.x; x++) {
      float weight = rows * (min(centre.x + reach.x, float(x + 1)) - max(centre.x - reach.x, float(x)));
      vec4 texel = texelFetch(u_source, ivec2(x, y), 0);
      if (u_coverage == 1) {
        float alpha = clamp(texel.a, 0.0, 1.0);
        texel = vec4(texel.rgb * alpha, alpha);
      }
      sum += texel * weight;
      total += weight;
    }
  }
  if (total <= 0.0) {
    outColor = vec4(0.0);
  } else if (u_coverage == 0) {
    outColor = sum / total;
  } else if (sum.a > 0.0) {
    outColor = vec4(sum.rgb / sum.a, sum.a / total);
  } else {
    // A fully clear pixel keeps the colour beneath it, as the one-sample copy did, for tools that bring it back.
    outColor = vec4(texelFetch(u_source, clamp(ivec2(centre), ivec2(0), last), 0).rgb, 0.0);
  }
}`;

/** How many source texels one output pixel spans on each axis. */
export function draftFootprint(rect: DraftSourceRect, target: Pick<Texture, 'width' | 'height'>): readonly [number, number] {
  return [rect.width / Math.max(1, target.width), rect.height / Math.max(1, target.height)];
}

/** True when the draft is smaller than its source on either axis, the only case the area average serves. */
export function draftShrinks(rect: DraftSourceRect, target: Pick<Texture, 'width' | 'height'>): boolean {
  const [x, y] = draftFootprint(rect, target);
  return x > 1 || y > 1;
}

/**
 * Shrinks a layer or mask into the screen-sized draft by averaging the area each draft pixel covers, as the canvas
 * does for the kept photo. Sets its own framebuffer and viewport; leaves scissor, blend and the program for the
 * caller, who restores them as for any other draw.
 */
export class DraftDownsampler {
  private readonly program: Program;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly quad: FullscreenQuad) {
    this.program = new Program(gl, VERTEX, FRAGMENT, 'draft-downsample');
  }

  draw(source: Texture, target: Texture, coverage: boolean, rect: DraftSourceRect = { x: 0, y: 0, width: source.width, height: source.height }): void {
    const [footX, footY] = draftFootprint(rect, target);
    if (Math.max(footX, footY) <= MAX_SINGLE_PASS_FOOTPRINT) {
      this.pass(source, target, coverage, rect, true);
      return;
    }
    // Far zoomed out: average 4:1 first (no narrowing, so it is an exact area mean) and finish from that.
    const step = Framebuffer.create(this.gl, {
      width: Math.max(target.width, Math.ceil(rect.width / PRE_PASS_FOOTPRINT)),
      height: Math.max(target.height, Math.ceil(rect.height / PRE_PASS_FOOTPRINT)),
      internalFormat: target.internalFormat,
      format: target.format,
      type: target.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    try {
      this.pass(source, step.texture, coverage, rect, false);
      this.draw(step.texture, target, coverage);
    } finally {
      step.destroy();
    }
  }

  private pass(source: Texture, target: Texture, coverage: boolean, rect: DraftSourceRect, narrow: boolean): void {
    const framebuffer = new Framebuffer(this.gl, target, false);
    try {
      framebuffer.bind();
      this.program.use();
      source.bind(0);
      this.program.setUniform('u_source', { kind: 'sampler2D', value: 0 });
      this.program.setUniform('u_rect', [rect.x, rect.y, rect.width, rect.height]);
      this.program.setUniform('u_target', [target.width, target.height]);
      this.program.setUniform('u_coverage', { kind: 'int', value: coverage ? 1 : 0 });
      this.program.setUniform('u_narrow', { kind: 'int', value: narrow ? 1 : 0 });
      this.quad.drawFullscreen(this.program);
    } finally {
      framebuffer.destroy();
    }
  }

  destroy(): void {
    this.program.destroy();
  }
}
