// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { RESULT_SPLIT_COMPARE_COPY } from '@/ui/canvas/overlay/resultSplitCompareCopy';

import { AskBeforePreview } from './AskBeforePreview';
import type { AskBeforeImage } from './askPresentationTypes';

let workspace: HTMLDivElement;
const close = vi.fn();
const before = (): AskBeforeImage => ({
  image: { close } as unknown as ImageBitmap, width: 600, height: 400,
  placement: { left: 100, top: 50, width: 600, height: 400 }, isCurrent: () => true,
});
const divider = () => screen.queryByRole('slider', { name: RESULT_SPLIT_COMPARE_COPY.handle });

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(), clearRect: vi.fn() } as unknown as CanvasRenderingContext2D);
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  Object.defineProperty(workspace, 'clientWidth', { configurable: true, value: 1000 });
  Object.defineProperty(workspace, 'clientHeight', { configurable: true, value: 700 });
  document.body.append(workspace);
  useEditorStore.setState({
    document: createDocument({ width: 1200, height: 800, name: 'Photo', layers: [createRasterLayer({ width: 1200, height: 800, name: 'Background' })] }),
    viewport: { zoom: 0.5, panX: 100, panY: 50 }, canvasSize: { width: 1000, height: 700, dpr: 1 },
  });
});

afterEach(() => {
  cleanup();
  workspace.remove();
  vi.restoreAllMocks();
});

describe('the before and after divider on an Ask draft', () => {
  it('appears on the photo once a draft and its before picture exist, and leaves with the draft', async () => {
    const capture = vi.fn(async () => before());
    const view = render(<AskBeforePreview capture={capture} quiet draftKey={null} holding={false} onAvailable={() => undefined} />);
    await waitFor(() => expect(capture).toHaveBeenCalled());
    expect(divider()).toBeNull();
    view.rerender(<AskBeforePreview capture={capture} quiet draftKey="draft-1" holding={false} onAvailable={() => undefined} />);
    await waitFor(() => expect(divider()).not.toBeNull());
    expect(workspace.contains(divider())).toBe(true);
    view.rerender(<AskBeforePreview capture={capture} quiet draftKey={null} holding={false} onAvailable={() => undefined} />);
    expect(divider()).toBeNull();
  });

  it('steps aside for a held Before, a subject being marked, and a draft that reshapes the photo', async () => {
    const capture = vi.fn(async () => before());
    const props = { capture, quiet: true, draftKey: 'draft-1', onAvailable: () => undefined };
    const view = render(<AskBeforePreview {...props} holding={false} />);
    await waitFor(() => expect(divider()).not.toBeNull());
    view.rerender(<AskBeforePreview {...props} holding />);
    expect(divider()).toBeNull();
    expect(workspace.querySelector('[data-ask-before-layer="hold"]')).not.toBeNull();
    view.rerender(<AskBeforePreview {...props} holding={false} />);
    expect(divider()).not.toBeNull();
    expect(workspace.querySelector('[data-ask-before-layer]')).toBeNull();
    view.rerender(<AskBeforePreview {...props} holding={false} marking />);
    expect(divider()).toBeNull();
    view.rerender(<AskBeforePreview {...props} holding={false} splitCompare={false} />);
    expect(divider()).toBeNull();
  });

  it('puts no Before or After badge on the photo while the divider rests at its edge', async () => {
    const capture = vi.fn(async () => before());
    render(<AskBeforePreview capture={capture} quiet draftKey="draft-1" holding={false} onAvailable={() => undefined} />);
    await waitFor(() => expect(divider()).not.toBeNull());
    expect(workspace.querySelector('[data-result-split-compare="rest"]')).not.toBeNull();
    expect(workspace.querySelector('[data-result-split-compare-label]')).toBeNull();
    // Off the edge the two sides are named.
    fireEvent.keyDown(divider()!, { key: 'Enter' });
    expect(workspace.querySelector('[data-result-split-compare="open"]')).not.toBeNull();
    expect(workspace.querySelectorAll('[data-result-split-compare-label]')).toHaveLength(2);
  });
});
