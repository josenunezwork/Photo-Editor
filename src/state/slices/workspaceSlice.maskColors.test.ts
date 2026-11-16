import { describe, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { paintForegroundColor, paintBackgroundColor } from './workspaceSlice';

describe('mask painting palette', () => {
  it('uses exact black and white, swaps independently, and restores normal colours on leaving the mask', () => {
    const document = createBlankDocument(32, 32, 'Mask');
    document.layers[0]!.hasMask = true;
    useEditorStore.setState({ document, activeEditTarget: { kind: 'mask', layerId: document.activeLayerId! },
      maskForegroundWhite: false, foregroundColor: '#e34175', backgroundColor: '#126ac8' });
    const colours = () => [paintForegroundColor(useEditorStore.getState()), paintBackgroundColor(useEditorStore.getState())];
    expect(colours()).toEqual(['#000000', '#ffffff']);
    useEditorStore.getState().swapColors();
    expect(colours()).toEqual(['#ffffff', '#000000']);
    expect(useEditorStore.getState().foregroundColor).toBe('#e34175');
    expect(useEditorStore.getState().backgroundColor).toBe('#126ac8');
    useEditorStore.getState().setForegroundColor('#eeeeee');
    expect(colours()).toEqual(['#ffffff', '#000000']);
    useEditorStore.getState().setBackgroundColor('#ffffff');
    expect(colours()).toEqual(['#000000', '#ffffff']);
    expect(useEditorStore.getState().foregroundColor).toBe('#e34175');
    expect(useEditorStore.getState().backgroundColor).toBe('#126ac8');
    useEditorStore.getState().resetColors();
    expect(colours()).toEqual(['#000000', '#ffffff']);
    useEditorStore.setState({ activeEditTarget: { kind: 'layer', layerId: document.activeLayerId! } });
    expect(colours()).toEqual(['#e34175', '#126ac8']);
    useEditorStore.getState().swapColors();
    expect(colours()).toEqual(['#126ac8', '#e34175']);
  });
});
