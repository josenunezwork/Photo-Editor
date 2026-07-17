import { createDocument, type CreateDocumentOptions, type Document } from '@/model/Document';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createRasterLayer,
  type AdjustmentLayerOptions,
  type GroupLayerOptions,
  type Layer,
  type RasterLayerOptions,
} from '@/model/Layer';

/**
 * Shared Document/Layer fixture builders for unit tests.
 *
 * These thin wrappers apply a 10x10 default size (and placeholder names) on top of the
 * real `createRasterLayer` / `createGroupLayer` / `createAdjustmentLayer` / `createDocument`
 * constructors, so call sites only spell out the fields a test actually cares about. Every
 * default is overridable, so the produced model objects are identical to calling the
 * underlying constructor directly with the merged options.
 */

export function makeRasterLayer(overrides: Partial<RasterLayerOptions> = {}): Layer {
  return createRasterLayer({ name: 'Layer', width: 10, height: 10, ...overrides });
}

export function makeGroupLayer(overrides: Partial<GroupLayerOptions> = {}): Layer {
  return createGroupLayer({ name: 'Group', width: 10, height: 10, ...overrides });
}

export function makeAdjustmentLayer(overrides: Partial<AdjustmentLayerOptions> = {}): Layer {
  return createAdjustmentLayer({ name: 'Adjustment', width: 10, height: 10, effects: [], ...overrides });
}

export function makeSingleLayerDocument(
  layerOverrides: Partial<RasterLayerOptions> = {},
  docOverrides: Partial<CreateDocumentOptions> = {},
): Document {
  const layer = makeRasterLayer(layerOverrides);

  return createDocument({
    name: 'Document',
    width: 10,
    height: 10,
    layers: [layer],
    activeLayerId: layer.id,
    ...docOverrides,
  });
}
