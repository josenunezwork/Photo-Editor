// @vitest-environment jsdom
//
// A typed size outside the field's bounds is moved into range, and the dialog
// now says so. Before, "20000" showed 16384 with no reason, "99999" over an
// existing 16384 looked like ignored keystrokes, and "20000 Enter" in New
// Document created a 16384 px canvas the user never saw.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { DocumentSizeDialog } from './DocumentSizeDialog';
import { SizeOnlyDialog } from './SizeOnlyDialog';

afterEach(cleanup);

function NewDocumentHost({ initialWidth = 1024, onSubmit }: { initialWidth?: number; onSubmit: (size: { dpi: number; height: number; width: number }) => void }) {
  const [width, setWidth] = useState(initialWidth);
  const [height, setHeight] = useState(768);
  const [dpi, setDpi] = useState(72);
  return (
    <TooltipProvider>
      <DocumentSizeDialog actionLabel="Create" dpi={dpi} fill="white" height={height} includeDpi onFillChange={vi.fn()}
        onHeightChange={setHeight} onOpenChange={vi.fn()} onSubmit={() => onSubmit({ dpi, height, width })} onWidthChange={setWidth}
        open setDpi={setDpi} title="New Document" width={width} />
    </TooltipProvider>
  );
}

const field = (name: string) => screen.getByRole('spinbutton', { name }) as HTMLInputElement;
const status = () => screen.queryByRole('status');

describe('New Document says why a typed size changed', () => {
  it('names the maximum when a typed width is clamped on blur', async () => {
    const user = userEvent.setup();
    render(<NewDocumentHost onSubmit={vi.fn()} />);
    const width = field('Width in pixels');

    await user.clear(width);
    await user.type(width, '20000');
    await user.tab();

    expect(width.value).toBe('16384');
    expect(status()?.textContent).toBe('Width set to the 16,384 px maximum.');
  });

  it('names the minimum for a height below 1', async () => {
    const user = userEvent.setup();
    render(<NewDocumentHost onSubmit={vi.fn()} />);
    const height = field('Height in pixels');

    await user.clear(height);
    await user.type(height, '0');
    await user.tab();

    expect(height.value).toBe('1');
    expect(status()?.textContent).toBe('Height set to the 1 px minimum.');
  });

  it('explains a clamp that changes nothing instead of looking like ignored keystrokes', async () => {
    const user = userEvent.setup();
    render(<NewDocumentHost initialWidth={16384} onSubmit={vi.fn()} />);
    const width = field('Width in pixels');

    await user.clear(width);
    await user.type(width, '99999');
    await user.tab();

    expect(width.value).toBe('16384');
    expect(status()?.textContent).toBe('Width set to the 16,384 px maximum.');
  });

  it('holds the first Enter on a clamped width; the second Enter creates', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<NewDocumentHost onSubmit={onSubmit} />);
    const width = field('Width in pixels');

    await user.clear(width);
    await user.type(width, '20000{Enter}');

    expect(onSubmit).not.toHaveBeenCalled();
    expect(width.value).toBe('16384');
    expect(status()?.textContent).toBe('Width set to the 16,384 px maximum.');

    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ dpi: 72, height: 768, width: 16384 });
  });

  it('names the DPI maximum', async () => {
    const user = userEvent.setup();
    render(<NewDocumentHost onSubmit={vi.fn()} />);
    const dpi = field('DPI');

    await user.clear(dpi);
    await user.type(dpi, '5000');
    await user.tab();

    expect(dpi.value).toBe('1200');
    expect(status()?.textContent).toBe('DPI set to the 1,200 maximum.');
  });

  it('clears the reasons when a preset is pressed, and on the next in-range commit', async () => {
    const user = userEvent.setup();
    render(<NewDocumentHost onSubmit={vi.fn()} />);
    const width = field('Width in pixels');
    const dpi = field('DPI');

    await user.clear(width);
    await user.type(width, '20000');
    await user.clear(dpi);
    await user.type(dpi, '5000');
    await user.tab();
    expect(screen.getAllByRole('status').map((line) => line.textContent)).toEqual([
      'Width set to the 16,384 px maximum.',
      'DPI set to the 1,200 maximum.',
    ]);

    const preset = screen.getAllByRole('button', { pressed: false })[0];
    await user.click(preset);
    expect(status()).toBeNull();

    await user.clear(width);
    await user.type(width, '20000');
    await user.tab();
    expect(status()).not.toBeNull();
    await user.clear(width);
    await user.type(width, '800');
    await user.tab();
    expect(status()).toBeNull();
  });
});

describe('Canvas Size and Image Size say why a typed size changed', () => {
  it('shows the reason under the linked pair and holds the first Enter', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    function Host() {
      const [width, setWidth] = useState(1000);
      const [height, setHeight] = useState(1000);
      return (
        <TooltipProvider>
          <SizeOnlyDialog actionLabel="Apply" aspectLocked={false} height={height} onAspectLockedChange={vi.fn()} onHeightChange={setHeight}
            onOpenChange={vi.fn()} onSubmit={() => onSubmit({ height, width })} onWidthChange={setWidth} open title="Image Size" width={width} />
        </TooltipProvider>
      );
    }
    render(<Host />);
    const height = field('Height in pixels');

    await user.clear(height);
    await user.type(height, '40000{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(status()?.textContent).toBe('Height set to the 16,384 px maximum.');

    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ height: 16384, width: 1000 });
  });
});
