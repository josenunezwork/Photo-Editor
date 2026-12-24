import type { GLTextureFormats } from './context';
import { Framebuffer } from './framebuffer';
import { glWorkAccepted } from './glErrorPolicy';
import { Texture } from './texture';
import { TextureRefusedError } from './textureRefusedError';

/** Carries the sentence a person reads when it reaches one. */
export function outOfGraphicsMemory(): TextureRefusedError {
  return new TextureRefusedError('This device is out of graphics memory, so the change was not made. Close other documents, then try again.');
}

/**
 * Runs `make`, which gives a new texture its size and pixels, and returns that texture. A full graphics card hands out
 * a texture without memory and reports it only when asked, so this asks before anything lets go of the old texture.
 */
export function makeWholeTexture(gl: WebGL2RenderingContext, make: (keep: (texture: Texture) => Texture) => void): Texture {
  const made: Texture[] = [];
  let accepted = false;
  try {
    accepted = glWorkAccepted(gl, () => make((texture) => { made.push(texture); return texture; }));
  } finally {
    if (!accepted) for (const texture of made) texture.destroy();
  }
  if (!accepted) throw outOfGraphicsMemory();
  return made[0]!;
}

/** Runs `step` and throws {@link outOfGraphicsMemory} when the graphics card refused any of it. */
export function requireGraphicsMemory(gl: WebGL2RenderingContext, step: () => void): void {
  if (!glWorkAccepted(gl, step)) throw outOfGraphicsMemory();
}

/** A texture with the storage of a layer's pixels. */
export function newLayerPixels(gl: WebGL2RenderingContext, formats: GLTextureFormats, width: number, height: number): Texture {
  return new Texture(gl, {
    width, height, internalFormat: formats.internalFormat, format: formats.format, type: formats.type,
    filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
  });
}

/**
 * Some drivers find memory for a texture only when it is first drawn on, so one pixel is cleared and a refusal shows now.
 * Leaves the framebuffer, viewport, scissor and clear colour changed.
 */
export function takeTextureMemory(gl: WebGL2RenderingContext, texture: Texture): void {
  const target = new Framebuffer(gl, texture, false);
  try {
    target.bind();
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 1, 1);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  } finally {
    target.destroy();
  }
}
