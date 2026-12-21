import { describe, expect, it, vi } from 'vitest';

import { emptyHistogramData } from '@/model/Histogram';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

// The selection-only histogram is for the Auto adjustments; the shared
// whole-layer histogram (eraser content check, editor guard) stays whole-layer.
describe('auto adjustments read the selection histogram', () => {
  it('Auto Levels uses captureSelectionHistogram, not the whole-layer histogram', () => {
    const histogram = emptyHistogramData(256);
    histogram.red[100] = histogram.green[100] = histogram.blue[100] = histogram.luminance[100] = 10;
    histogram.sampleCount = histogram.max = 10;
    const captureHistogram = vi.fn(() => histogram);
    const captureSelectionHistogram = vi.fn(() => histogram);
    const store = useEditorStore.getState();
    store.newDocument(64, 64, 'white');
    store.setResourceBridge({ captureHistogram, captureSelectionHistogram } as unknown as LayerResourceBridge);

    store.applyAutoLevels();

    expect(captureSelectionHistogram).toHaveBeenCalledTimes(1);
    expect(captureHistogram).not.toHaveBeenCalled();
  });
});
