import { rememberedParameter } from './rememberedGlState';

/** Handles whose owner deleted them. Asking WebGL instead (`isTexture`) would wait for the graphics card. */
const deletedHandles = new WeakSet<WebGLTexture | WebGLFramebuffer>();

export function noteDeletedHandle(handle: WebGLTexture | WebGLFramebuffer): void {
  deletedHandles.add(handle);
}

/** Whether a handle can still be used. A lost context is the caller's to ask about: nothing here outlives one. */
export function isLiveHandle(handle: WebGLTexture | WebGLFramebuffer): boolean {
  return !deletedHandles.has(handle);
}

function unlessDeleted<T extends WebGLTexture | WebGLFramebuffer>(handle: T | null): T | null {
  return handle && !isLiveHandle(handle) ? null : handle;
}

/**
 * Runs `operation` and puts the caller's framebuffer, program, textures, viewport and scissor back. What `operation`
 * deleted, such as the composite of a document that got another size, is not bound again: WebGL answers that with an
 * error, which the next read would take for its own and come back empty.
 */
export function keepGlState<T>(gl: WebGL2RenderingContext, operation: () => T): T {
  const framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
  const activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  const activeTextureBinding = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  // Every draw samples on unit 0, so it is kept too when the caller was active on another unit.
  if (activeTexture !== gl.TEXTURE0) gl.activeTexture(gl.TEXTURE0);
  const texture0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  if (activeTexture !== gl.TEXTURE0) gl.activeTexture(activeTexture);
  const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
  const scissor = rememberedParameter(gl, gl.SCISSOR_BOX) as Int32Array;
  const scissorEnabled = gl.isEnabled(gl.SCISSOR_TEST);
  try {
    return operation();
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, unlessDeleted(framebuffer));
    gl.useProgram(program);
    gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
    gl.scissor(scissor[0], scissor[1], scissor[2], scissor[3]);
    if (scissorEnabled) gl.enable(gl.SCISSOR_TEST);
    else gl.disable(gl.SCISSOR_TEST);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, unlessDeleted(texture0));
    gl.activeTexture(activeTexture);
    gl.bindTexture(gl.TEXTURE_2D, unlessDeleted(activeTextureBinding));
  }
}
