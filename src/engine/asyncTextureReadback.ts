import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { encodeThumbnailDataUrl, type CompositorReadback, type LayerSelectionPixels, type ReadbackPixels, type PendingPboRead } from './CompositorReadback';
import { Framebuffer } from './gl/framebuffer';
import { glBatchClean, glErrorsSeen } from './gl/glErrorPolicy';
import type { Texture } from './gl/texture';
import { waitGpuFenceAsync, whenGpuCaughtUp } from './gl/waitGpuFence';

export interface AsyncReadbackPorts {
  gl: WebGL2RenderingContext;
  withGlState<T>(operation: () => T): T;
  assertNoGlError(stage: string): void;
  readTextureSrgb: CompositorReadback['readTextureSrgb'];
  readTextureRegionSrgb: CompositorReadback['readTextureRegionSrgb'];
  renderRegionSample(texture: Texture, x: number, y: number, width: number, height: number, sourceWidth: number, sourceHeight: number, maskOnly: boolean, targetX?: number, targetY?: number, packedAlpha?: boolean): void;
  renderThumbnail(texture: Texture, maskOnly: boolean, exact?: boolean): void;
  captureThumbnail: CompositorReadback['captureThumbnail'];
  submitBoundFramebufferPboRead: CompositorReadback['submitBoundFramebufferPboRead'];
  finishPboReadRgba8Async: CompositorReadback['finishPboReadRgba8Async'];
}

export async function readTextureSrgbAsync(
    ports: AsyncReadbackPorts,
    texture: Texture,
    width: number,
    height: number,
    maskOnly: boolean,
    signal?: AbortSignal,
    linearDownsample = false,
  ): Promise<ReadbackPixels | null> {
    if (signal?.aborted) return null;
    const byteLength = checkedRgba8BufferByteLength(width, height, 'Readback image');
    const gl = ports.gl;
    if (typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
      const exactFallback = width === texture.width && height === texture.height;
      if (linearDownsample && !exactFallback) {
        texture.setFilter(gl.LINEAR);
        try {
          return ports.readTextureSrgb(texture, width, height, maskOnly);
        } finally {
          texture.setFilter(gl.NEAREST);
        }
      }
      return ports.readTextureSrgb(texture, width, height, maskOnly);
    }

    const pbos: Array<{ pbo: WebGLBuffer | null; byteOffset: number; byteLength: number }> = [];
    let sync: WebGLSync | null = null;
    let errorsBefore = 0;
    const failed = () => gl.isContextLost() || !glBatchClean(gl) || glErrorsSeen(gl) !== errorsBefore;
    try {
      const exactSize = width === texture.width && height === texture.height;
      const rowBytes = width * 4;
      const maxStripRows = exactSize
        ? Math.max(1, Math.min(height, Math.floor(8_388_608 / Math.max(4, rowBytes))))
        : height;

      ports.withGlState(() => {
        ports.assertNoGlError('before async texture readback');
        errorsBefore = glErrorsSeen(gl);
        gl.disable(gl.SCISSOR_TEST);
        const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        const target = Framebuffer.create(gl, {
          width,
          height: maxStripRows,
          internalFormat: gl.RGBA8,
          format: gl.RGBA,
          type: gl.UNSIGNED_BYTE,
          filter: gl.NEAREST,
          wrap: gl.CLAMP_TO_EDGE,
        });
        try {
          if (exactSize) {
            for (let stripY = 0; stripY < height; stripY += maxStripRows) {
              const rows = Math.min(maxStripRows, height - stripY);
              const stripBytes = rows * rowBytes;
              target.bind();
              gl.viewport(0, 0, width, rows);
              ports.renderRegionSample(texture, 0, stripY, width, rows, width, height, maskOnly);
              const pbo = gl.createBuffer();
              if (!pbo) throw new Error('Unable to create PIXEL_PACK_BUFFER.');
              pbos.push({ pbo, byteOffset: stripY * rowBytes, byteLength: stripBytes });
              gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
              gl.bufferData(gl.PIXEL_PACK_BUFFER, stripBytes, gl.STREAM_READ);
              gl.readPixels(0, 0, width, rows, gl.RGBA, gl.UNSIGNED_BYTE, 0);
            }
          } else {
            target.bind();
            if (linearDownsample) texture.setFilter(gl.LINEAR);
            try {
              ports.renderThumbnail(texture, maskOnly, false);
            } finally {
              if (linearDownsample) texture.setFilter(gl.NEAREST);
            }
            const pbo = gl.createBuffer();
            if (!pbo) throw new Error('Unable to create PIXEL_PACK_BUFFER.');
            pbos.push({ pbo, byteOffset: 0, byteLength });
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
            gl.bufferData(gl.PIXEL_PACK_BUFFER, byteLength, gl.STREAM_READ);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
          }

          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          if (!sync) throw new Error('Unable to create GPU fence sync.');
          gl.flush();
        } finally {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          target.destroy();
        }
      });

      const signaled = await waitGpuFenceAsync(gl, sync!, signal);
      if (!signaled || signal?.aborted || gl.isContextLost()) {
        return null;
      }

      const data = new Uint8Array(byteLength);
      let sliceStart = typeof performance !== 'undefined' ? performance.now() : 0;

      for (let index = 0; index < pbos.length; index += 1) {
        const entry = pbos[index]!;
        if (!entry.pbo) continue;
        const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        try {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, entry.pbo);
          gl.getBufferSubData(
            gl.PIXEL_PACK_BUFFER,
            0,
            data.subarray(entry.byteOffset, entry.byteOffset + entry.byteLength),
          );
        } finally {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          try { gl.deleteBuffer(entry.pbo); } catch { /* Ignore cleanup on lost context. */ }
          entry.pbo = null;
        }

        const now = typeof performance !== 'undefined' ? performance.now() : 0;
        if (index + 1 < pbos.length && now - sliceStart >= 8) {
          // Boundary before yielding: another caller's entry discard would otherwise swallow a failed read.
          if (failed()) return null;
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          if (signal?.aborted || gl.isContextLost()) {
            return null;
          }
          sliceStart = typeof performance !== 'undefined' ? performance.now() : 0;
        }
      }

      // Others may have given the card work meanwhile; the last question waits for that without holding the page.
      await whenGpuCaughtUp(gl, signal);
      if (signal?.aborted || failed()) return null;
      if (byteLength > 4_194_304) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        if (signal?.aborted || gl.isContextLost()) {
          return null;
        }
      }
      return { width, height, data };
    } catch {
      return null;
    } finally {
      if (sync) {
        try { gl.deleteSync(sync); } catch { /* Ignore cleanup on lost context. */ }
      }
      for (const entry of pbos) {
        if (entry.pbo) {
          try { gl.deleteBuffer(entry.pbo); } catch { /* Ignore cleanup on lost context. */ }
          entry.pbo = null;
        }
      }
    }
  }

const SELECTION_READBACK_BAND_BYTES = 2 * 1024 * 1024;

export async function readTextureSelectionAsync(
  ports: AsyncReadbackPorts,
  resolveSource: () => Texture | null,
  alpha: boolean,
  signal: AbortSignal,
): Promise<LayerSelectionPixels | null> {
  const gl = ports.gl;
  if (signal.aborted || typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') return null;
  const texture = resolveSource();
  if (!texture) return null;
  const { width, height } = texture;
  const packedAlpha = alpha && texture.internalFormat !== gl.RGBA8;
  const data = new Uint8Array(checkedRgba8BufferByteLength(width, height, 'Selection source'));
  const rowBytes = width * 4;
  const bandRows = Math.max(1, Math.floor(SELECTION_READBACK_BAND_BYTES / rowBytes));

  // Bounded submissions and copies yield independently of the driver's fence timing.
  for (let y = 0; y < height; y += bandRows) {
    if (signal.aborted || resolveSource() !== texture) return null;
    const rows = Math.min(bandRows, height - y);
    const pixels = await readTextureRegionSrgbAsync(
      ports, texture, width, height, { x: 0, y, w: width, h: rows }, false, signal, undefined, packedAlpha,
    );
    if (!pixels || signal.aborted) return null;
    data.set(pixels.data, y * rowBytes);
    if (y + rows < height) await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return { width, height, data, packedAlpha };
}

export async function readTextureRegionSrgbAsync(
    ports: AsyncReadbackPorts,
    texture: Texture,
    sourceWidth: number,
    sourceHeight: number,
    rect: { x: number; y: number; w: number; h: number },
    maskOnly = false,
    signal?: AbortSignal,
    regions?: readonly { x: number; y: number; w: number; h: number }[],
    packedAlpha = false,
  ): Promise<ReadbackPixels | null> {
    if (signal?.aborted) return null;
    const x = Math.floor(rect.x);
    const y = Math.floor(rect.y);
    const width = Math.ceil(rect.w);
    const height = Math.ceil(rect.h);
    if (!Number.isSafeInteger(sourceWidth) || !Number.isSafeInteger(sourceHeight)
      || sourceWidth <= 0 || sourceHeight <= 0 || texture.width !== sourceWidth || texture.height !== sourceHeight
      || x < 0 || y < 0 || width <= 0 || height <= 0 || (!regions && (x + width > sourceWidth || y + height > sourceHeight))) {
      return null;
    }
    if (regions && (regions.length < 1 || regions.length > 64 || regions.some(region =>
      ![region.x, region.y, region.w, region.h].every(Number.isSafeInteger)
      || region.x < 0 || region.y < 0 || region.w !== regions[0]!.w || region.h !== regions[0]!.h
      || region.w < 1 || region.h < 1 || region.x + region.w > sourceWidth || region.y + region.h > sourceHeight))) return null;
    if (regions && regions.length > 1 && width * height > 262_144) {
      const edgeWidth = regions[0]!.w, edgeHeight = regions[0]!.h;
      const columns = width / edgeWidth;
      if (!Number.isInteger(columns) || height % edgeHeight !== 0 || regions.length > columns * height / edgeHeight) return null;
      const batchSize = Math.max(1, Math.floor(262_144 / (edgeWidth * edgeHeight)));
      const data = new Uint8Array(checkedRgba8BufferByteLength(width, height, 'Sample atlas'));
      // Small independent PBO submissions bound driver stalls as well as JavaScript copies.
      for (let offset = 0; offset < regions.length; offset += batchSize) {
        if (signal?.aborted) return null;
        const batch = regions.slice(offset, offset + batchSize);
        const pixels = await readTextureRegionSrgbAsync(ports, texture, sourceWidth, sourceHeight,
          { x: 0, y: 0, w: edgeWidth * batch.length, h: edgeHeight }, maskOnly, signal, batch);
        if (!pixels) return null;
        for (let index = 0; index < batch.length; index += 1) {
          const tile = offset + index;
          for (let row = 0; row < edgeHeight; row += 1) data.set(
            pixels.data.subarray((row * pixels.width + index * edgeWidth) * 4, (row * pixels.width + (index + 1) * edgeWidth) * 4),
            ((Math.floor(tile / columns) * edgeHeight + row) * width + tile % columns * edgeWidth) * 4);
        }
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
      return { width, height, data };
    }
    const gl = ports.gl;
    if (typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
      if (!regions) return ports.readTextureRegionSrgb(texture, sourceWidth, sourceHeight, rect, maskOnly);
      const data = new Uint8Array(width * height * 4);
      const columns = width / regions[0]!.w;
      for (const [index, region] of regions.entries()) {
        const tile = ports.readTextureRegionSrgb(texture, sourceWidth, sourceHeight, region, maskOnly);
        if (!tile) return null;
        for (let row = 0; row < region.h; row += 1) data.set(tile.data.subarray(row * region.w * 4, (row + 1) * region.w * 4),
          ((Math.floor(index / columns) * region.h + row) * width + index % columns * region.w) * 4);
      }
      return { width, height, data };
    }
    const byteLength = checkedRgba8BufferByteLength(width, height, 'Regional readback image');
    let pbo: WebGLBuffer | null = null;
    let sync: WebGLSync | null = null;
    try {
      ports.withGlState(() => {
        ports.assertNoGlError('before async regional texture readback');
        gl.disable(gl.SCISSOR_TEST);
        const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        const target = Framebuffer.create(gl, {
          width, height, internalFormat: gl.RGBA8, format: gl.RGBA,
          type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
        });
        try {
          target.bind();
          if (regions) {
            const columns = width / regions[0]!.w;
            for (const [index, region] of regions.entries()) {
              const targetX = index % columns * region.w, targetY = Math.floor(index / columns) * region.h;
              gl.viewport(targetX, targetY, region.w, region.h);
              ports.renderRegionSample(texture, region.x, region.y, region.w, region.h, sourceWidth, sourceHeight, maskOnly, targetX, targetY);
            }
          } else ports.renderRegionSample(texture, x, y, width, height, sourceWidth, sourceHeight, maskOnly, 0, 0, packedAlpha);
          pbo = gl.createBuffer();
          if (!pbo) throw new Error('Unable to create PIXEL_PACK_BUFFER.');
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
          gl.bufferData(gl.PIXEL_PACK_BUFFER, byteLength, gl.STREAM_READ);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          if (!sync) throw new Error('Unable to create GPU fence sync.');
          gl.flush();
          ports.assertNoGlError('during async regional texture readback submission');
        } finally {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          target.destroy();
        }
      });

      const signaled = await waitGpuFenceAsync(gl, sync!, signal);
      if (!signaled || signal?.aborted || gl.isContextLost()) {
        return null;
      }
      const data = new Uint8Array(byteLength);
      const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
      try {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, data);
      } finally {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
      }
      if (gl.isContextLost() || !glBatchClean(gl)) {
        return null;
      }
      return { width, height, data };
    } catch {
      return null;
    } finally {
      if (sync) {
        try { gl.deleteSync(sync); } catch { /* Ignore cleanup on lost context. */ }
      }
      if (pbo) {
        try { gl.deleteBuffer(pbo); } catch { /* Ignore cleanup on lost context. */ }
      }
    }
  }

export async function captureThumbnailAsync(
    ports: AsyncReadbackPorts,
    texture: Texture,
    maskOnly: boolean,
    width: number,
    height: number,
    signal?: AbortSignal,
  ): Promise<string | null> {
    if (signal?.aborted) return null;
    const gl = ports.gl;
    if (typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
      return ports.captureThumbnail(texture, maskOnly, width, height);
    }
    let pending: PendingPboRead | null = null;
    ports.withGlState(() => {
      const target = Framebuffer.create(gl, {
        width, height, internalFormat: gl.RGBA8, format: gl.RGBA,
        type: gl.UNSIGNED_BYTE, filter: gl.LINEAR, wrap: gl.CLAMP_TO_EDGE,
      });
      try {
        target.bind();
        ports.renderThumbnail(texture, maskOnly);
        pending = ports.submitBoundFramebufferPboRead(width, height);
      } finally {
        target.destroy();
      }
    });
    if (!pending) return null;
    const raw = await ports.finishPboReadRgba8Async(pending, signal);
    if (!raw) return null;
    return encodeThumbnailDataUrl(new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.byteLength), width, height);
  }
