import { expect, it } from 'vitest';
import { applyHomography, invertHomography } from '@/lib/homography';
import { planDocumentGeometry, type DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { composeHomography, layerUnitMap, addAdjustments } from '@/model/AdjustmentArea';
import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { layerQuadFromCorners } from '@/lib/layer/layerQuad';
const W = 160, H = 120;
const words = { content: 'Hi', x: 4, y: 4, fontSize: 12, fontFamily: 'Arial', color: '#000000', align: 'left', bold: false, italic: false, letterSpacing: 0, lineHeight: 1.2, boxWidth: 8 };
const base = (id: string, o: Partial<Layer>) => ({ ...createRasterLayer({ id, name: id, width: 80, height: 50, offset: { x: 20, y: 30 } }), ...o }) as Layer;
const quad = layerQuadFromCorners([{ x: 20, y: 20 }, { x: 110, y: 30 }, { x: 100, y: 90 }, { x: 15, y: 80 }])!;
const layers = () => [base('plain', {}), base('turned', { rotation: 0.4 }), base('scaled', { size: { w: 40, h: 70 }, rotation: -1 }), base('quad', { quad }),
  base('text', { text: words as never, rotation: 0.2 }), base('textquad', { text: words as never, quad }),
  createAdjustmentLayer({ id: 'adj', name: 'adj', width: W, height: H, effects: [] }), createGroupLayer({ id: 'grp', name: 'grp', width: W, height: H })];
const ops: [string, DocumentGeometryOperation, (p: { x: number; y: number }) => { x: number; y: number }][] = [
  ['cw', { kind: 'rotate-90-cw' }, p => ({ x: H - p.y, y: p.x })], ['ccw', { kind: 'rotate-90-ccw' }, p => ({ x: p.y, y: W - p.x })],
  ['180', { kind: 'rotate-180' }, p => ({ x: W - p.x, y: H - p.y })], ['fh', { kind: 'flip-horizontal' }, p => ({ x: W - p.x, y: p.y })],
  ['fv', { kind: 'flip-vertical' }, p => ({ x: p.x, y: H - p.y })], ['crop', { kind: 'crop', x: 10, y: 20, width: 100, height: 80 }, p => ({ x: p.x - 10, y: p.y - 20 })],
  ['canvas', { kind: 'resize-canvas', width: 200, height: 180, anchor: 'bottom-right' }, p => ({ x: p.x + 40, y: p.y + 60 })],
  ['scale', { kind: 'scale-image', width: 320, height: 360 }, p => ({ x: p.x * 2, y: p.y * 3 })], ['scaleu', { kind: 'scale-image', width: 320, height: 240 }, p => ({ x: p.x * 2, y: p.y * 2 })],
];
const where = (d: Document, l: Layer) => { const inv = invertHomography(l.effects[0]!.area!.map)!; const m = composeHomography(layerUnitMap(l, d.width, d.height), inv);
  return [{ x: 30, y: 40 }, { x: 60, y: 40 }, { x: 60, y: 70 }, { x: 30, y: 70 }].map(p => applyHomography(m, p)!); };
const cases = ops.flatMap(o => layers().map(l => [o[0], l.id, o, l] as const));
/** One layer of every kind under every document operation: the area stays on the same part of the picture. */
it.each(cases)('%s on %s keeps the area on the same part of the picture', (_o, _l, [, op, move], layer) => {
  let d: Document = { ...createDocument({ id: 'd', name: 'D', width: W, height: H, layers: [layer], activeLayerId: layer.id }), selection: rasterizeRectangle({ x: 30, y: 40, w: 30, h: 30 }, { width: W, height: H, antialias: false }) };
  const a = addAdjustments(d, layer.id, [createNewAdjustmentNode('exposure')]); if (!a.ok) throw new Error(a.message); d = a.document;
  const plan = planDocumentGeometry({ ...d, selection: null }, op); if (plan.kind !== 'planned') throw new Error(plan.kind);
  const got = where(plan.after, plan.after.layers.find(l => l.id === layer.id)!); const want = where(d, d.layers[0]!).map(move);
  got.forEach((p, i) => { expect(Math.abs(p.x - want[i]!.x)).toBeLessThan(0.6); expect(Math.abs(p.y - want[i]!.y)).toBeLessThan(0.6); });
});
