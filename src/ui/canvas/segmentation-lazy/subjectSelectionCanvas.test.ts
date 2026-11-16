import { afterEach, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { useEditorStore } from '@/state/editorStore';
import { createCanvasSubjectSelection } from './subjectSelectionCanvas';

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  computeSubjectCutout: async () => {
    const alpha = new Uint8Array(60_000); alpha.fill(255, 10_000, 30_000);
    return { alpha, method: 'portrait' as const };
  },
}));

const setSelectionDirect = useEditorStore.getState().setSelectionDirect;
afterEach(() => {
  useEditorStore.setState({ setSelectionDirect });
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().clearHistory();
});

function fixture() {
  useEditorStore.getState().newDocument(300, 200, 'white');
  useEditorStore.getState().clearHistory();
  const renderer = {
    getSourceRevision: () => 1,
    resources: { getTexture: () => true, getMaskGeneration: () => 0 },
    captureCompositeSample: () => ({ width: 300, height: 200, data: new Uint8Array(240_000).fill(255) }),
  } as unknown as Compositor;
  return createCanvasSubjectSelection(() => renderer, () => false, vi.fn(), vi.fn());
}

it('publishes through ordinary selection History and restores the exact document on Undo', async () => {
  const service = fixture(), before = useEditorStore.getState().document;
  await expect(service.select('subject', 'replace')).resolves.toEqual({ status: 'applied' });
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  expect(useEditorStore.getState().document?.selection?.data[10_000]).toBe(1);
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toBe(before);
  service.dispose();
});

it('never reports successful publication when the document disappears during the write', async () => {
  const service = fixture();
  useEditorStore.setState({ setSelectionDirect: () => useEditorStore.getState().setDocument(null) });
  await expect(service.select('subject', 'replace')).resolves.toMatchObject({ status: 'no-op' });
  expect(useEditorStore.getState().document).toBeNull();
  service.dispose();
});

it('prepares only a working mask during idle, leaving synchronous full-size shader compilation for invocation', async () => {
  useEditorStore.getState().newDocument(2001, 1500, 'white');
  useEditorStore.getState().clearHistory();
  const before = useEditorStore.getState().document;
  const warmSubjectCutoutGpuRefiner = vi.fn();
  const renderer = {
    getSourceRevision: () => 1,
    resources: { getTexture: () => true, getMaskGeneration: () => 0 },
    captureCompositeSample: () => ({ width: 300, height: 200, data: new Uint8Array(240_000).fill(255) }),
    warmSubjectCutoutGpuRefiner,
  } as unknown as Compositor;
  const service = createCanvasSubjectSelection(() => renderer, () => false, vi.fn(), vi.fn());
  await service.warmPhoto(new AbortController().signal);
  expect(warmSubjectCutoutGpuRefiner).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  service.dispose();
});
