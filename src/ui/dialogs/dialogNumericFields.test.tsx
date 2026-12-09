// @vitest-environment jsdom
//
// Geometry and selection fields: when they commit, and what they refuse.
//
// Every numeric field in these dialogs used to write to state on each keystroke
// with a one-sided clamp. Two consequences, both visible: Backspace in Width
// resolved to Number('') === 0, clamped up to 1 and — with Constrain proportions
// on — dragged Height down with it; and nothing clamped a value above `max`, so
// the controlled input went :invalid, the Result guide confidently described an
// impossible size, and submit failed into an unstyled native constraint bubble
// that is not in the product voice.
//
// These live beside the initial-focus pins rather than inside them because the
// orientation case needs a stand-in for Radix's portalled Select, and that
// stand-in must not reach the name-dialog focus pins.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

type SelectStubProps = {
  label: string;
  onChange?: (value: string) => void;
  options?: ReadonlyArray<{ label: string; value: string }>;
  value: string;
};

vi.mock('@/ui/primitives', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/ui/primitives')>();

  return {
    ...original,
    Select: ({ label, onChange, options = [], value }: SelectStubProps) => (
      <select aria-label={label} onChange={(event) => onChange?.(event.currentTarget.value)} value={value}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    ),
  };
});

import type { ColorRangeSettings } from '@/lib/color/colorRange';
import { TooltipProvider } from '@/ui/primitives';

import { ColorRangeDialog } from './ColorRangeDialog';
import { DocumentSizeDialog } from './DocumentSizeDialog';
import { NewGuideDialog } from './NewGuideDialog';
import { NEW_GUIDE_ERROR_COPY } from './newGuideDialogCopy';
import { SelectionAdjustDialog } from './SelectionAdjustDialog';
import { SELECTION_REFINEMENT_COPY } from '@/ui/canvas/selectionRefinementCopy';
import { SizeOnlyDialog } from './SizeOnlyDialog';


afterEach(cleanup);

function renderDialog(dialog: ReactElement): void {
  render(<TooltipProvider>{dialog}</TooltipProvider> as ReactNode);
}

function field(name: string): HTMLInputElement {
  return screen.getByRole('spinbutton', { name }) as HTMLInputElement;
}

const COLOR_RANGE_SETTINGS = {
  antialias: true,
  color: '#808080',
  criterion: 'composite',
  feather: 0,
  mode: 'replace',
  threshold: 15,
} as const;

describe('size fields', () => {
  function renderSize(overrides: { onWidthChange?: () => void; onHeightChange?: () => void } = {}) {
    const onWidthChange = vi.fn(overrides.onWidthChange);
    const onHeightChange = vi.fn(overrides.onHeightChange);

    renderDialog(
      <SizeOnlyDialog
        actionLabel="Resize"
        height={768}
        onHeightChange={onHeightChange}
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
        onWidthChange={onWidthChange}
        open
        title="Canvas Size"
        width={1024}
      />,
    );

    return { onHeightChange, onWidthChange };
  }

  it('holds the keystrokes of a multi-digit width and commits once on blur', () => {
    const { onWidthChange } = renderSize();
    const width = field('Width in pixels');

    fireEvent.change(width, { target: { value: '2' } });
    fireEvent.change(width, { target: { value: '20' } });
    fireEvent.change(width, { target: { value: '200' } });
    expect(onWidthChange).not.toHaveBeenCalled();

    fireEvent.blur(width);

    expect(onWidthChange).toHaveBeenCalledTimes(1);
    expect(onWidthChange).toHaveBeenCalledWith(200);
  });

  it('leaves a cleared width cleared instead of snapping it to the minimum', () => {
    const { onHeightChange, onWidthChange } = renderSize();
    const width = field('Width in pixels');

    fireEvent.change(width, { target: { value: '' } });
    fireEvent.blur(width);

    expect(onWidthChange).not.toHaveBeenCalled();
    // The linked dimension is recomputed from committed widths, so it cannot be
    // dragged by an intermediate keystroke either.
    expect(onHeightChange).not.toHaveBeenCalled();
  });

  it('can never commit a size the dialog would refuse', () => {
    const { onHeightChange, onWidthChange } = renderSize();

    fireEvent.change(field('Width in pixels'), { target: { value: '99999' } });
    fireEvent.blur(field('Width in pixels'));
    fireEvent.change(field('Height in pixels'), { target: { value: '-5' } });
    fireEvent.blur(field('Height in pixels'));

    expect(onWidthChange).toHaveBeenCalledWith(16_384);
    expect(onHeightChange).toHaveBeenCalledWith(1);
  });
});

describe('selection radius and colour-range fields', () => {
  it('commits the radius once on blur, clamped into its own range', () => {
    const onRadiusChange = vi.fn();
    renderDialog(
      <SelectionAdjustDialog
        documentHeight={768}
        documentWidth={1024}
        kind="feather"
        onOpenChange={vi.fn()}
        onRadiusChange={onRadiusChange}
        onSubmit={vi.fn()}
        open
        radius={4}
        selectionBounds={{ x: 0, y: 0, w: 100, h: 100 }}
      />,
    );

    const radius = field(SELECTION_REFINEMENT_COPY.radius);
    fireEvent.change(radius, { target: { value: '5000' } });
    expect(onRadiusChange).not.toHaveBeenCalled();

    fireEvent.blur(radius);
    expect(onRadiusChange).toHaveBeenCalledTimes(1);
    expect(onRadiusChange).toHaveBeenCalledWith(1024);
  });

  it('clamps the colour-range threshold and feather to the ranges they advertise', () => {
    const onSettingsChange = vi.fn();
    renderDialog(
      <ColorRangeDialog
        documentHeight={768}
        documentWidth={1024}
        onOpenChange={vi.fn()}
        onSettingsChange={onSettingsChange}
        onSubmit={vi.fn()}
        open
        previewBounds={null}
        settings={{ ...COLOR_RANGE_SETTINGS, feather: 4 }}
      />,
    );

    fireEvent.change(field('Threshold'), { target: { value: '300' } });
    fireEvent.blur(field('Threshold'));
    fireEvent.change(field('Feather'), { target: { value: '-12' } });
    fireEvent.blur(field('Feather'));

    expect(onSettingsChange).toHaveBeenNthCalledWith(1, { threshold: 255 });
    expect(onSettingsChange).toHaveBeenNthCalledWith(2, { feather: 0 });
  });
});

describe('new guide position', () => {
  it('submits the typed coordinate with one Enter', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderDialog(
      <NewGuideDialog documentHeight={768} documentWidth={1024} onOpenChange={vi.fn()}
        onOrientationChange={vi.fn()} onPositionChange={vi.fn()} onSubmit={onSubmit}
        open orientation="vertical" position={100} />,
    );

    const input = field('X position');
    await user.clear(input);
    await user.type(input, '333{Enter}');
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(333);
  });
  function renderGuide(position: number) {
    const onPositionChange = vi.fn();
    const onOrientationChange = vi.fn();

    renderDialog(
      <NewGuideDialog
        documentHeight={768}
        documentWidth={1024}
        onOpenChange={vi.fn()}
        onOrientationChange={onOrientationChange}
        onPositionChange={onPositionChange}
        onSubmit={vi.fn()}
        open
        orientation="vertical"
        position={position}
      />,
    );

    return { onOrientationChange, onPositionChange };
  }

  it('re-clamps a stranded position into the new axis maximum', () => {
    // 900 is a legal x on a 1024-wide document and an illegal y on a 768-tall
    // one, so switching axis used to leave a value the dialog would refuse.
    const { onOrientationChange, onPositionChange } = renderGuide(900);

    fireEvent.change(screen.getByRole('combobox', { name: 'Guide orientation' }), {
      target: { value: 'horizontal' },
    });

    expect(onPositionChange).toHaveBeenCalledWith(768);
    expect(onOrientationChange).toHaveBeenCalledWith('horizontal');
  });

  it('leaves a position the new axis can hold alone', () => {
    const { onOrientationChange, onPositionChange } = renderGuide(100);

    fireEvent.change(screen.getByRole('combobox', { name: 'Guide orientation' }), {
      target: { value: 'horizontal' },
    });

    expect(onPositionChange).not.toHaveBeenCalled();
    expect(onOrientationChange).toHaveBeenCalledWith('horizontal');
  });

  it('shows a duplicate refusal beside the position and clears it as the position changes', () => {
    const onSubmit = vi.fn(() => NEW_GUIDE_ERROR_COPY.duplicate);
    renderDialog(
      <NewGuideDialog
        documentHeight={768}
        documentWidth={1024}
        onOpenChange={vi.fn()}
        onOrientationChange={vi.fn()}
        onPositionChange={vi.fn()}
        onSubmit={onSubmit}
        open
        orientation="vertical"
        position={100}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add Guide' }));
    expect(screen.getByRole('alert').textContent).toBe(NEW_GUIDE_ERROR_COPY.duplicate);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    fireEvent.input(field('X position'), { target: { value: '101' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Enter and Escape in a dialog number field', () => {
  function CanvasSizeHost({ onSubmit }: { onSubmit: (size: { height: number; width: number }) => void }) {
    const [width, setWidth] = useState(1000);
    const [height, setHeight] = useState(1000);

    return (
      <SizeOnlyDialog actionLabel="Apply" height={height} onHeightChange={setHeight} onOpenChange={vi.fn()}
        onSubmit={() => onSubmit({ height, width })} onWidthChange={setWidth} open title="Canvas Size" width={width} />
    );
  }

  function focusInsideDialog(name: string): boolean {
    return screen.getByRole('dialog', { name }).contains(document.activeElement);
  }

  it('applies Canvas Size with the typed width on Enter, and focus stays in the dialog', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderDialog(<CanvasSizeHost onSubmit={onSubmit} />);
    const width = field('Width in pixels');

    await user.clear(width);
    await user.type(width, '1200{Enter}');

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ height: 1000, width: 1200 });
    expect(document.activeElement).toBe(width);
    expect(focusInsideDialog('Canvas Size')).toBe(true);
  });

  it('applies the committed size on Enter when nothing was typed', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderDialog(<CanvasSizeHost onSubmit={onSubmit} />);

    await user.click(field('Height in pixels'));
    await user.keyboard('{Enter}');

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ height: 1000, width: 1000 });
  });

  it('restores an empty draft without applying the previous size', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderDialog(<CanvasSizeHost onSubmit={onSubmit} />);
    const width = field('Width in pixels');

    await user.clear(width);
    await user.keyboard('{Enter}');

    expect(onSubmit).not.toHaveBeenCalled();
    expect(width.value).toBe('1000');
    expect(document.activeElement).toBe(width);
  });

  it('lines the New Document DPI field up with Fill on one label column', () => {
    renderDialog(<DocumentSizeDialog actionLabel="Create" dpi={72} fill="white" height={768} includeDpi onFillChange={vi.fn()}
      onHeightChange={vi.fn()} onOpenChange={vi.fn()} onSubmit={vi.fn()} onWidthChange={vi.fn()} open
      setDpi={vi.fn()} title="New Document" width={1024} />);
    const dpiRow = field('DPI').closest('[data-document-size-row="dpi"]');
    const fillRow = document.querySelector('[data-document-size-row="fill"]');

    expect(dpiRow?.className).toContain('grid-cols-[72px_1fr]');
    expect(fillRow?.className).toBe(dpiRow?.className);
    expect(dpiRow?.firstElementChild?.textContent).toBe('DPI');
  });

  it('applies New Document from its DPI field', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    function NewDocumentHost() {
      const [dpi, setDpi] = useState(72);
      return (
        <DocumentSizeDialog actionLabel="Create" dpi={dpi} fill="white" height={768} includeDpi onFillChange={vi.fn()}
          onHeightChange={vi.fn()} onOpenChange={vi.fn()} onSubmit={() => onSubmit(dpi)} onWidthChange={vi.fn()} open
          setDpi={setDpi} title="New Document" width={1024} />
      );
    }
    renderDialog(<NewDocumentHost />);
    const dpi = field('DPI');

    await user.clear(dpi);
    await user.type(dpi, '300{Enter}');

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(300);
    expect(focusInsideDialog('New Document')).toBe(true);
  });

  it('applies Color Range from its Threshold field, and refuses while Select is unavailable', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    function ColorRangeHost({ documentWidth }: { documentWidth: number | null }) {
      const [settings, setSettings] = useState<ColorRangeSettings>({ ...COLOR_RANGE_SETTINGS });
      return (
        <ColorRangeDialog documentHeight={768} documentWidth={documentWidth} onOpenChange={vi.fn()}
          onSettingsChange={(patch) => setSettings((current) => ({ ...current, ...patch }))}
          onSubmit={() => onSubmit(settings.threshold)} open previewBounds={null} settings={settings} />
      );
    }
    const view = render(<TooltipProvider><ColorRangeHost documentWidth={1024} /></TooltipProvider>);

    await user.clear(field('Threshold'));
    await user.type(field('Threshold'), '40{Enter}');
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(40);
    expect(focusInsideDialog('Color Range')).toBe(true);

    view.unmount();
    onSubmit.mockClear();
    renderDialog(<ColorRangeHost documentWidth={null} />);
    await user.clear(field('Threshold'));
    await user.type(field('Threshold'), '60{Enter}');
    // The same rule as a native implicit submission: a disabled default button
    // blocks it. The draft is still committed, and focus still stays put.
    expect(onSubmit).not.toHaveBeenCalled();
    expect(field('Threshold').value).toBe('60');
    expect(focusInsideDialog('Color Range')).toBe(true);
  });

  it('applies a selection adjustment from its radius field', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    function FeatherHost() {
      const [radius, setRadius] = useState(4);
      return (
        <SelectionAdjustDialog documentHeight={768} documentWidth={1024} kind="feather" onOpenChange={vi.fn()}
          onRadiusChange={setRadius} onSubmit={() => onSubmit(radius)} open radius={radius}
          selectionBounds={{ x: 0, y: 0, w: 100, h: 100 }} />
      );
    }
    renderDialog(<FeatherHost />);
    const radius = field(SELECTION_REFINEMENT_COPY.radius);

    await user.clear(radius);
    await user.type(radius, '12{Enter}');

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(12);
    expect(focusInsideDialog('Feather Selection')).toBe(true);
  });

  it('keeps New Guide to one submit of the typed coordinate, and keeps focus after a refusal', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(() => NEW_GUIDE_ERROR_COPY.duplicate);
    renderDialog(
      <NewGuideDialog documentHeight={768} documentWidth={1024} onOpenChange={vi.fn()}
        onOrientationChange={vi.fn()} onPositionChange={vi.fn()} onSubmit={onSubmit}
        open orientation="vertical" position={100} />,
    );
    const input = field('X position');

    await user.clear(input);
    await user.type(input, '333{Enter}');

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(333);
    expect(screen.getByRole('alert').textContent).toBe(NEW_GUIDE_ERROR_COPY.duplicate);
    expect(document.activeElement).toBe(input);
  });
});
