// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { cropSizeReadout } from './askCropDraftCopy';

let workspace: HTMLDivElement;


beforeEach(() => {
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  act(() =>
    useEditorStore.setState({
      document: createBlankDocument(1200, 1800, 'Portrait'),
      viewport: { zoom: 0.5, panX: 20, panY: 30 },
      canvasSize: { width: 1000, height: 1000, dpr: 1 },
    }),
  );
});

afterEach(() => {
  cleanup();
  workspace.remove();
  vi.restoreAllMocks();
  act(() => useEditorStore.setState({ document: null }));
});


describe('AskCropDraftOverlay move grip and size readout', () => {
  it('formats the readout with a multiplication sign', () => {
    expect(cropSizeReadout(1200.4, 1199.6)).toBe('1200 × 1200 px');
  });
});
