import type { DocumentGeometryResourceWork } from './documentGeometryResources';
import { cropResamples, transformDocumentGeometryResourceBundle } from './documentGeometryResources';
import type { AgentDocumentGeometryResourcePlanEntry } from './agentDocumentGeometryResources';
import { carryTextureBox } from './carriedPixelBox';
import type { ResourceManager } from './ResourceManager';
import type { GLTextureFormats } from './gl/context';
import { Texture } from './gl/texture';
import { Program } from './gl/program';
import { FullscreenQuad } from './gl/quad';
import { SeparableResampler } from './gl/separableResample';
import { glBatchClean, glCallClean } from './gl/glErrorPolicy';
import { captureRawTextureSnapshot, captureRawTextureSnapshotAsync, restoreRawTextureSnapshot, type RawTextureSnapshot } from './gl/rawTextureSnapshot';
import { captureRawTextureTileAsync, rawTileGlY, rawTextureTilesEqual, restoreRawTextureTiles, type RawTextureTileSnapshot } from './gl/rawTextureTileSnapshot';
import { readPixelsThroughBuffer } from './gl/readPixelsThroughBuffer';
import { incompleteTargetError } from './gl/textureRefusedError';
import { BoundedGeometryCheckpoint, compactGeometryTile, geometryCheckpointSpill, packFloat32ToHalfWords } from './boundedGeometryCheckpoint';
import { rememberedParameter } from './gl/rememberedGlState';
import { gpuBatchCleanLater } from './gl/waitGpuFence';

export const GEOMETRY_TILE_SIZE = 256;
export const GEOMETRY_SCRATCH_BYTES = GEOMETRY_TILE_SIZE ** 2 * 16 * 8;
const GEOMETRY_CHECKPOINT_STRIP_BYTES = 32 * 1024 * 1024;
const GEOMETRY_TRANSFORM_STRIP_ROWS = 2048;
const MAX_IN_FLIGHT_CHECKPOINT_WRITES = 3;

export interface GeometryCheckpointLayer {
  readonly entry: AgentDocumentGeometryResourcePlanEntry;
  readonly source: BoundedGeometryCheckpoint | null;
  readonly mask: BoundedGeometryCheckpoint | null;
}
export type GeometryCheckpoint = readonly GeometryCheckpointLayer[];

export function geometryCheckpointControllers(checkpoints: readonly GeometryCheckpoint[]) {
  return geometryCheckpointSpill(
    checkpoints.flatMap(checkpoint =>
      checkpoint.flatMap(layer => [layer.source, layer.mask].filter((value): value is BoundedGeometryCheckpoint => value !== null)),
    ),
  );
}

export async function disposeGeometryCheckpoint(checkpoint: GeometryCheckpoint): Promise<void> {
  await Promise.all(checkpoint.flatMap(layer => [layer.source?.dispose(), layer.mask?.dispose()]));
}

/** Worst live GPU footprint when each verified layer replaces its predecessor before the next allocation. */
export function boundedGeometryPeakBytes(work: DocumentGeometryResourceWork, precision: 'float16' | 'uint8'): number {
  const bytes = (entry: AgentDocumentGeometryResourcePlanEntry) =>
    entry.width * entry.height * (Number(entry.source) * (precision === 'float16' ? 8 : 4) + Number(entry.mask) * 4);
  let resident = work.beforePlan.reduce((sum, entry) => sum + bytes(entry), 0);
  let peak = resident;
  work.afterPlan.forEach((entry, index) => {
    peak = Math.max(peak, resident + bytes(entry));
    resident += bytes(entry) - bytes(work.beforePlan[index]!);
  });
  if (!Number.isSafeInteger(peak) || peak < 0) throw new Error('Unsafe geometry allocation.');
  return peak + GEOMETRY_SCRATCH_BYTES;
}

function captureStripHeight(width: number, height: number, packedBytesPerPixel: number): number {
  return Math.max(1, Math.min(height, Math.floor(GEOMETRY_CHECKPOINT_STRIP_BYTES / Math.max(1, width * packedBytesPerPixel))));
}

function captureSubStripHeight(width: number, stripHeight: number): number {
  return Math.max(1, Math.min(stripHeight, Math.floor(GEOMETRY_SCRATCH_BYTES / Math.max(1, width * 16))));
}

export function estimateBoundedGeometrySteps(work: DocumentGeometryResourceWork, captureBefore: boolean): number {
  let steps = 0;
  if (captureBefore) {
    for (const entry of work.beforePlan) {
      if (entry.source) {
        const subRows = captureSubStripHeight(entry.width, captureStripHeight(entry.width, entry.height, 8));
        steps += Math.ceil(entry.height / subRows);
      }
      if (entry.mask) {
        const stripRows = captureStripHeight(entry.width, entry.height, 4);
        steps += Math.ceil(entry.height / stripRows);
      }
    }
  }
  for (let index = 0; index < work.afterPlan.length; index += 1) {
    const before = work.beforePlan[index]!;
    const after = work.afterPlan[index]!;
    const components = Number(after.source) + Number(after.mask);
    if (work.operation.kind === 'scale-image' && before.width * before.height <= 1_000_000 && after.width * after.height <= 1_000_000) {
      steps += components;
    } else {
      steps += components * Math.ceil(after.height / GEOMETRY_TRANSFORM_STRIP_ROWS);
    }
  }
  return Math.max(1, steps);
}

const VERTEX = `#version 300 es
layout(location=0) in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }`;
/** Kind 0 is the nearest-pixel resize; every other resize is `SeparableResampler`.
 * Kind 7 is `turnedCropSnapshot` in documentGeometryResources.ts, with y counted from the bottom. */
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform vec2 u_before;
uniform vec2 u_after;
uniform vec2 u_offset;
uniform vec4 u_sample_window;
uniform int u_kind;
uniform vec2 u_turn;
out vec4 outColor;
vec4 at(ivec2 p) { return texelFetch(u_source, clamp(p, ivec2(0), ivec2(u_before)-1), 0); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (u_kind == 0) {
    vec2 s = clamp((vec2(p)+0.5)*u_sample_window.zw/u_after-0.5, vec2(0), u_sample_window.zw-1.0);
    outColor = at(ivec2(u_sample_window.xy)+ivec2(floor(s+0.5)));
  } else if (u_kind == 7) {
    vec2 d = (vec2(p)+0.5)*u_sample_window.zw/u_after + u_sample_window.xy - u_before*0.5;
    vec2 s = u_before*0.5 + vec2(u_turn.x*d.x - u_turn.y*d.y, u_turn.y*d.x + u_turn.x*d.y);
    if (any(lessThan(s,vec2(0))) || any(greaterThanEqual(s,u_before))) { outColor = vec4(0); return; }
    ivec2 lo = ivec2(floor(s-0.5));
    vec2 t = s-0.5-vec2(lo);
    vec4 a = at(lo)*(1.0-t.x) + at(lo+ivec2(1,0))*t.x;
    vec4 b = at(lo+ivec2(0,1))*(1.0-t.x) + at(lo+ivec2(1,1))*t.x;
    outColor = a*(1.0-t.y) + b*t.y;
  } else {
    ivec2 s = p;
    if (u_kind == 1) s = ivec2(int(u_before.x)-1-p.x, p.y);
    if (u_kind == 2) s = ivec2(p.x, int(u_before.y)-1-p.y);
    if (u_kind == 3) s = ivec2(int(u_before.x)-1-p.y, p.x);
    if (u_kind == 4) s = ivec2(p.y, int(u_before.y)-1-p.x);
    if (u_kind == 6) s = ivec2(u_before)-1-p;
    if (u_kind == 5) s = ivec2(p.x-int(u_offset.x), int(u_before.y-u_after.y)+p.y+int(u_offset.y));
    outColor = any(lessThan(s,ivec2(0))) || any(greaterThanEqual(s,ivec2(u_before))) ? vec4(0) : at(s);
  }
}`;

interface CachedGeometryPass {
  readonly program: Program;
  readonly quad: FullscreenQuad;
  readonly framebuffer: WebGLFramebuffer;
  resampler: SeparableResampler | null;
}

const cachedPasses = new WeakMap<WebGL2RenderingContext, CachedGeometryPass>();

function acquireGeometryPass(gl: WebGL2RenderingContext): { pass: CachedGeometryPass; ephemeral: boolean } {
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  const canCache = typeof maybeGl.isProgram === 'function' && typeof maybeGl.isFramebuffer === 'function';
  if (canCache) {
    const existing = cachedPasses.get(gl);
    if (existing && !gl.isContextLost() && gl.isProgram(existing.program.handle) && gl.isFramebuffer(existing.framebuffer)) {
      return { pass: existing, ephemeral: false };
    }
    if (existing) {
      cachedPasses.delete(gl);
      try {
        gl.deleteFramebuffer(existing.framebuffer);
        existing.resampler?.destroy();
        existing.program.destroy();
        existing.quad.destroy();
      } catch {
        // Ignore teardown errors on a replaced or lost context.
      }
    }
  }
  const program = new Program(gl, VERTEX, FRAGMENT, 'bounded-document-geometry');
  let quad: FullscreenQuad | null = null;
  try {
    quad = new FullscreenQuad(gl);
    const framebuffer = gl.createFramebuffer();
    if (!framebuffer) throw new Error('Geometry framebuffer is unavailable.');
    const pass: CachedGeometryPass = { program, quad, framebuffer, resampler: null };
    if (canCache) {
      cachedPasses.set(gl, pass);
      return { pass, ephemeral: false };
    }
    return { pass, ephemeral: true };
  } catch (error) {
    quad?.destroy();
    program.destroy();
    throw error;
  }
}

function operationShaderParams(
  operation: DocumentGeometryResourceWork['operation'],
  before: AgentDocumentGeometryResourcePlanEntry,
  after: AgentDocumentGeometryResourcePlanEntry,
): { kind: number; resample: boolean; offset: readonly [number, number]; turn: readonly [number, number]; window: readonly [number, number, number, number] } {
  const sizedCrop = operation.kind === 'crop' && operation.outputSquarePixels !== undefined && operation.outputSquarePixels !== operation.width;
  const angle = operation.kind === 'crop' ? operation.angle ?? 0 : 0;
  const turned = operation.kind === 'crop' && cropResamples(operation, before);
  const kind = turned ? 7 : operation.kind === 'scale-image' || sizedCrop ? 0
    : operation.kind === 'flip-horizontal' ? 1
    : operation.kind === 'flip-vertical' ? 2
    : operation.kind === 'rotate-90-cw' ? 3
    : operation.kind === 'rotate-90-ccw' ? 4
    : operation.kind === 'rotate-180' ? 6 : 5;
  let offset: readonly [number, number] = [0, 0];
  if (operation.kind === 'crop') offset = [-operation.x, -operation.y];
  if (operation.kind === 'resize-canvas') {
    const factors = {
      'top-left': [0, 0], top: [.5, 0], 'top-right': [1, 0],
      left: [0, .5], center: [.5, .5], right: [1, .5],
      'bottom-left': [0, 1], bottom: [.5, 1], 'bottom-right': [1, 1],
    } as const;
    const factor = factors[operation.anchor];
    offset = [Math.round((after.width - before.width) * factor[0]), Math.round((after.height - before.height) * factor[1])];
  }
  return {
    kind,
    resample: kind === 0 && !(operation.kind === 'scale-image' && operation.sampling === 'nearest'),
    offset,
    turn: [Math.cos(angle), Math.sin(angle)],
    window: operation.kind === 'crop' && (sizedCrop || turned) ? [operation.x, before.height - operation.y - operation.height, operation.width, operation.height]
      : [0, 0, before.width, before.height],
  };
}

function withDrawState<T>(gl: WebGL2RenderingContext, run: () => T): T {
  const previousRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const previousDraw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
  const scissor = rememberedParameter(gl, gl.SCISSOR_BOX) as Int32Array;
  const scissorEnabled = gl.isEnabled(gl.SCISSOR_TEST);
  const blendEnabled = gl.isEnabled(gl.BLEND);
  const ditherEnabled = gl.isEnabled(gl.DITHER);
  const previousActive = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  gl.activeTexture(gl.TEXTURE0);
  const previousTexture0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  const previousProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
  try {
    return run();
  } finally {
    gl.useProgram(previousProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, previousTexture0);
    gl.activeTexture(previousActive);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousRead);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previousDraw);
    gl.viewport(viewport[0]!, viewport[1]!, viewport[2]!, viewport[3]!);
    gl.scissor(scissor[0]!, scissor[1]!, scissor[2]!, scissor[3]!);
    if (scissorEnabled) gl.enable(gl.SCISSOR_TEST); else gl.disable(gl.SCISSOR_TEST);
    if (blendEnabled) gl.enable(gl.BLEND); else gl.disable(gl.BLEND);
    if (ditherEnabled) gl.enable(gl.DITHER); else gl.disable(gl.DITHER);
  }
}

export class GeometryTextureAllocationError extends Error {
  constructor(readonly width: number, readonly height: number) { super('The GPU cannot allocate this full-precision texture.'); }
}

export class BoundedDocumentGeometry {
  constructor(private readonly gl: WebGL2RenderingContext, private readonly formats: GLTextureFormats, private readonly resources: ResourceManager) {}

  private texture(entry: AgentDocumentGeometryResourcePlanEntry, mask: boolean): Texture {
    const texture = mask ? this.resources.getMask(entry.layerId) : this.resources.getTexture(entry.layerId);
    if (!texture || texture.width !== entry.width || texture.height !== entry.height) throw new Error('Geometry resource shape changed.');
    return texture;
  }

  private create(entry: AgentDocumentGeometryResourcePlanEntry, mask: boolean): Texture {
    return new Texture(this.gl, {
      width: entry.width,
      height: entry.height,
      internalFormat: mask ? this.gl.RGBA8 : this.formats.internalFormat,
      format: this.gl.RGBA,
      type: mask ? this.gl.UNSIGNED_BYTE : this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
  }

  /** MAX_TEXTURE_SIZE does not expose ANGLE's separate per-allocation byte ceiling. */
  validateTargets(plan: readonly AgentDocumentGeometryResourcePlanEntry[]): void {
    const checked = new Set<string>();
    let largest = null as AgentDocumentGeometryResourcePlanEntry | null;
    for (const entry of plan) for (const mask of [false, true]) {
      if (!(mask ? entry.mask : entry.source)) continue;
      const key = `${entry.width}:${entry.height}:${mask}`;
      if (checked.has(key)) continue;
      checked.add(key);
      if (!largest || entry.width * entry.height > largest.width * largest.height) largest = entry;
      let texture: Texture | null = null;
      try {
        texture = this.create(entry, mask);
        if (this.gl.isContextLost() || !glCallClean(this.gl)) throw new GeometryTextureAllocationError(entry.width, entry.height);
      } finally { texture?.destroy(); }
    }
    // One boundary for every probe: error flags persist past destroy, and production blames the largest target.
    if (largest && (this.gl.isContextLost() || !glBatchClean(this.gl))) throw new GeometryTextureAllocationError(largest.width, largest.height);
  }

  matchesPlan(plan: readonly AgentDocumentGeometryResourcePlanEntry[]): boolean {
    if (this.gl.isContextLost()) return false;
    for (const entry of plan) {
      for (const mask of [false, true]) {
        if (!(mask ? entry.mask : entry.source)) continue;
        try {
          this.texture(entry, mask);
        } catch {
          return false;
        }
      }
    }
    return true;
  }

  witness(plan: readonly AgentDocumentGeometryResourcePlanEntry[]): () => boolean {
    const captured = plan.flatMap(entry => [false, true].flatMap(mask => {
      if (!(mask ? entry.mask : entry.source)) return [];
      const texture = this.texture(entry, mask);
      return [{ entry, mask, texture, generation: texture.storageMutationGeneration }];
    }));
    return () => !this.gl.isContextLost() && captured.every(item => {
      try { return this.texture(item.entry, item.mask) === item.texture && item.texture.storageMutationGeneration === item.generation; }
      catch { return false; }
    });
  }

  private readStripRect(
    framebuffer: WebGLFramebuffer,
    texture: Texture,
    mask: boolean,
    rect: { x: number; y: number; width: number; height: number },
    floatScratch: Float32Array | null,
    supportsDirectHalfRead: boolean,
  ): RawTextureTileSnapshot {
    const gl = this.gl;
    const role = mask ? 'resource-mask' : 'resource-color';
    const isHalfTarget = !mask && texture.internalFormat === gl.RGBA16F;
    const glY = rawTileGlY(texture.height, rect.y, rect.height);
    const previousRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const previousPack = rememberedParameter(gl, gl.PACK_ALIGNMENT) as number;
    try {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0);
      if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error('Geometry readback source is incomplete.');
      }
      gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
      if (!isHalfTarget) {
        const data = new Uint8Array(rect.width * rect.height * 4);
        readPixelsThroughBuffer(gl, rect.x, glY, rect.width, rect.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
        if (gl.isContextLost() || !glCallClean(gl)) throw new Error('Geometry GPU readback failed.');
        return { role, storage: 'rgba8', x: rect.x, y: rect.y, width: rect.width, height: rect.height, glY, data };
      }
      const data = new Uint16Array(rect.width * rect.height * 4);
      if (supportsDirectHalfRead) {
        readPixelsThroughBuffer(gl, rect.x, glY, rect.width, rect.height, gl.RGBA, gl.HALF_FLOAT, data);
      } else {
        const subRows = captureSubStripHeight(rect.width, rect.height);
        const scratch = floatScratch && floatScratch.length >= rect.width * subRows * 4
          ? floatScratch
          : new Float32Array(rect.width * subRows * 4);
        for (let localGlRow = 0; localGlRow < rect.height; localGlRow += subRows) {
          const rows = Math.min(subRows, rect.height - localGlRow);
          const count = rect.width * rows * 4;
          const view = scratch.subarray(0, count);
          readPixelsThroughBuffer(gl, rect.x, glY + localGlRow, rect.width, rows, gl.RGBA, gl.FLOAT, view);
          packFloat32ToHalfWords(view, data, localGlRow * rect.width * 4);
        }
      }
      if (gl.isContextLost() || !glCallClean(gl)) throw new Error('Geometry GPU readback failed.');
      return { role, storage: 'rgba16f-half', x: rect.x, y: rect.y, width: rect.width, height: rect.height, glY, data };
    } finally {
      gl.pixelStorei(gl.PACK_ALIGNMENT, previousPack);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousRead);
    }
  }

  async capture(plan: readonly AgentDocumentGeometryResourcePlanEntry[], step: () => Promise<void>): Promise<GeometryCheckpoint> {
    const gl = this.gl;
    const unchanged = this.witness(plan);
    const framebuffer = gl.createFramebuffer();
    if (!framebuffer) throw new Error('Geometry readback framebuffer is unavailable.');
    const layers: GeometryCheckpointLayer[] = [];
    let floatScratch: Float32Array | null = null;
    const fenced = typeof gl.fenceSync === 'function' && typeof gl.getBufferSubData === 'function';
    try {
      for (const entry of plan) {
        const source = entry.source ? new BoundedGeometryCheckpoint() : null;
        const mask = entry.mask ? new BoundedGeometryCheckpoint() : null;
        layers.push({ entry, source, mask });
        for (const kind of ['source', 'mask'] as const) {
          const checkpoint = kind === 'source' ? source : mask;
          if (!checkpoint) continue;
          const isMask = kind === 'mask';
          const texture = this.texture(entry, isMask);
          const isHalfTarget = !isMask && texture.internalFormat === gl.RGBA16F;
          const stripRows = captureStripHeight(entry.width, entry.height, isHalfTarget ? 8 : 4);
          let supportsDirectHalfRead = false;
          if (isHalfTarget) {
            const previousRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
            try {
              gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
              gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0);
              if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                throw new Error('Geometry readback source is incomplete.');
              }
              const readFormatKey = (gl as Partial<WebGL2RenderingContext>).IMPLEMENTATION_COLOR_READ_FORMAT;
              const readTypeKey = (gl as Partial<WebGL2RenderingContext>).IMPLEMENTATION_COLOR_READ_TYPE;
              if (readFormatKey !== undefined && readTypeKey !== undefined) {
                supportsDirectHalfRead = gl.getParameter(readFormatKey) === gl.RGBA && gl.getParameter(readTypeKey) === gl.HALF_FLOAT;
              }
            } finally {
              gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousRead);
            }
          }

          const inFlight: Array<Promise<void>> = [];
          for (let y = 0; y < entry.height; y += stripRows) {
            const height = Math.min(stripRows, entry.height - y);
            const glY = rawTileGlY(entry.height, y, height);
            let snapshot: RawTextureTileSnapshot;
            if (!isHalfTarget || supportsDirectHalfRead) {
              await step();
              const rect = { x: 0, y, width: entry.width, height };
              // The fenced read submits the whole strip in one task, so its pixels are fixed before the page runs again.
              // Keep it one submission: a strip read in slices could mix two versions of the photo into Undo.
              snapshot = fenced
                ? await captureRawTextureTileAsync(gl, texture, isMask ? 'resource-mask' : 'resource-color', rect)
                : this.readStripRect(framebuffer, texture, isMask, rect, null, supportsDirectHalfRead);
              if (!unchanged()) throw new Error('Geometry source changed.');
              // Boundary before the next yield: the compositor shares this context.
              if (gl.isContextLost() || !glBatchClean(gl)) throw new Error('Geometry GPU readback failed.');
            } else {
              const subRows = captureSubStripHeight(entry.width, height);
              const neededFloats = entry.width * subRows * 4;
              if (!floatScratch || floatScratch.length < neededFloats) {
                floatScratch = new Float32Array(neededFloats);
              }
              const data = new Uint16Array(entry.width * height * 4);
              for (let localGlRow = 0; localGlRow < height; localGlRow += subRows) {
                await step();
                const rows = Math.min(subRows, height - localGlRow);
                const view = floatScratch.subarray(0, entry.width * rows * 4);
                const previousRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
                const previousPack = rememberedParameter(gl, gl.PACK_ALIGNMENT) as number;
                try {
                  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
                  gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0);
                  gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
                  readPixelsThroughBuffer(gl, 0, glY + localGlRow, entry.width, rows, gl.RGBA, gl.FLOAT, view);
                  // Boundary before the next yield.
                  if (gl.isContextLost() || !glBatchClean(gl)) throw new Error('Geometry GPU readback failed.');
                } finally {
                  gl.pixelStorei(gl.PACK_ALIGNMENT, previousPack);
                  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousRead);
                }
                packFloat32ToHalfWords(view, data, localGlRow * entry.width * 4);
              }
              snapshot = { role: 'resource-color', storage: 'rgba16f-half', x: 0, y, width: entry.width, height, glY, data };
            }

            if (inFlight.length >= MAX_IN_FLIGHT_CHECKPOINT_WRITES) {
              await inFlight.shift()!;
            }
            inFlight.push(checkpoint.append(snapshot));
          }
          await Promise.all(inFlight);
          await checkpoint.flush();
        }
      }
      return layers;
    } catch (error) {
      await disposeGeometryCheckpoint(layers);
      throw error;
    } finally {
      gl.deleteFramebuffer(framebuffer);
    }
  }

  private resampleSmallComponentCpu(
    before: AgentDocumentGeometryResourcePlanEntry,
    after: AgentDocumentGeometryResourcePlanEntry,
    operation: DocumentGeometryResourceWork['operation'],
    input: Texture,
    output: Texture,
    isMask: boolean,
    raw: RawTextureSnapshot = captureRawTextureSnapshot(this.gl, input, isMask ? 'resource-mask' : 'resource-color'),
  ): void {
    const single = {
      beforePlan: [{ ...before, source: !isMask, mask: isMask }],
      afterPlan: [{ ...after, source: !isMask, mask: isMask }],
      operation,
    };
    const transformed = transformDocumentGeometryResourceBundle(
      single,
      { entries: [{ layerId: before.layerId, source: isMask ? null : raw, mask: isMask ? raw : null }], byteLength: raw.data.byteLength },
      64 * 1024 * 1024,
    );
    restoreRawTextureSnapshot(this.gl, output, (isMask ? transformed.entries[0]!.mask : transformed.entries[0]!.source)!, isMask ? 'resource-mask' : 'resource-color');
  }

  private drawStripIntoOutput(
    pass: CachedGeometryPass,
    input: Texture,
    output: Texture,
    before: AgentDocumentGeometryResourcePlanEntry,
    after: AgentDocumentGeometryResourcePlanEntry,
    operation: DocumentGeometryResourceWork['operation'],
    y: number,
    height: number,
    isMask: boolean,
  ): void {
    const gl = this.gl;
    const { program, quad, framebuffer } = pass;
    const params = operationShaderParams(operation, before, after);
    if (params.resample) {
      pass.resampler ??= new SeparableResampler(gl, quad, this.formats.internalFormat === gl.RGBA16F);
      const [x, windowY, width, windowHeight] = params.window;
      pass.resampler.draw({
        source: input, target: output, coverage: !isMask, window: { x, y: windowY, width, height: windowHeight },
        rows: { start: after.height - y - height, end: after.height - y },
      });
      if (gl.isContextLost() || !glCallClean(gl)) throw new Error('Geometry GPU draw failed.');
      return;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, output.handle, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw incompleteTargetError(gl, 'Geometry target is incomplete.');
    gl.disable(gl.BLEND);
    gl.disable(gl.DITHER);
    gl.viewport(0, 0, after.width, after.height);
    if (y === 0 && height === after.height) {
      gl.disable(gl.SCISSOR_TEST);
    } else {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, after.height - y - height, after.width, height);
    }
    program.use();
    input.bind(0);
    program.setUniform('u_source', { kind: 'sampler2D', value: 0 });
    program.setUniform('u_before', [before.width, before.height]);
    program.setUniform('u_after', [after.width, after.height]);
    program.setUniform('u_offset', params.offset);
    program.setUniform('u_sample_window', params.window);
    program.setUniform('u_turn', params.turn);
    program.setUniform('u_kind', { kind: 'int', value: params.kind });
    quad.drawFullscreen(program);
    if (gl.isContextLost() || !glCallClean(gl)) throw new Error('Geometry GPU draw failed.');
  }

  /** Batch boundary after GPU draws: before a layer is replaced and before any yield. */
  private assertDrawsClean(): void {
    if (this.gl.isContextLost() || !glBatchClean(this.gl)) throw new Error('Geometry GPU draw failed.');
  }

  /** Synchronous whole-layer GPU transform used by History Undo/Redo of invertible and deterministic geometry. */
  transformSync(work: DocumentGeometryResourceWork, onLayerReplaced?: (completedCount: number) => void): void {
    if (work.beforePlan.length === 0) return;
    const gl = this.gl;
    const { pass, ephemeral } = acquireGeometryPass(gl);
    try {
      for (let index = 0; index < work.beforePlan.length; index += 1) {
        const before = work.beforePlan[index]!;
        const after = work.afterPlan[index]!;
        const next: { source: Texture | null; mask: Texture | null } = { source: null, mask: null };
        try {
          // Restore the bindings while the textures that replacement retires are still live.
          withDrawState(gl, () => {
            for (const isMask of [false, true]) {
              if (!(isMask ? before.mask : before.source)) continue;
              const input = this.texture(before, isMask);
              const output = this.create(after, isMask);
              if (isMask) next.mask = output; else next.source = output;
              if (work.operation.kind === 'scale-image' && before.width * before.height <= 1_000_000 && after.width * after.height <= 1_000_000) {
                this.resampleSmallComponentCpu(before, after, work.operation, input, output, isMask);
              } else {
                this.drawStripIntoOutput(pass, input, output, before, after, isMask && work.movedMaskCrops?.get(before.layerId) || work.operation, 0, after.height, isMask);
              }
            }
          });
          this.assertDrawsClean();
          if (next.source) carryTextureBox(work.operation, before, this.texture(before, false), next.source);
          this.resources.replaceDocumentGeometryLayer(after, next.source, next.mask);
          next.source = null;
          next.mask = null;
          onLayerReplaced?.(index + 1);
        } finally {
          next.source?.destroy();
          next.mask?.destroy();
        }
      }
    } finally {
      if (ephemeral) {
        gl.deleteFramebuffer(pass.framebuffer);
        pass.resampler?.destroy();
        pass.program.destroy();
        pass.quad.destroy();
      }
    }
  }

  async transform(
    work: DocumentGeometryResourceWork,
    step: () => Promise<void>,
    onLayerReplaced?: (completedCount: number) => void,
  ): Promise<void> {
    if (work.beforePlan.length === 0) return;
    const gl = this.gl;
    const { pass, ephemeral } = acquireGeometryPass(gl);
    try {
      for (let index = 0; index < work.beforePlan.length; index += 1) {
        const before = work.beforePlan[index]!;
        const after = work.afterPlan[index]!;
        let source: Texture | null = null;
        let mask: Texture | null = null;
        const unchanged = this.witness([before]);
        try {
          for (const isMask of [false, true]) {
            if (!(isMask ? before.mask : before.source)) continue;
            const input = this.texture(before, isMask);
            const output = this.create(after, isMask);
            if (isMask) mask = output; else source = output;
            // Small layers use the double-precision twin, which History compares byte for byte.
            if (work.operation.kind === 'scale-image' && before.width * before.height <= 1_000_000 && after.width * after.height <= 1_000_000) {
              await step();
              const raw = await captureRawTextureSnapshotAsync(gl, input, isMask ? 'resource-mask' : 'resource-color');
              if (!unchanged()) throw new Error('Geometry source changed.');
              this.resampleSmallComponentCpu(before, after, work.operation, input, output, isMask, raw);
              continue;
            }
            for (let y = 0; y < after.height; y += GEOMETRY_TRANSFORM_STRIP_ROWS) {
              await step();
              const height = Math.min(GEOMETRY_TRANSFORM_STRIP_ROWS, after.height - y);
              // Restore framebuffer and texture state before yielding: the compositor shares this context.
              withDrawState(gl, () => {
                this.drawStripIntoOutput(pass, input, output, before, after, isMask && work.movedMaskCrops?.get(before.layerId) || work.operation, y, height, isMask);
              });
              // Asked after every strip, before anybody else can meet its error; the page goes on until the card has drawn it.
              if (!await gpuBatchCleanLater(gl) || gl.isContextLost()) throw new Error('Geometry GPU draw failed.');
            }
          }
          if (!unchanged()) throw new Error('Geometry source changed.');
          if (source) carryTextureBox(work.operation, before, this.texture(before, false), source);
          this.resources.replaceDocumentGeometryLayer(after, source, mask);
          source = null;
          mask = null;
          onLayerReplaced?.(index + 1);
        } finally {
          source?.destroy();
          mask?.destroy();
        }
      }
    } finally {
      if (ephemeral) {
        gl.deleteFramebuffer(pass.framebuffer);
        pass.resampler?.destroy();
        pass.program.destroy();
        pass.quad.destroy();
      }
    }
  }

  async restoreAsync(checkpoint: GeometryCheckpoint): Promise<void> {
    for (const layer of checkpoint) await this.restoreLayer(layer);
  }

  restore(checkpoint: GeometryCheckpoint, onLayerReplaced?: (completedCount: number) => void): void {
    for (let index = 0; index < checkpoint.length; index += 1) {
      this.restoreLayerSync(checkpoint[index]!);
      onLayerReplaced?.(index + 1);
    }
  }

  private restoreLayerSync(layer: GeometryCheckpointLayer): void {
    const source = layer.source ? this.create(layer.entry, false) : null;
    const mask = layer.mask ? this.create(layer.entry, true) : null;
    try {
      if (layer.source) {
        const tiles: RawTextureTileSnapshot[] = [];
        layer.source.forEach(tile => tiles.push(tile));
        restoreRawTextureTiles(this.gl, source!, 'resource-color', tiles);
      }
      if (layer.mask) {
        const tiles: RawTextureTileSnapshot[] = [];
        layer.mask.forEach(tile => tiles.push(tile));
        restoreRawTextureTiles(this.gl, mask!, 'resource-mask', tiles);
      }
      if (this.gl.isContextLost() || !glBatchClean(this.gl)) {
        throw new Error('Geometry Undo texture upload failed.');
      }
      this.resources.replaceDocumentGeometryLayer(layer.entry, source, mask);
    } catch (error) {
      source?.destroy();
      mask?.destroy();
      throw error;
    }
  }

  private async restoreLayer(layer: GeometryCheckpointLayer): Promise<void> {
    const source = layer.source ? this.create(layer.entry, false) : null;
    const mask = layer.mask ? this.create(layer.entry, true) : null;
    try {
      if (layer.source) {
        await layer.source.forEachAsync(tile => restoreRawTextureTiles(this.gl, source!, 'resource-color', [tile]));
      }
      if (layer.mask) {
        await layer.mask.forEachAsync(tile => restoreRawTextureTiles(this.gl, mask!, 'resource-mask', [tile]));
      }
      if (this.gl.isContextLost() || !glBatchClean(this.gl)) {
        throw new Error('Geometry rollback texture upload failed.');
      }
      this.resources.replaceDocumentGeometryLayer(layer.entry, source, mask);
    } catch (error) {
      source?.destroy();
      mask?.destroy();
      throw error;
    }
  }

  private matchesTile(framebuffer: WebGLFramebuffer, texture: Texture, mask: boolean, tile: RawTextureTileSnapshot): boolean {
    const captured = compactGeometryTile(
      this.readStripRect(framebuffer, texture, mask, { x: tile.x, y: tile.y, width: tile.width, height: tile.height }, null, false),
    );
    return rawTextureTilesEqual([tile], [captured]);
  }

  matches(checkpoint: GeometryCheckpoint): boolean {
    const framebuffer = this.gl.createFramebuffer();
    if (!framebuffer) return false;
    try {
      let equal = true;
      for (const layer of checkpoint) for (const kind of ['source', 'mask'] as const) {
        const retained = layer[kind];
        if (!retained || !equal) continue;
        const texture = this.texture(layer.entry, kind === 'mask');
        retained.forEach(tile => {
          if (equal && !this.matchesTile(framebuffer, texture, kind === 'mask', tile)) equal = false;
        });
      }
      // One boundary for every tile read: a failed read throws rather than passing as a mismatch or a match.
      if (this.gl.isContextLost() || !glBatchClean(this.gl)) throw new Error('Geometry GPU readback failed.');
      return equal;
    } finally {
      this.gl.deleteFramebuffer(framebuffer);
    }
  }

  async matchesAsync(checkpoint: GeometryCheckpoint): Promise<boolean> {
    const framebuffer = this.gl.createFramebuffer();
    if (!framebuffer) return false;
    try {
      for (const layer of checkpoint) for (const kind of ['source', 'mask'] as const) {
        const retained = layer[kind];
        if (!retained) continue;
        const texture = this.texture(layer.entry, kind === 'mask');
        let equal = true;
        await retained.forEachAsync(tile => {
          if (!equal) return;
          if (!this.matchesTile(framebuffer, texture, kind === 'mask', tile)) equal = false;
          // forEachAsync may yield after any tile: drain before it does.
          if (this.gl.isContextLost() || !glBatchClean(this.gl)) throw new Error('Geometry GPU readback failed.');
        });
        if (!equal) return false;
      }
      return true;
    } finally {
      this.gl.deleteFramebuffer(framebuffer);
    }
  }
}
