import type { FboPool } from './gl/fboPool';
import type { Framebuffer } from './gl/framebuffer';
import { Program } from './gl/program';
import type { FullscreenQuad } from './gl/quad';
import { isWholePhoto, type StylePart } from './layerPhotoPart';
import { fullscreenVertexShader } from './shaders/common';

export type DrawTarget = Pick<Framebuffer, 'bind'>;

/** `target` for passes whose `vUv` counts over the whole photo, while it keeps only its part of it. */
export function onPart(gl: WebGL2RenderingContext, target: Framebuffer, part: StylePart): DrawTarget {
  if (isWholePhoto(part)) return target;
  const { x, y, photo } = part;
  return {
    bind: () => {
      target.bind();
      gl.viewport(-x, -y, photo.width, photo.height);
    },
  };
}

// Cuts the backdrop's part out for the style passes (`uTask` 1), and at the end puts the styled part back (0). Each of
// the `uCovers` styles laid over the backdrop also changes it where it does not cover it: a clear pixel loses its colour,
// and a half-clear one is multiplied by its opacity and divided again, which graphics cards that store half floats
// rounded down make one step darker. Outside the part the same sum is done (`uNone` is 0; written as a constant the
// compiler would cancel the sum), rounded down between two styles on such a card (`uRoundsDown`), so a layer's style
// leaves the pixels a photo-sized picture left. The layer's own opacity fades the finished stack once (3).
const stylePartOnPhotoFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uBackdrop;
uniform sampler2D uStyled;
uniform vec2 uPartOrigin;
uniform vec2 uPartSize;
uniform float uOpacity;
uniform int uTask;
uniform int uCovers;
uniform int uRoundsDown;
uniform float uNone;
out vec4 outColor;
void main() {
  // The rounding test: a number three quarters of the way from one half float to the next.
  if (uTask == 2) {
    outColor = vec4(uOpacity);
    return;
  }
  ivec2 here = ivec2(gl_FragCoord.xy);
  ivec2 origin = ivec2(uPartOrigin);
  if (uTask == 1) {
    outColor = texelFetch(uBackdrop, here + origin, 0);
    return;
  }
  vec4 backdrop = texelFetch(uBackdrop, here, 0);
  ivec2 inPart = here - origin;
  if (uTask == 0 && all(greaterThanEqual(inPart, ivec2(0))) && all(lessThan(inPart, ivec2(uPartSize)))) {
    outColor = texelFetch(uStyled, inPart, 0);
    return;
  }
  vec4 styled = uTask == 3 ? texelFetch(uStyled, here, 0) : backdrop;
  for (int i = 0; i < uCovers; i++) {
    float outA = uNone + backdrop.a * (1.0 - uNone);
    styled.rgb = (outA > 1e-6) ? (vec3(uNone) + styled.rgb * backdrop.a * (1.0 - uNone)) / outA : vec3(0.0);
    if (uRoundsDown == 1 && (i < uCovers - 1 || uOpacity < 1.0)) {
      styled.rgb = uintBitsToFloat(floatBitsToUint(styled.rgb) & uvec3(0xFFFFE000u));
    }
  }
  if (uOpacity >= 1.0 || all(equal(backdrop, styled))) {
    outColor = styled;
    return;
  }
  vec4 faded = mix(vec4(backdrop.rgb * backdrop.a, backdrop.a), vec4(styled.rgb * styled.a, styled.a), uOpacity);
  outColor = faded.a > 0.0 ? vec4(faded.rgb / faded.a, faded.a) : vec4(0.0);
}
`;

/**
 * A picture for passes that count by pixel. A part of the photo may get a larger one from the pool; nothing beyond the
 * part is read. A photo-sized picture is exactly that, because passes on it also count from 0 to 1 over it.
 */
export function partPicture(pool: FboPool, part: StylePart): Framebuffer {
  return isWholePhoto(part) ? pool.acquire(part.width, part.height) : pool.acquireRoomy(part.width, part.height);
}

/** The way of a styled layer's part out of the photo and back into it, and its fade by the layer's opacity. */
export class StylePartOnPhoto {
  private readonly program: Program;
  private roundsDown = null as boolean | null;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly pool: FboPool, private readonly quad: FullscreenQuad) {
    this.program = new Program(gl, fullscreenVertexShader, stylePartOnPhotoFragmentShader);
  }

  private draw(target: DrawTarget, photo: Framebuffer | null, styled: Framebuffer | null, set: {
    readonly task: number; readonly origin?: readonly [number, number]; readonly size?: readonly [number, number]; readonly opacity?: number; readonly covers?: number; readonly roundsDown?: boolean;
  }): void {
    const { program } = this;
    target.bind();
    program.use();
    photo?.texture.bind(0);
    styled?.texture.bind(1);
    program.setUniform('uBackdrop', { kind: 'sampler2D', value: 0 });
    program.setUniform('uStyled', { kind: 'sampler2D', value: styled ? 1 : 0 });
    program.setUniform('uPartOrigin', [...(set.origin ?? [0, 0])]);
    program.setUniform('uPartSize', [...(set.size ?? [0, 0])]);
    program.setUniform('uOpacity', set.opacity ?? 1);
    program.setUniform('uTask', { kind: 'int', value: set.task });
    program.setUniform('uNone', 0);
    program.setUniform('uRoundsDown', { kind: 'int', value: set.roundsDown ? 1 : 0 });
    program.setUniform('uCovers', { kind: 'int', value: set.covers ?? 0 });
    this.quad.drawFullscreen(program);
  }

  takeOut(photo: Framebuffer, into: Framebuffer, part: StylePart): void {
    this.draw(into, photo, null, { task: 1, origin: [part.x, part.y] });
  }

  /**
   * The photo with `styled` in place. `covers` styles were laid over the rest of it too, then faded by `opacity`. Without
   * `styled`, none of the part is drawn: a replayed area may lie wholly beyond it.
   */
  putBack(target: Framebuffer, photo: Framebuffer, styled: Framebuffer | null, part: StylePart, opacity: number, covers: number): void {
    this.draw(target, photo, styled, { task: 0, origin: [part.x, part.y], size: styled ? [part.width, part.height] : [0, 0], opacity, covers, roundsDown: covers > 0 && this.cardRoundsDown(photo) });
  }

  /** Copies `styled` into its place and leaves the rest of the photo in `target` as it is. */
  place(target: Framebuffer, styled: Framebuffer, { x, y, width, height }: StylePart): void {
    const at = { bind: () => { target.bind(); this.gl.viewport(x, y, width, height); } };
    this.draw(at, styled, null, { task: 1, origin: [-x, -y] });
  }

  /** `styled` over a backdrop of the same size, by the layer's own opacity. */
  fade(target: Framebuffer, backdrop: Framebuffer, styled: Framebuffer, opacity: number): void {
    this.draw(target, backdrop, styled, { task: 3, opacity });
  }

  /** Whether this card cuts a number off to store it as a half float, or rounds it to the nearest: asked once, by one pixel. */
  private cardRoundsDown(photo: Framebuffer): boolean {
    if (this.roundsDown !== null) return this.roundsDown;
    const { gl } = this;
    if (photo.texture.internalFormat !== gl.RGBA16F) return this.roundsDown = false;
    const pixel = this.pool.acquire(1, 1);
    const cut = gl.isEnabled(gl.SCISSOR_TEST);
    if (cut) gl.disable(gl.SCISSOR_TEST);
    try {
      this.draw(pixel, null, null, { task: 2, opacity: 1 + 0.75 / 1024 });
      const read = new Float32Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, read);
      return this.roundsDown = read[0] === 1;
    } finally {
      if (cut) gl.enable(gl.SCISSOR_TEST);
      this.pool.release(pixel);
    }
  }

  dispose(): void {
    this.program.destroy();
  }
}
