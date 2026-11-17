import { afterEach, describe, expect, it } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { applyAskSetFullSizeToActiveDocument, ASK_SET_SUBJECT_NOT_SEPARATED } from './askSetFullSizeKeep';

const white = { rgb: [255, 255, 255] as const, hex: '#ffffff', label: 'White', transparent: false, frameSubject: true, margin: 0.08, shadow: 'keep' as const };

describe('set Keep at full size', () => {
  const initial = useEditorStore.getState();
  afterEach(() => useEditorStore.setState(initial, true));

  it('refuses a background replacement with no matte and writes no History', async () => {
    const layer = createRasterLayer({ name: 'Photo', width: 8, height: 8 });
    const document = createDocument({ name: 'Photo', width: 8, height: 8, layers: [layer] });
    useEditorStore.setState({ document });
    const depth = useEditorStore.getState().history.undoStack.length;
    await expect(applyAskSetFullSizeToActiveDocument({} as Compositor, {
      label: 'White background', operations: [], backgroundFill: white, cutout: null,
    })).rejects.toThrow(ASK_SET_SUBJECT_NOT_SEPARATED);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth);
  });
});
