// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { linkedRegion, setLinkedRegion } from './generalImageRegionLink';
import { generalImageLocatorGeometry } from './GeneralImageRegionLocator';
import { GeneralImageRegionStatus } from './GeneralImageRegionStatus';

const region: GeneralImageRegionReference = { id: 'region-1', taskId: 'task-1', intentEpoch: 2, sourceAssetId: 'source', sourceSha256: 'b'.repeat(64), maskSha256: 'c'.repeat(64), width: 100, height: 80, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), version: 2, bounds: { x: 5, y: 7, width: 30, height: 20 }, coverage: 0.2, score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null };
const source = { width: 100, height: 80 };

let workspace: HTMLElement;
beforeEach(() => {
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.appendChild(workspace);
  // A document twice the source's size at half zoom: the source -> document scale and the viewport both apply.
  useEditorStore.setState({ document: createBlankDocument(200, 160, 'Photo'), viewport: { zoom: 0.5, panX: 10, panY: 20 } });
});
afterEach(() => {
  cleanup();
  act(() => { setLinkedRegion(null); publishCanvasDraftPresence(false); });
  workspace.remove();
});

const row = (id: string) => document.querySelector(`[data-general-image-region-row="${id}"]`);

describe('generalImageLocatorGeometry', () => {
  it('letterboxes the photo and keeps a corner region inside it at least 3x3', () => {
    const geometry = generalImageLocatorGeometry({ x: 90, y: 70, width: 10, height: 10 }, source);
    const near = (value: number) => expect.closeTo(value, 6);
    expect(geometry?.photo).toEqual({ x: near(4.25), y: near(1), width: near(27.5), height: near(22) });
    expect(geometry?.region).toEqual({ x: near(28.75), y: near(20), width: 3, height: 3 });
  });
});

describe('GeneralImageRegionStatus region link', () => {

  it('focus on a row control links the row, and leaving the row unlinks it', () => {
    render(<GeneralImageRegionStatus regions={[region]} capabilities={[]} activeRequest={null} sourceSize={source} onAdjustArea={() => undefined} />);
    const button = screen.getAllByRole('button')[0];
    if (!button) throw new Error('button missing');
    fireEvent.focus(button);
    expect(linkedRegion()).toBe('region-1');
    fireEvent.blur(button, { relatedTarget: document.body });
    expect(linkedRegion()).toBeNull();
  });

  it('a link made by this list does not outlive it', () => {
    const { unmount } = render(<GeneralImageRegionStatus regions={[region]} capabilities={[]} activeRequest={null} sourceSize={source} />);
    const target = row('region-1');
    if (!target) throw new Error('row missing');
    fireEvent.pointerEnter(target);
    unmount();
    expect(linkedRegion()).toBeNull();
  });
});
