import { describe, expect, it } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { adjustmentBeforePeek } from './useAdjustmentBeforePeek';

describe('selected adjustment before view', () => {
  it('bypasses only the selected enabled node without changing the source document', () => {
    const selected = createAdjustmentNode('exposure');
    const other = createAdjustmentNode('sharpen');
    const layer = createRasterLayer({ name: 'Photo', width: 40, height: 30 });
    layer.effects = [selected, other];
    const source = createDocument({ name: 'Photo', width: 40, height: 30, layers: [layer] });
    const witness = JSON.stringify(source);
    const peek = adjustmentBeforePeek(source, selected.id)!;
    expect(peek.source).toBe(source);
    expect(peek.before.layers[0]!.effects[0]!.enabled).toBe(false);
    expect(peek.before.layers[0]!.effects[1]).toBe(other);
    expect(JSON.stringify(source)).toBe(witness);
    expect(adjustmentBeforePeek(source, 'missing')).toBeNull();
    expect(adjustmentBeforePeek(peek.before, selected.id)).toBeNull();
  });
});
