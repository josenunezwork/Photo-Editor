import type { Framebuffer } from './framebuffer';
import type { Texture } from './texture';
import { isLiveHandle } from './keptGlState';
import { rememberedParameter } from './rememberedGlState';

export interface CreativePartnerNativeCaptureV1 {
  readonly token: object;
  readonly width: number;
  readonly height: number;
  readonly storage: 'rgba8' | 'rgba16f-float32';
  /** GPU allocation owned by this capture, not Float32 readback bytes. */
  readonly retainedBytes: number;
}
export const CREATIVE_PARTNER_MAX_NATIVE_CAPTURES_V1 = 4;
/** A retained-capture bound, never a claim about total GPU consumption. */
export const CREATIVE_PARTNER_MAX_NATIVE_CAPTURE_BYTES_V1 = 512 * 1024 * 1024;

/** Engine-private ownership registry. Only Compositor may lend the native allocation
 * to its own synchronous readback callback; no texture enters an automation port. */
export function createCreativePartnerCaptureRegistryV1(gl: WebGL2RenderingContext) {
  const entries = new Map<CreativePartnerNativeCaptureV1, {
    framebuffer: Framebuffer; generation: number; isCurrent: () => boolean; signal: AbortSignal; revoke: () => void;
  }>();
  const ownedTextures = new Set<Texture>();
  let retainedBytes = 0, disposed = false;
  const release = (ticket: CreativePartnerNativeCaptureV1): boolean => {
    const entry = entries.get(ticket);
    if (!entry) return false;
    entries.delete(ticket); ownedTextures.delete(entry.framebuffer.texture); retainedBytes -= ticket.retainedBytes;
    entry.signal.removeEventListener('abort', entry.revoke);
    entry.framebuffer.destroy(); return true;
  };
  const revokeAll = () => { for (const ticket of entries.keys()) release(ticket); };
  const contextLost = () => { revokeAll(); };
  gl.canvas.addEventListener('webglcontextlost', contextLost);
  const canRetain = (bytes: number, maxRetainedBytes: number, localPreview = false): boolean => !disposed && !gl.isContextLost()
    && Number.isSafeInteger(bytes) && bytes > 0 && Number.isSafeInteger(maxRetainedBytes) && maxRetainedBytes >= 0
    && entries.size < CREATIVE_PARTNER_MAX_NATIVE_CAPTURES_V1
    && bytes <= (localPreview ? maxRetainedBytes : Math.min(maxRetainedBytes, CREATIVE_PARTNER_MAX_NATIVE_CAPTURE_BYTES_V1)) - retainedBytes;
  const current = (ticket: CreativePartnerNativeCaptureV1): boolean => {
    const entry = entries.get(ticket);
    if (!entry || disposed) return false;
    try {
      if (!entry.isCurrent() || entry.signal.aborted || disposed || gl.isContextLost() || entries.get(ticket) !== entry
        || entry.framebuffer.texture.storageMutationGeneration !== entry.generation || !isLiveHandle(entry.framebuffer.texture.handle)) {
        release(ticket); return false;
      }
      return true;
    } catch { release(ticket); return false; }
  };
  return Object.freeze({
    canRetain,
    /** Ownership transfers only on success; failure leaves the caller's FBO untouched. */
    retain(framebuffer: Framebuffer, input: Readonly<{ signal: AbortSignal; isCurrent: () => boolean; maxRetainedBytes: number; localPreview?: boolean }>): CreativePartnerNativeCaptureV1 | null {
      const { signal, isCurrent, maxRetainedBytes, localPreview } = input;
      const { texture } = framebuffer;
      const storage = texture.internalFormat === gl.RGBA8 ? 'rgba8' : texture.internalFormat === gl.RGBA16F ? 'rgba16f-float32' : null;
      const bytes = texture.width * texture.height * (storage === 'rgba8' ? 4 : 8);
      try {
        // Ownership and budget are checked again after `isCurrent()`: that caller callback may
        // retain, release or dispose before returning. Do not drop the second pair as duplicates.
        if (!storage || ownedTextures.has(texture) || !canRetain(bytes, maxRetainedBytes, localPreview) || !isCurrent() || signal.aborted
          || ownedTextures.has(texture) || !canRetain(bytes, maxRetainedBytes, localPreview)) return null;
        const ticket = Object.freeze({ token: Object.freeze({}), width: texture.width, height: texture.height, storage, retainedBytes: bytes });
        const revoke = () => { release(ticket); };
        ownedTextures.add(texture); entries.set(ticket, { framebuffer, generation: texture.storageMutationGeneration, isCurrent, signal, revoke }); retainedBytes += bytes;
        signal.addEventListener('abort', revoke, { once: true }); return ticket;
      } catch { return null; }
    },
    withTexture(ticket: CreativePartnerNativeCaptureV1, read: (texture: Texture) => boolean): boolean {
      if (!current(ticket)) return false;
      try { return read(entries.get(ticket)!.framebuffer.texture) && current(ticket); } catch { release(ticket); return false; }
    },
    isCurrent: current,
    release,
    take(ticket: CreativePartnerNativeCaptureV1): Framebuffer | null {
      if (!current(ticket)) return null;
      const entry = entries.get(ticket);
      if (!entry) return null;
      entries.delete(ticket); ownedTextures.delete(entry.framebuffer.texture); retainedBytes -= ticket.retainedBytes;
      entry.signal.removeEventListener('abort', entry.revoke);
      return entry.framebuffer;
    },
    revokeAll,
    snapshot: () => Object.freeze({ captures: entries.size, retainedBytes, disposed }),
    dispose() { if (disposed) return; disposed = true; revokeAll(); gl.canvas.removeEventListener('webglcontextlost', contextLost); },
  });
}
export type CreativePartnerCaptureRegistryV1 = ReturnType<typeof createCreativePartnerCaptureRegistryV1>;

/** Capture-only state guard. Never added to the interactive per-frame render path. */
export function withCreativePartnerCaptureGlStateV1<T>(gl: WebGL2RenderingContext, operation: () => T): T {
  const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
  const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
  const active = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
  const scissor = rememberedParameter(gl, gl.SCISSOR_BOX) as Int32Array;
  const clear = rememberedParameter(gl, gl.COLOR_CLEAR_VALUE) as Float32Array;
  const colorMask = rememberedParameter(gl, gl.COLOR_WRITEMASK) as boolean[];
  const flags = [gl.SCISSOR_TEST, gl.BLEND, gl.DEPTH_TEST, gl.STENCIL_TEST, gl.CULL_FACE, gl.RASTERIZER_DISCARD];
  const enabled = flags.map(flag => gl.isEnabled(flag));
  const unpackFields = [gl.UNPACK_ALIGNMENT, gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS, gl.UNPACK_SKIP_IMAGES, gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, gl.UNPACK_COLORSPACE_CONVERSION_WEBGL];
  const unpack = unpackFields.map(field => rememberedParameter(gl, field) as number | boolean);
  const unpackBuffer = gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING) as WebGLBuffer | null;
  const units = gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) as number;
  const textures: Array<readonly [WebGLTexture | null, WebGLTexture | null]> = [];
  for (let unit = 0; unit < units; unit += 1) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    textures.push([gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null, gl.getParameter(gl.TEXTURE_BINDING_3D) as WebGLTexture | null]);
  }
  gl.activeTexture(active);
  try {
    for (const flag of flags) gl.disable(flag);
    gl.colorMask(true, true, true, true);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    for (const field of unpackFields) gl.pixelStorei(field, field === gl.UNPACK_ALIGNMENT ? 1 : field === gl.UNPACK_COLORSPACE_CONVERSION_WEBGL ? gl.NONE : 0);
    return operation();
  } finally {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read && isLiveHandle(read) ? read : null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw && isLiveHandle(draw) ? draw : null);
    gl.useProgram(program); gl.bindVertexArray(vao);
    gl.viewport(viewport[0]!, viewport[1]!, viewport[2]!, viewport[3]!);
    gl.scissor(scissor[0]!, scissor[1]!, scissor[2]!, scissor[3]!);
    gl.clearColor(clear[0]!, clear[1]!, clear[2]!, clear[3]!);
    gl.colorMask(colorMask[0]!, colorMask[1]!, colorMask[2]!, colorMask[3]!);
    for (let i = 0; i < flags.length; i += 1) { if (enabled[i]) gl.enable(flags[i]!); else gl.disable(flags[i]!); }
    for (let i = 0; i < unpackFields.length; i += 1) gl.pixelStorei(unpackFields[i]!, unpack[i]!);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, unpackBuffer);
    for (let unit = 0; unit < units; unit += 1) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      const [texture2d, texture3d] = textures[unit]!;
      gl.bindTexture(gl.TEXTURE_2D, texture2d && isLiveHandle(texture2d) ? texture2d : null);
      gl.bindTexture(gl.TEXTURE_3D, texture3d && isLiveHandle(texture3d) ? texture3d : null);
    }
    gl.activeTexture(active);
  }
}
