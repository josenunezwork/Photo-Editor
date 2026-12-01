import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { CreativeAssignmentOperationValueV1 as Operation } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';

export interface ToneRegion {
  readonly id: 'subject' | 'backdrop';
  readonly operations: readonly Operation[];
}

export function catalogueToneDocument(width: number, height: number, operations: readonly Operation[], regions: readonly ToneRegion[] = []) {
  const nodes = (ops: readonly Operation[], prefix: string) => ops.map((op, i) => {
    const node = mapCreativeAssignmentTreatmentV1(op, `${prefix}-${i}`);
    if (!node) throw new Error('Unsupported tone operation');
    return node;
  });
  const source = createRasterLayer({ id: 'source', name: 'Source', width, height });
  source.effects = nodes(operations, 'tone');
  const layers = regions.map(region => ({
    ...createAdjustmentLayer({ id: region.id, name: region.id === 'subject' ? 'Product tone' : 'Backdrop tone',
      width, height, effects: nodes(region.operations, region.id) }),
    hasMask: true,
  }));
  return createDocument({ id: 'catalogue-tone', name: 'Catalogue tone', width, height, layers: [source, ...layers] });
}
