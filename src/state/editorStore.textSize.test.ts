import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { startingTextFontSize } from '@/model/Layer';
import { useEditorStore } from './editorStore';

describe('readable starting text size', () => {
  it.each([[4000, 3000, 150], [6000, 4000, 198], [10000, 5000, 252], [3000, 4000, 150], [100, 50, 24]])(
    'starts readable text on a %i × %i photo at %i px', (width, height, expected) => {
      expect(startingTextFontSize(width, height)).toBe(expected);
      useEditorStore.getState().setDocument(createDocument({ name: 'Photo', width, height, layers: [], activeLayerId: null }));
      useEditorStore.setState({ textFontSizeAutomatic: true });
      useEditorStore.getState().setActiveTool('text');
      expect(useEditorStore.getState().toolOptions.textFontSize).toBe(expected);
    });

  it('preserves the size explicitly chosen by the person, including 48 px', () => {
    useEditorStore.getState().setDocument(createDocument({ name: 'Photo', width: 6000, height: 4000, layers: [], activeLayerId: null }));
    useEditorStore.getState().updateToolOptions({ textFontSize: 48 });
    useEditorStore.getState().setActiveTool('move');
    useEditorStore.getState().setActiveTool('text');
    expect(useEditorStore.getState().toolOptions.textFontSize).toBe(48);
    expect(useEditorStore.getState().textFontSizeAutomatic).toBe(false);
  });

});
