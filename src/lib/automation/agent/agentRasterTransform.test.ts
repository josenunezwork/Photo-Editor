import { describe, expect, it } from 'vitest';

import {
  AGENT_RASTER_TRANSFORM_LIMITS_V1,
  AGENT_RASTER_TRANSFORM_OPERATIONS_V1,
  AGENT_RASTER_TRANSFORM_TOOL_V1,
  parseAgentRasterTransformV1,
} from './agentRasterTransform';

describe('agent raster transform DTO', () => {
  it('exposes only opaque-handle raster flips', () => {
    expect(AGENT_RASTER_TRANSFORM_TOOL_V1).toBe('gimpshop.transform_raster_layer');
    expect(AGENT_RASTER_TRANSFORM_OPERATIONS_V1).toEqual(['flip-horizontal', 'flip-vertical']);
    expect(Object.isFrozen(AGENT_RASTER_TRANSFORM_OPERATIONS_V1)).toBe(true);
    expect(Object.isFrozen(AGENT_RASTER_TRANSFORM_LIMITS_V1)).toBe(true);
    expect(parseAgentRasterTransformV1({ layer: 'layer-1', operation: 'flip-horizontal' })).toEqual({ layer: 'layer-1', operation: 'flip-horizontal' });
    expect(parseAgentRasterTransformV1(Object.assign(Object.create(null), { layer: 'layer-256', operation: 'flip-vertical' }))).toEqual({ layer: 'layer-256', operation: 'flip-vertical' });
  });

  it('rejects authority, coordinates, paths, masks, rotation, and graph-unobservable handles', () => {
    const valid = { layer: 'layer-1', operation: 'flip-horizontal' };
    for (const source of [
      { ...valid, layerId: 'private-layer-id' },
      { ...valid, documentId: 'private-document-id' },
      { ...valid, x: 10 },
      { ...valid, rotation: 90 },
      { ...valid, operation: 'rotate' },
      { ...valid, mask: [] },
      { ...valid, path: '/private/file.psd' },
      { ...valid, authority: true },
      { ...valid, layer: 'layer-257' },
      { ...valid, layer: 'layer-0001' },
      { ...valid, layer: 'layer-0' },
      { ...valid, layer: 'private-layer-id' },
    ]) expect(parseAgentRasterTransformV1(source)).toBeNull();
  });

  it('does not invoke getters and rejects inherited, hidden, symbol, and non-enumerable fields', () => {
    let reads = 0;
    const accessor = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(accessor, 'layer', { enumerable: true, get: () => { reads += 1; return 'layer-1'; } });
    Object.defineProperty(accessor, 'operation', { enumerable: true, value: 'flip-horizontal' });
    expect(parseAgentRasterTransformV1(accessor)).toBeNull();
    expect(reads).toBe(0);

    expect(parseAgentRasterTransformV1(Object.create({ layer: 'layer-1', operation: 'flip-horizontal' }))).toBeNull();
    const hidden = { layer: 'layer-1', operation: 'flip-horizontal' } as Record<string, unknown>;
    Object.defineProperty(hidden, 'documentId', { enumerable: false, value: 'private-document-id' });
    expect(parseAgentRasterTransformV1(hidden)).toBeNull();
    const nonEnumerable = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(nonEnumerable, 'layer', { enumerable: false, value: 'layer-1' });
    Object.defineProperty(nonEnumerable, 'operation', { enumerable: true, value: 'flip-horizontal' });
    expect(parseAgentRasterTransformV1(nonEnumerable)).toBeNull();
    const symbol = { layer: 'layer-1', operation: 'flip-horizontal' } as Record<PropertyKey, unknown>;
    symbol[Symbol('authority')] = true;
    expect(parseAgentRasterTransformV1(symbol)).toBeNull();
  });

  it('fails closed when a proxy throws during structural inspection', () => {
    const hostile = new Proxy({}, { getPrototypeOf() { throw new Error('must not escape'); } });
    expect(parseAgentRasterTransformV1(hostile)).toBeNull();
  });
});
