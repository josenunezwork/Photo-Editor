// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { linkedRegion, setLinkedRegion } from './generalImageRegionLink';
import { generalImageLocatorGeometry } from './GeneralImageRegionLocator';
import { GeneralImageRegionStatus } from './GeneralImageRegionStatus';

const region: GeneralImageRegionReference = { id: 'region-1', taskId: 'task-1', intentEpoch: 2, sourceAssetId: 'source', sourceSha256: 'b'.repeat(64), maskSha256: 'c'.repeat(64), width: 100, height: 80, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), version: 2, bounds: { x: 5, y: 7, width: 30, height: 20 }, coverage: 0.2, score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null };
const second: GeneralImageRegionReference = { ...region, id: 'region-2', bounds: { x: 60, y: 40, width: 20, height: 20 } };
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

  it('draws a one-pixel region at the minimum size where it is', () => {
    expect(generalImageLocatorGeometry({ x: 50, y: 40, width: 1, height: 1 }, source)?.region).toEqual({ x: expect.closeTo(18, 6), y: expect.closeTo(12, 6), width: 3, height: 3 });
  });
});

describe('GeneralImageRegionStatus region link', () => {
  it('replaces the visible bounds sentence with a locator that keeps it as its name', () => {
    render(<GeneralImageRegionStatus regions={[region]} capabilities={[]} activeRequest={null} sourceSize={source} />);
    const locator = screen.getByRole('img', { name: COPY.regionBounds(5, 7, 30, 20) });
    expect(locator.getAttribute('data-general-image-region-locator')).toBe('true');
    expect([...document.querySelectorAll('p')].some(node => node.textContent === COPY.regionBounds(5, 7, 30, 20))).toBe(false);
  });

  it('hovering a row lights it and brackets its object at the scaled bounds', () => {
    render(<GeneralImageRegionStatus regions={[region, second]} capabilities={[]} activeRequest={null} sourceSize={source} />);
    const target = row('region-1');
    if (!target) throw new Error('row missing');
    fireEvent.pointerEnter(target);
    expect(linkedRegion()).toBe('region-1');
    expect(target.getAttribute('data-linked')).toBe('true');
    expect(target.className).toContain('border-ask');
    const lit = workspace.querySelector('[data-general-image-region-lit="region-1"]');
    expect(lit).not.toBeNull();
    // Box: left 10 + 5/100 * 100 = 15, top 20 + 7/80 * 80 = 27, 30 x 20; brackets 2 px outside with 10 px arms.
    expect(lit?.querySelector('[data-general-image-region-bracket="tl"] path')?.getAttribute('d')).toBe('M13 35V25H23');
    expect(lit?.querySelector('[data-general-image-region-bracket="br"] path')?.getAttribute('d')).toBe('M47 39V49H37');
    expect(lit?.querySelector('[data-general-image-region-dim]')?.getAttribute('fill-rule')).toBe('evenodd');
    // The other object's badge steps aside while one is lit.
    expect(workspace.querySelector('[data-general-image-region-badge="region-2"]')).toBeNull();
    fireEvent.pointerLeave(target);
    expect(linkedRegion()).toBeNull();
  });

  it('focus on a row control links the row, and leaving the row unlinks it', () => {
    render(<GeneralImageRegionStatus regions={[region]} capabilities={[]} activeRequest={null} sourceSize={source} onAdjustArea={() => undefined} />);
    const button = screen.getAllByRole('button')[0];
    if (!button) throw new Error('button missing');
    fireEvent.focus(button);
    expect(linkedRegion()).toBe('region-1');
    fireEvent.blur(button, { relatedTarget: document.body });
    expect(linkedRegion()).toBeNull();
  });

  it('hovering a numbered badge on the photo lights its row', () => {
    render(<GeneralImageRegionStatus regions={[region, second]} capabilities={[]} activeRequest={null} sourceSize={source} />);
    const badge = workspace.querySelector<HTMLElement>('[data-general-image-region-badge="region-2"]');
    if (!badge) throw new Error('badge missing');
    expect(badge.textContent).toBe('2');
    // Badge just inside the object's top-left corner: 10 + 0.6 * 100 + 3, 20 + 0.5 * 80 + 3.
    expect(badge.style.left).toBe('73px');
    expect(badge.style.top).toBe('63px');
    fireEvent.pointerEnter(badge);
    expect(row('region-2')?.getAttribute('data-linked')).toBe('true');
    expect(workspace.querySelector('[data-general-image-region-lit="region-2"]')).not.toBeNull();
  });

  it('draws nothing on the photo while a draft is there, and nothing without a source size', () => {
    act(() => { publishCanvasDraftPresence(true); });
    const { unmount } = render(<GeneralImageRegionStatus regions={[region]} capabilities={[]} activeRequest={null} sourceSize={source} />);
    const target = row('region-1');
    if (!target) throw new Error('row missing');
    fireEvent.pointerEnter(target);
    expect(workspace.querySelector('[data-general-image-region-spotlight]')).toBeNull();
    unmount();
    act(() => { publishCanvasDraftPresence(false); });
    render(<GeneralImageRegionStatus regions={[region]} capabilities={[]} activeRequest={null} />);
    expect(workspace.querySelector('[data-general-image-region-spotlight]')).toBeNull();
    expect(screen.getByText(COPY.regionBounds(5, 7, 30, 20))).toBeTruthy();
  });

  it('draws nothing when the open photo is not the source proportions', () => {
    useEditorStore.setState({ document: createBlankDocument(200, 100, 'Other') });
    render(<GeneralImageRegionStatus regions={[region]} capabilities={[]} activeRequest={null} sourceSize={source} />);
    expect(workspace.querySelector('[data-general-image-region-spotlight]')).toBeNull();
  });

  it('draws nothing on another photo of the same proportions once the source document is known', () => {
    const open = useEditorStore.getState().document;
    if (!open) throw new Error('document missing');
    render(<GeneralImageRegionStatus regions={[region]} capabilities={[]} activeRequest={null} sourceSize={source} documentId={`${open.id}-other`} />);
    expect(workspace.querySelector('[data-general-image-region-spotlight]')).toBeNull();
    cleanup();
    render(<GeneralImageRegionStatus regions={[region]} capabilities={[]} activeRequest={null} sourceSize={source} documentId={open.id} />);
    expect(workspace.querySelector('[data-general-image-region-badge="region-1"]')).not.toBeNull();
  });

  it('keeps the badge as an unseen hover target while the working layer numbers the object', () => {
    render(<GeneralImageRegionStatus regions={[region]} capabilities={[]} activeRequest={null} sourceSize={source} numbersOnPhoto />);
    const badge = workspace.querySelector<HTMLElement>('[data-general-image-region-badge="region-1"]');
    if (!badge) throw new Error('badge missing');
    expect(badge.getAttribute('data-unseen')).toBe('true');
    expect(badge.className).toContain('opacity-0');
    fireEvent.pointerEnter(badge);
    expect(row('region-1')?.getAttribute('data-linked')).toBe('true');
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
