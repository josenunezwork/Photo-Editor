import type { RgbCrop, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_UPSCALE_COPY } from '@/lib/automation/generalImage/upscale';
import { assetSourcePlugin } from './assetSource';
import { fillSourcePlugin } from './fillSource';
import { generativeSourcePlugin } from './generativeSource';
import { inpaintSourcePlugin } from './inpaintSource';
import { opSourcePlugin } from './opSource';
import {
  clampCropToMatte,
  describeSourceKind,
  sourceChangesAlpha,
  SourceUnavailableError,
  type SourceExecutionContext,
  type SourcePlugin,
} from './types';

/**
 * Extensible registry of `SourcePlugin` producers. Every execution passes through
 * `clampCropToMatte` so no built-in or registered plugin can ever write outside `alpha`.
 */
export class SourceRegistry {
  private readonly plugins: SourcePlugin[];

  constructor(initial: readonly SourcePlugin[] = DEFAULT_SOURCE_PLUGINS) {
    this.plugins = [...initial];
  }

  /** Registers a custom Source plugin ahead of built-ins so extensions need not modify the core flow. */
  register(plugin: SourcePlugin): void {
    const existing = this.plugins.findIndex(p => p.id === plugin.id);
    if (existing >= 0) this.plugins.splice(existing, 1);
    this.plugins.unshift(plugin);
  }

  listPlugins(): readonly SourcePlugin[] {
    return Object.freeze([...this.plugins]);
  }

  async run(
    source: Source,
    rgbCrop: RgbCrop,
    alpha: Uint8Array,
    ring: Uint8Array,
    ctx: SourceExecutionContext = {},
  ): Promise<RgbCrop> {
    const expectedPixels = rgbCrop.width * rgbCrop.height;
    if (rgbCrop.data.length !== expectedPixels * 4) {
      throw new RangeError('rgbCrop.data byte length does not match rgbCrop dimensions.');
    }
    if (alpha.length !== expectedPixels || ring.length !== expectedPixels) {
      throw new RangeError('alpha and ring lengths must match rgbCrop dimensions.');
    }
    const plugin = this.plugins.find(entry => entry.canHandle(source));
    if (!plugin) {
      throw new SourceUnavailableError(describeSourceKind(source), `No Source plugin handles ${describeSourceKind(source)}.`);
    }
    if ('op' in source && source.op === 'upscale') {
      const { roi, width, height } = rgbCrop;
      const photo = ctx.fullPhoto;
      if (!photo || roi.x !== 0 || roi.y !== 0 || photo.width !== width || photo.height !== height
        || alpha.some(value => value !== 255)) {
        throw new SourceUnavailableError('op:upscale', GENERAL_IMAGE_UPSCALE_COPY.scope);
      }
      // Geometry has no same-grid exterior to composite. Only a fully admitted photo can reach it.
      return plugin.execute(source, rgbCrop, alpha, ring, ctx);
    }
    const produced = await plugin.execute(source, rgbCrop, alpha, ring, ctx);
    // Device arithmetic lock: a Source cannot write any byte outside `alpha`.
    return clampCropToMatte(rgbCrop, produced, alpha, {
      preserveAlpha: !sourceChangesAlpha(source),
      linearBlend: true,
      // A removal replaces its whole matte (no inward ramp that leaves the removed object's rim) and writes nothing outside it.
      fullReplace: ('op' in source && source.op === 'remove-mark') || 'inpaint' in source,
    });
  }
}

export const DEFAULT_SOURCE_PLUGINS: readonly SourcePlugin[] = Object.freeze([
  fillSourcePlugin,
  assetSourcePlugin,
  opSourcePlugin,
  inpaintSourcePlugin,
  generativeSourcePlugin,
]);

export const defaultSourceRegistry = new SourceRegistry();

/** Executes a `Source` with optional worker/asset/provider ports and enforces zero outside-matte delta. */
export async function runSourceWithContext(
  source: Source,
  rgbCrop: RgbCrop,
  alpha: Uint8Array,
  ring: Uint8Array,
  ctx: SourceExecutionContext = {},
  registry: SourceRegistry = defaultSourceRegistry,
): Promise<RgbCrop> {
  return registry.run(source, rgbCrop, alpha, ring, ctx);
}

/** Standard §3 `RunSourceFn` entry point using the default device Source registry. */
export const runSource: RunSourceFn = (
  source: Source,
  rgbCrop: RgbCrop,
  alpha: Uint8Array,
  ring: Uint8Array,
): Promise<RgbCrop> => runSourceWithContext(source, rgbCrop, alpha, ring);
