import type { DocumentGeometryResourceWork } from './documentGeometryResources';
import { transformDocumentGeometryResourceBundle } from './documentGeometryResources';
import type { AgentDocumentGeometryResourcePlanEntry } from './agentDocumentGeometryResources';
import type { ResourceManager } from './ResourceManager';
import type { GLTextureFormats } from './gl/context';
import { Texture } from './gl/texture';
import { Program } from './gl/program';
import { FullscreenQuad } from './gl/quad';
import { captureRawTextureSnapshot, restoreRawTextureSnapshot } from './gl/rawTextureSnapshot';
import { captureRawTextureTiles, restoreRawTextureTiles, rawTextureTilesEqual, type RawTextureTileSnapshot } from './gl/rawTextureTileSnapshot';
import { BoundedGeometryCheckpoint, compactGeometryTile, geometryCheckpointSpill } from './boundedGeometryCheckpoint';

export const GEOMETRY_TILE_SIZE = 256;
export const GEOMETRY_SCRATCH_BYTES = GEOMETRY_TILE_SIZE ** 2 * 16 * 8;
export interface GeometryCheckpointLayer {
  readonly entry: AgentDocumentGeometryResourcePlanEntry;
  readonly source: BoundedGeometryCheckpoint | null;
  readonly mask: BoundedGeometryCheckpoint | null;
}
export type GeometryCheckpoint = readonly GeometryCheckpointLayer[];

export function geometryCheckpointControllers(checkpoints: readonly GeometryCheckpoint[]) {
  return geometryCheckpointSpill(checkpoints.flatMap(checkpoint => checkpoint.flatMap(layer => [layer.source, layer.mask].filter((value): value is BoundedGeometryCheckpoint => value !== null))));
}
export function disposeGeometryCheckpoint(checkpoint: GeometryCheckpoint): void {
  for (const layer of checkpoint) { layer.source?.dispose(); layer.mask?.dispose(); }
}

/** Worst live GPU footprint when each verified layer replaces its predecessor before the next allocation. */
export function boundedGeometryPeakBytes(work: DocumentGeometryResourceWork, precision: 'float16' | 'uint8'): number {
  const bytes = (entry: AgentDocumentGeometryResourcePlanEntry) => entry.width * entry.height * (Number(entry.source) * (precision === 'float16' ? 8 : 4) + Number(entry.mask) * 4);
  let resident = work.beforePlan.reduce((sum, entry) => sum + bytes(entry), 0);
  let peak = resident;
  work.afterPlan.forEach((entry, index) => {
    peak = Math.max(peak, resident + bytes(entry));
    resident += bytes(entry) - bytes(work.beforePlan[index]!);
  });
  if (!Number.isSafeInteger(peak) || peak < 0) throw new Error('Unsafe geometry allocation.');
  return peak + GEOMETRY_SCRATCH_BYTES;
}

const VERTEX = `#version 300 es
layout(location=0) in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }`;
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform vec2 u_before;
uniform vec2 u_after;
uniform vec2 u_offset;
uniform int u_kind;
uniform int u_nearest;
out vec4 outColor;
vec4 at(ivec2 p) { return texelFetch(u_source, clamp(p, ivec2(0), ivec2(u_before)-1), 0); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (u_kind == 0) {
    vec2 s = clamp((vec2(p)+0.5)*u_before/u_after-0.5, vec2(0), u_before-1.0);
    if (u_nearest == 1) { outColor = at(ivec2(floor(s+0.5))); return; }
    ivec2 lo = ivec2(floor(s));
    vec2 t = s-vec2(lo);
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
    return new Texture(this.gl, { width: entry.width, height: entry.height, internalFormat: mask ? this.gl.RGBA8 : this.formats.internalFormat,
      format: this.gl.RGBA, type: mask ? this.gl.UNSIGNED_BYTE : this.formats.type, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE });
  }
  /** MAX_TEXTURE_SIZE does not expose ANGLE's separate per-allocation byte ceiling. */
  validateTargets(plan: readonly AgentDocumentGeometryResourcePlanEntry[]): void {
    const checked = new Set<string>();
    for (const entry of plan) for (const mask of [false, true]) {
      if (!(mask ? entry.mask : entry.source)) continue;
      const key = `${entry.width}:${entry.height}:${mask}`;
      if (checked.has(key)) continue;
      checked.add(key);
      let texture: Texture | null = null;
      try {
        texture = this.create(entry, mask);
        if (this.gl.isContextLost() || this.gl.getError() !== this.gl.NO_ERROR) throw new GeometryTextureAllocationError(entry.width, entry.height);
      } finally { texture?.destroy(); }
    }
  }

  private *rects(entry: AgentDocumentGeometryResourcePlanEntry) {
    for (let y = 0; y < entry.height; y += GEOMETRY_TILE_SIZE) for (let x = 0; x < entry.width; x += GEOMETRY_TILE_SIZE) {
      yield { x, y, width: Math.min(GEOMETRY_TILE_SIZE, entry.width - x), height: Math.min(GEOMETRY_TILE_SIZE, entry.height - y) };
    }
  }
  private captureTile(texture: Texture, mask: boolean, rect: { x: number; y: number; width: number; height: number }) {
    return compactGeometryTile(captureRawTextureTiles(this.gl, texture, mask ? 'resource-mask' : 'resource-color', [rect], { preferHalfFloat: true })[0]!);
  }
  private matchesTile(texture: Texture, mask: boolean, tile: RawTextureTileSnapshot): boolean {
    return rawTextureTilesEqual([tile], [this.captureTile(texture, mask, tile)]);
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

  async capture(plan: readonly AgentDocumentGeometryResourcePlanEntry[], step: () => Promise<void>): Promise<GeometryCheckpoint> {
    const layers: GeometryCheckpointLayer[] = [];
    try {
      for (const entry of plan) {
        const source = entry.source ? new BoundedGeometryCheckpoint() : null;
        const mask = entry.mask ? new BoundedGeometryCheckpoint() : null;
        layers.push({ entry, source, mask });
        for (const kind of ['source', 'mask'] as const) {
          const checkpoint = kind === 'source' ? source : mask;
          if (!checkpoint) continue;
          const texture = this.texture(entry, kind === 'mask');
          for (const rect of this.rects(entry)) {
            await step();
            await checkpoint.append(this.captureTile(texture, kind === 'mask', rect));
          }
        }
      }
      return layers;
    } catch (error) { disposeGeometryCheckpoint(layers); throw error; }
  }

  async transform(work: DocumentGeometryResourceWork, step: () => Promise<void>): Promise<void> {
    const gl = this.gl;
    const program = new Program(gl, VERTEX, FRAGMENT, 'bounded-document-geometry');
    const quad = new FullscreenQuad(gl);
    const framebuffer = gl.createFramebuffer();
    if (!framebuffer) { program.destroy(); quad.destroy(); throw new Error('Geometry framebuffer is unavailable.'); }
    try {
      for (let index = 0; index < work.beforePlan.length; index++) {
        const before = work.beforePlan[index]!;
        const after = work.afterPlan[index]!;
        let source: Texture | null = null;
        let mask: Texture | null = null;
        try {
          for (const isMask of [false, true]) {
            if (!(isMask ? before.mask : before.source)) continue;
            const input = this.texture(before, isMask);
            const output = this.create(after, isMask);
            if (isMask) mask = output; else source = output;
            // Preserve the established double-precision resampler byte-for-byte on small documents.
            if (before.width * before.height <= 1_000_000 && after.width * after.height <= 1_000_000) {
              const raw = captureRawTextureSnapshot(gl, input, isMask ? 'resource-mask' : 'resource-color');
              const single = { beforePlan: [{ ...before, source: !isMask, mask: isMask }], afterPlan: [{ ...after, source: !isMask, mask: isMask }], operation: work.operation };
              const transformed = transformDocumentGeometryResourceBundle(single, { entries: [{ layerId: before.layerId, source: isMask ? null : raw, mask: isMask ? raw : null }], byteLength: raw.data.byteLength }, 64 * 1024 * 1024);
              restoreRawTextureSnapshot(gl, output, (isMask ? transformed.entries[0]!.mask : transformed.entries[0]!.source)!, isMask ? 'resource-mask' : 'resource-color');
              continue;
            }
            const operation = work.operation;
            const kind = operation.kind === 'scale-image' ? 0 : operation.kind === 'flip-horizontal' ? 1 : operation.kind === 'flip-vertical' ? 2 : operation.kind === 'rotate-90-cw' ? 3 : operation.kind === 'rotate-90-ccw' ? 4 : operation.kind === 'rotate-180' ? 6 : 5;
            let offset: readonly [number, number] = [0, 0];
            if (operation.kind === 'crop') offset = [-operation.x, -operation.y];
            if (operation.kind === 'resize-canvas') {
              const factors = { 'top-left': [0, 0], top: [.5, 0], 'top-right': [1, 0], left: [0, .5], center: [.5, .5], right: [1, .5], 'bottom-left': [0, 1], bottom: [.5, 1], 'bottom-right': [1, 1] } as const;
              const factor = factors[operation.anchor];
              offset = [Math.round((after.width - before.width) * factor[0]), Math.round((after.height - before.height) * factor[1])];
            }
            for (const rect of this.rects(after)) {
              await step();
              // Restore framebuffer state before yielding: the compositor shares this context.
              const previousRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
              const previousDraw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
              const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
              const scissor = gl.getParameter(gl.SCISSOR_BOX) as Int32Array;
              const scissorEnabled = gl.isEnabled(gl.SCISSOR_TEST);
              const blendEnabled = gl.isEnabled(gl.BLEND);
              const ditherEnabled = gl.isEnabled(gl.DITHER);
              try {
                gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
                gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, output.handle, 0);
                if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Geometry target is incomplete.');
                gl.disable(gl.BLEND); gl.disable(gl.DITHER); gl.enable(gl.SCISSOR_TEST);
                gl.viewport(0, 0, after.width, after.height);
                gl.scissor(rect.x, after.height - rect.y - rect.height, rect.width, rect.height);
                program.use(); input.bind(0);
                program.setUniform('u_source', { kind: 'sampler2D', value: 0 });
                program.setUniform('u_before', [before.width, before.height]);
                program.setUniform('u_after', [after.width, after.height]);
                program.setUniform('u_offset', offset);
                program.setUniform('u_kind', { kind: 'int', value: kind });
                program.setUniform('u_nearest', { kind: 'int', value: operation.kind === 'scale-image' && operation.sampling === 'nearest' ? 1 : 0 });
                quad.drawFullscreen(program);
                if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error('Geometry GPU draw failed.');
              } finally {
                gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousRead); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previousDraw);
                gl.viewport(viewport[0]!, viewport[1]!, viewport[2]!, viewport[3]!);
                gl.scissor(scissor[0]!, scissor[1]!, scissor[2]!, scissor[3]!);
                if (!scissorEnabled) gl.disable(gl.SCISSOR_TEST);
                if (blendEnabled) gl.enable(gl.BLEND);
                if (ditherEnabled) gl.enable(gl.DITHER);
              }
            }
          }
          this.resources.replaceDocumentGeometryLayer(after, source, mask);
          source = null; mask = null;
        } finally { source?.destroy(); mask?.destroy(); }
      }
    } finally { gl.deleteFramebuffer(framebuffer); program.destroy(); quad.destroy(); }
  }

  async restoreAsync(checkpoint: GeometryCheckpoint): Promise<void> {
    for (const layer of checkpoint) await this.restoreLayer(layer);
  }
  restore(checkpoint: GeometryCheckpoint): void {
    for (const layer of checkpoint) this.restoreLayerSync(layer);
  }
  private restoreLayerSync(layer: GeometryCheckpointLayer): void {
    const source = layer.source ? this.create(layer.entry, false) : null;
    const mask = layer.mask ? this.create(layer.entry, true) : null;
    try {
      layer.source?.forEach(tile => this.writeChecked(source!, false, tile));
      layer.mask?.forEach(tile => this.writeChecked(mask!, true, tile));
      this.resources.replaceDocumentGeometryLayer(layer.entry, source, mask);
    } catch (error) { source?.destroy(); mask?.destroy(); throw error; }
  }
  private async restoreLayer(layer: GeometryCheckpointLayer): Promise<void> {
    const source = layer.source ? this.create(layer.entry, false) : null;
    const mask = layer.mask ? this.create(layer.entry, true) : null;
    try {
      if (layer.source) await layer.source.forEachAsync(tile => this.writeChecked(source!, false, tile));
      if (layer.mask) await layer.mask.forEachAsync(tile => this.writeChecked(mask!, true, tile));
      this.resources.replaceDocumentGeometryLayer(layer.entry, source, mask);
    } catch (error) { source?.destroy(); mask?.destroy(); throw error; }
  }
  private writeChecked(texture: Texture, mask: boolean, tile: RawTextureTileSnapshot): void {
    restoreRawTextureTiles(this.gl, texture, mask ? 'resource-mask' : 'resource-color', [tile]);
    if (!this.matchesTile(texture, mask, tile)) throw new Error('Geometry Undo tile did not restore exactly.');
  }
  matches(checkpoint: GeometryCheckpoint): boolean {
    for (const layer of checkpoint) for (const kind of ['source', 'mask'] as const) {
      const retained = layer[kind];
      if (!retained) continue;
      const texture = this.texture(layer.entry, kind === 'mask');
      let equal = true;
      retained.forEach(tile => { if (!this.matchesTile(texture, kind === 'mask', tile)) equal = false; });
      if (!equal) return false;
    }
    return true;
  }
  async matchesAsync(checkpoint: GeometryCheckpoint): Promise<boolean> {
    for (const layer of checkpoint) for (const kind of ['source', 'mask'] as const) {
      const retained = layer[kind];
      if (!retained) continue;
      const texture = this.texture(layer.entry, kind === 'mask');
      let equal = true;
      await retained.forEachAsync(tile => { if (!this.matchesTile(texture, kind === 'mask', tile)) equal = false; });
      if (!equal) return false;
    }
    return true;
  }
}
