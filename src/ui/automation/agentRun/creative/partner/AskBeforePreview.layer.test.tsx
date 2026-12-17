// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppErrorBoundary, APP_ERROR_BOUNDARY_COPY } from '@/ui/AppErrorBoundary';

import { AskBeforeLayer } from './AskBeforePreview';
import type { AskBeforeImage } from './askPresentationTypes';

let workspace: HTMLDivElement;
const before: AskBeforeImage = {
  image: { close: vi.fn() } as unknown as ImageBitmap, width: 600, height: 400,
  placement: { left: 100, top: 50, width: 600, height: 400 }, isCurrent: () => true,
};

beforeEach(() => {
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  // React logs a boundary-caught throw; without the guard this case throws into the boundary.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  workspace.remove();
  vi.restoreAllMocks();
});

describe('the before picture over an Ask draft', () => {
  it('keeps the editor when the picture was closed before it could be drawn', async () => {
    // What a browser does with a closed ImageBitmap.
    const drawImage = vi.fn(() => { throw new DOMException('The image source is detached', 'InvalidStateError'); });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage, clearRect: vi.fn() } as unknown as CanvasRenderingContext2D);

    const view = render(<AppErrorBoundary><AskBeforeLayer before={before} mode="hold" onWipeDone={() => undefined} /></AppErrorBoundary>);

    await waitFor(() => expect(drawImage).toHaveBeenCalled());
    expect(view.queryByText(APP_ERROR_BOUNDARY_COPY.heading)).toBeNull();
    expect(workspace.querySelector('[data-ask-before-layer="hold"]')).not.toBeNull();
  });
});
