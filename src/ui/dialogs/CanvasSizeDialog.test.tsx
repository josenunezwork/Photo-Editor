// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { CANVAS_SIZE_COPY, CanvasSizeDialog } from './CanvasSizeDialog';
import { TrimDialog } from './TrimDialog';
import { TRIM_COPY } from '@/ui/canvas/trimCopy';

type Rect = { h: number; w: number; x: number; y: number };
const canvas = vi.hoisted(() => ({
  readExportPreviewPixels: vi.fn(), resizeCanvas: vi.fn(), resizeCanvasWithFill: vi.fn(), trimCanvas: vi.fn(),
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => canvas }));

/** A 1600 × 1000 photo: a gray product on an off-white background, or on nothing. */
function photoPixels(backdrop: readonly [number, number, number, number]) {
  return async ({ rect }: { rect: Rect }) => {
    const data = new Uint8Array(rect.w * rect.h * 4);
    for (let y = 0; y < rect.h; y += 1) {
      for (let x = 0; x < rect.w; x += 1) {
        const inside = rect.x + x >= 400 && rect.x + x < 1200 && rect.y + y >= 300 && rect.y + y < 700;
        data.set(inside ? [90, 90, 90, 255] : backdrop, (y * rect.w + x) * 4);
      }
    }
    return { data, height: rect.h, width: rect.w };
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  canvas.readExportPreviewPixels.mockImplementation(photoPixels([244, 243, 242, 255]));
  useEditorStore.getState().setDocument(createDocument({
    activeLayerId: 'a', height: 1000, id: 'photo', layers: [createRasterLayer({ height: 1000, id: 'a', name: 'A', width: 1600 })], name: 'Photo', width: 1600,
  }));
});
afterEach(cleanup);

const field = (name: string) => screen.getByRole('spinbutton', { name }) as HTMLInputElement;
const action = (name: string) => screen.getByRole('button', { name });
async function type(user: ReturnType<typeof userEvent.setup>, name: string, value: string) {
  await user.clear(field(name));
  await user.type(field(name), value);
  await user.tab();
}

describe('Canvas Size', () => {
  function open() {
    render(<TooltipProvider><CanvasSizeDialog onOpenChange={vi.fn()} open /></TooltipProvider>);
    return userEvent.setup();
  }

  it('adds an even margin with one number, and says so', async () => {
    const user = open();
    await user.click(screen.getByRole('radio', { name: 'Add margin' }));
    await type(user, 'Left and right in pixels', '200');
    expect(field('Top and bottom in pixels').value).toBe('200');
    expect(screen.getByText('Adds 200 px on every side')).toBeTruthy();
    await user.click(action('Resize Canvas'));
    expect(canvas.resizeCanvas).toHaveBeenCalledExactlyOnceWith({ anchor: 'center', height: 1400, width: 2000 });
    expect(canvas.resizeCanvasWithFill).not.toHaveBeenCalled();
  });

  it('gives an anchored edge no margin, and takes percent of the longer side', async () => {
    const user = open();
    await user.click(screen.getByRole('radio', { name: 'Add margin' }));
    await user.click(screen.getByRole('radio', { name: 'Percent' }));
    await type(user, 'Left and right in percent', '10');
    await user.click(action('Anchor Bottom'));
    await user.click(action('Resize Canvas'));
    expect(canvas.resizeCanvas).toHaveBeenCalledExactlyOnceWith({ anchor: 'bottom', height: 1160, width: 1920 });
  });

  it('extends to a shape without cropping, and trying another shape does not pile up canvas', async () => {
    const user = open();
    await user.click(screen.getByRole('radio', { name: 'Make square' }));
    expect([field('Width in pixels').value, field('Height in pixels').value]).toEqual(['1600', '1600']);
    await user.click(screen.getByRole('radio', { name: 'Make 16:9' }));
    expect([field('Width in pixels').value, field('Height in pixels').value]).toEqual(['1778', '1000']);
    await user.click(screen.getByRole('radio', { name: 'Free' }));
    expect(action('Resize Canvas').getAttribute('aria-disabled')).toBe('true');
  });

  it('keeps the proportions when asked, in both directions', async () => {
    const user = open();
    await user.click(action('Keep proportions'));
    await type(user, 'Height in pixels', '500');
    expect(field('Width in pixels').value).toBe('800');
    expect(screen.getByText('Cuts 400 px left and right, 250 px top and bottom')).toBeTruthy();
  });

  it('fills the new space with white, or with the color of the photo’s own edges', async () => {
    const user = open();
    // Drawn but out of reach until there is new space, so the dialog never changes height.
    expect(screen.getByRole('radio', { name: 'White' }).closest('[inert]')).not.toBeNull();
    expect(screen.getByText(CANVAS_SIZE_COPY.fillFirst)).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'Make square' }));
    expect(screen.getByRole('radio', { name: 'White' }).closest('[inert]')).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'White' }));
    expect(screen.getByText(CANVAS_SIZE_COPY.fillLayer)).toBeTruthy();
    await user.click(action('Resize Canvas'));
    expect(canvas.resizeCanvasWithFill).toHaveBeenLastCalledWith({ anchor: 'center', color: [255, 255, 255], height: 1600, width: 1600 });

    await user.click(screen.getByRole('radio', { name: 'Edge color' }));
    await waitFor(() => expect(action('Resize Canvas').getAttribute('aria-disabled')).toBeNull());
    await user.click(action('Resize Canvas'));
    expect(canvas.resizeCanvasWithFill).toHaveBeenLastCalledWith({ anchor: 'center', color: [244, 243, 242], height: 1600, width: 1600 });
    expect(canvas.readExportPreviewPixels.mock.calls.every(([request]) => request.hideAdjustmentLayers === true)).toBe(true);
    expect(canvas.resizeCanvas).not.toHaveBeenCalled();
  });

  it('offers no edge color when the edges are see-through', async () => {
    canvas.readExportPreviewPixels.mockImplementation(photoPixels([0, 0, 0, 0]));
    const user = open();
    await user.click(screen.getByRole('radio', { name: 'Make square' }));
    expect(await screen.findByRole('button', { name: `Edge color. Unavailable: ${CANVAS_SIZE_COPY.edgeSeeThrough}` })).toBeTruthy();
  });

  it('follows a width as it is typed, and puts the photo’s size back on Escape', async () => {
    const user = open();
    await user.clear(field('Width in pixels'));
    await user.type(field('Width in pixels'), '2000');
    expect(document.activeElement).toBe(field('Width in pixels'));
    expect(action('Resize Canvas').getAttribute('aria-disabled')).toBeNull();
    expect(screen.getByRole('radio', { name: 'White' }).closest('[inert]')).toBeNull();
    await user.keyboard('{Escape}');
    expect(field('Width in pixels').value).toBe('1600');
    expect(action('Resize Canvas').getAttribute('aria-disabled')).toBe('true');
  });

  it('reads inches and typed units, and shows the file and print size of the new canvas', async () => {
    const user = open();
    const dpi = useEditorStore.getState().document!.dpi;
    await type(user, 'Width in pixels', '150%');
    expect(field('Width in pixels').value).toBe('2400');
    expect(screen.getByText('Uncompressed')).toBeTruthy();
    expect(screen.getByText('Print size')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'Inches' }));
    await type(user, 'Width in inches', '30');
    await type(user, 'Height in inches', '1200px');
    await user.click(action('Resize Canvas'));
    expect(canvas.resizeCanvas).toHaveBeenCalledExactlyOnceWith({ anchor: 'center', height: 1200, width: Math.round(30 * dpi) });
  });

  it('stops at the size limit and says so', async () => {
    const user = open();
    await type(user, 'Width in pixels', '20000');
    expect(field('Width in pixels').value).toBe('16384');
    expect(screen.getByText('Width set to the 16,384 px maximum.')).toBeTruthy();
  });

  it('moves the anchor with the arrow keys and resets to the photo', async () => {
    const user = open();
    action('Anchor Center').focus();
    await user.keyboard('{ArrowUp}{ArrowLeft}');
    expect(action('Anchor Top left').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(action('Anchor Top left'));
    await type(user, 'Width in pixels', '1700');
    await user.click(action('Reset'));
    expect(field('Width in pixels').value).toBe('1600');
    expect(action('Anchor Center').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Trim', () => {
  function open() {
    render(<TooltipProvider><TrimDialog onOpenChange={vi.fn()} open /></TooltipProvider>);
    return userEvent.setup();
  }

  it('finds the product, follows the settings and trims to the frame shown', async () => {
    const user = open();
    expect(await screen.findByText('1600 × 1000 → 800 × 400 px')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Top-left color' }).getAttribute('aria-checked')).toBe('true');
    await type(user, 'Leave margin in pixels', '20');
    await user.click(screen.getByRole('checkbox', { name: 'Bottom' }));
    expect(screen.getByText('1600 × 1000 → 840 × 720 px')).toBeTruthy();
    await user.click(action('Trim'));
    expect(canvas.trimCanvas).toHaveBeenCalledExactlyOnceWith({ height: 720, width: 840, x: 380, y: 280 });
  });

  it('opens on transparent pixels for a cut-out', async () => {
    canvas.readExportPreviewPixels.mockImplementation(photoPixels([0, 0, 0, 0]));
    open();
    expect(await screen.findByText('1600 × 1000 → 800 × 400 px')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Transparent pixels' }).getAttribute('aria-checked')).toBe('true');
  });

  it('refuses, with the reason, when nothing would be trimmed', async () => {
    const user = open();
    await screen.findByText('1600 × 1000 → 800 × 400 px');
    await user.click(screen.getByRole('radio', { name: 'Transparent pixels' }));
    expect(within(screen.getByRole('dialog')).getAllByText(TRIM_COPY.nothing).length).toBeGreaterThan(0);
    await user.click(action('Trim'));
    expect(canvas.trimCanvas).not.toHaveBeenCalled();
  });

  it('says when the photo could not be read', async () => {
    canvas.readExportPreviewPixels.mockResolvedValue(null);
    open();
    expect((await screen.findAllByText(TRIM_COPY.failed)).length).toBeGreaterThan(0);
    expect(action('Trim').getAttribute('aria-disabled')).toBe('true');
  });
});
