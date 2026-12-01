import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import type { GeometryCheckpoint } from '@/engine/boundedDocumentGeometry';
import type { DocumentGeometryResourceWork } from '@/engine/documentGeometryResources';
import { planDocumentGeometry, type DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { executeBoundedGeometry } from './boundedGeometryTransaction';

const store = useEditorStore.getState;

function fakeRuntime() {
  const checkpoint: GeometryCheckpoint = [];
  const adapter = {
    validateTargets: vi.fn(),
    capture: vi.fn().mockResolvedValue(checkpoint),
    transform: vi.fn(async (work: DocumentGeometryResourceWork, _step: unknown, onLayerReplaced?: (count: number) => void) => {
      onLayerReplaced?.(work.beforePlan.length);
    }),
    transformSync: vi.fn((work: DocumentGeometryResourceWork, onLayerReplaced?: (count: number) => void) => {
      onLayerReplaced?.(work.beforePlan.length);
    }),
    matchesPlan: vi.fn(() => true),
    restoreAsync: vi.fn().mockResolvedValue(undefined),
    witness: vi.fn(() => () => true),
    restore: vi.fn(),
  };
  const runtime = {
    prepareBoundedDocumentGeometry: vi.fn().mockResolvedValue(adapter),
    createBoundedDocumentGeometry: vi.fn(() => adapter),
    isContextLost: () => false,
    finishBoundedDocumentGeometry: vi.fn(),
  };
  return { adapter, runtime: runtime as unknown as Compositor };
}

function photo(): Document {
  return createDocument({
    id: 'geometry-neighbours',
    name: 'Photo',
    width: 40,
    height: 30,
    layers: [
      createRasterLayer({ id: 'base', name: 'Base', width: 40, height: 30 }),
      createRasterLayer({ id: 'detail', name: 'Detail', width: 40, height: 30 }),
    ],
    activeLayerId: 'base',
  });
}

let gpu: ReturnType<typeof fakeRuntime>;

async function applyGeometry(operation: DocumentGeometryOperation): Promise<void> {
  const document = store().document;
  if (!document) throw new Error('Expected an open document.');
  const plan = planDocumentGeometry(document, operation);
  if (plan.kind !== 'planned') throw new Error(`Expected a ${operation.kind} plan.`);
  const toast = vi.fn();
  const witness = await executeBoundedGeometry({
    runtime: gpu.runtime,
    precision: 'float16',
    currentRuntime: () => gpu.runtime,
    plan,
    fitViewportOnAspectChange: true,
    isEditing: () => false,
    pauseRendering: () => undefined,
    busy: () => undefined,
    toast,
  });
  if (!witness) throw new Error(`${operation.kind} did not commit: ${JSON.stringify(toast.mock.calls)}`);
}

function paintStroke(): void {
  store().commitCompletedResourceCommand('Brush stroke', () => undefined, () => undefined);
}

function size(): string {
  const document = store().document;
  return document ? `${document.width}x${document.height}` : 'none';
}

function labels(stack: 'undoStack' | 'redoStack'): string[] {
  return store().history[stack].map(command => command.label);
}

beforeEach(() => {
  store().setDocument(photo());
  useEditorStore.setState({ resourceBridge: {} as LayerResourceBridge });
  gpu = fakeRuntime();
});

afterEach(() => {
  store().setDocument(null);
  useEditorStore.setState({ resourceBridge: null });
});

describe('Undo and Redo across an image-geometry step', () => {
  it('undoes a crop after undoing the brush stroke painted on it, and redoes both', async () => {
    const original = store().document;
    await applyGeometry({ kind: 'crop', x: 4, y: 3, width: 20, height: 20 });
    paintStroke();
    expect(labels('undoStack')).toEqual(['Crop', 'Brush stroke']);

    store().undo();
    expect(labels('undoStack')).toEqual(['Crop']);
    store().undo();
    expect(labels('undoStack')).toEqual([]);
    expect(store().document).toBe(original);
    expect(size()).toBe('40x30');

    store().redo();
    expect(size()).toBe('20x20');
    store().redo();
    expect(labels('undoStack')).toEqual(['Crop', 'Brush stroke']);
    store().undo();
    store().undo();
    expect(store().document).toBe(original);
  });

  it('redoes a flip after redoing the rotate before it', async () => {
    const original = store().document;
    await applyGeometry({ kind: 'rotate-90-cw' });
    await applyGeometry({ kind: 'flip-horizontal' });
    expect(size()).toBe('30x40');

    store().undo();
    store().undo();
    expect(store().document).toBe(original);

    store().redo();
    expect(labels('undoStack')).toHaveLength(1);
    store().redo();
    expect(labels('undoStack')).toHaveLength(2);
    expect(labels('redoStack')).toEqual([]);
    expect(size()).toBe('30x40');

    store().undo();
    store().undo();
    expect(store().document).toBe(original);
  });

  it('reaches the original and back from the History panel across Crop and a stroke', async () => {
    const original = store().document;
    await applyGeometry({ kind: 'crop', x: 0, y: 0, width: 25, height: 25 });
    paintStroke();

    store().jumpToHistory(-1);
    expect(labels('undoStack')).toEqual([]);
    expect(store().document).toBe(original);

    store().jumpToHistory(1);
    expect(labels('undoStack')).toEqual(['Crop', 'Brush stroke']);
    expect(size()).toBe('25x25');
  });

  it('crosses Image Size after a stroke painted before it, in both directions', async () => {
    paintStroke();
    await applyGeometry({ kind: 'scale-image', width: 20, height: 15 });

    store().undo();
    store().undo();
    expect(labels('undoStack')).toEqual([]);
    store().redo();
    store().redo();
    expect(labels('undoStack')).toHaveLength(2);
    expect(size()).toBe('20x15');
    store().undo();
    expect(size()).toBe('40x30');
  });

  it('redoes a geometry step after redoing the model edit before it', async () => {
    const before = store().document!;
    store().commitDocumentChange('Rename layer', before, {
      ...before,
      layers: before.layers.map(layer => layer.id === 'base' ? { ...layer, name: 'Renamed' } : layer),
    });
    await applyGeometry({ kind: 'rotate-180' });

    store().undo();
    store().undo();
    expect(labels('undoStack')).toEqual([]);
    store().redo();
    store().redo();
    expect(labels('undoStack')).toEqual(['Rename layer', expect.any(String)]);
    expect(labels('redoStack')).toEqual([]);
  });

  it('undoes Rotate after undoing Flip Layer, and redoes both', async () => {
    const flipLayer = vi.fn();
    useEditorStore.setState({ resourceBridge: { flipLayer } as unknown as LayerResourceBridge });
    const original = store().document;
    await applyGeometry({ kind: 'rotate-90-cw' });
    store().flipLayer('base', 'horizontal');
    expect(labels('undoStack')).toHaveLength(2);
    expect(flipLayer).toHaveBeenCalledTimes(1);

    store().undo();
    store().undo();
    expect(labels('undoStack')).toEqual([]);
    expect(store().document).toBe(original);
    store().redo();
    store().redo();
    expect(labels('undoStack')).toHaveLength(2);
    expect(flipLayer).toHaveBeenCalledTimes(3);
    store().undo();
    store().undo();
    expect(store().document).toBe(original);
  });

  it('undoes a geometry step after choosing another layer', async () => {
    const original = store().document;
    await applyGeometry({ kind: 'flip-vertical' });
    store().setActiveLayer('detail');
    expect(store().document?.activeLayerId).toBe('detail');

    store().undo();
    expect(labels('undoStack')).toEqual([]);
    expect(store().document).toBe(original);
  });

  it.each(['undo', 'redo'] as const)('refuses %s from an unlinked clone before touching resources', async (direction) => {
    await applyGeometry({ kind: 'rotate-90-ccw' });
    if (direction === 'redo') store().undo();
    const published = store().document!;
    const history = store().history;
    const stranger = { ...published, layers: [...published.layers] };
    useEditorStore.setState({ document: stranger });
    gpu.adapter.transformSync.mockClear();

    expect(() => store()[direction]()).toThrow('already running');
    expect(gpu.adapter.transformSync).not.toHaveBeenCalled();
    expect(store().document).toBe(stranger);
    expect(store().history).toBe(history);
  });
});
