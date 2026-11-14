import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, createTextContent } from '@/model/Layer';

/** Seven editable baseline layers exercise composition without flattening any source. */
export function layeredBackdropFixture(width = 24, height = 16) {
  const raster = (id: string) => createRasterLayer({ id, name: id, width, height });
  const base = raster('base');
  const group = createGroupLayer({ id: 'group', name: 'Group', width, height });
  const screen = { ...raster('screen'), parentId: group.id, blendMode: 'screen' as const, opacity: 0.3 };
  const soft = { ...raster('soft'), blendMode: 'soft-light' as const, opacity: 0.4 };
  soft.styles = [{ id: 'stroke', type: 'stroke', enabled: true, params: { width: 2, placement: 'inside', color: '#306090', opacity: 0.5 } }];
  const text = { ...raster('text'), text: { ...createTextContent(width, height), content: 'Still editable', fontSize: 8 }, opacity: 0.3 };
  const masked = { ...raster('masked'), hasMask: true, opacity: 0.2 };
  const hidden = { ...raster('hidden'), visible: false, locked: true };
  return createDocument({ id: 'layered-photo', name: 'Seven-layer photo', width, height,
    layers: [base, group, screen, soft, text, masked, hidden], activeLayerId: text.id });
}
