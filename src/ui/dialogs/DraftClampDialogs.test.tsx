// @vitest-environment jsdom
// Operation dialogs say why a typed number moved into range. Inside a dialog the first Enter on an
// out-of-range entry only commits and shows the reason; the next Enter submits the clamped value.
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ColorRangeSettings } from '@/lib/color/colorRange';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { GuideOrientation } from '@/model/Guide';
import { useEditorStore } from '@/state/editorStore';

import { ColorRangeDialog } from './ColorRangeDialog';
import { MaskCommandDialog } from './MaskCommandDialog';
import { closeMaskCommand, openMaskCommand, useMaskCommandStore } from './maskCommandStore';
import { NewGuideDialog } from './NewGuideDialog';
import { PhotoActionDialog } from './PhotoActionDialog';

afterEach(() => { cleanup(); closeMaskCommand(); });

const status = () => screen.queryAllByRole('status').map((node) => node.textContent ?? '').join('|');

describe('Color Range fuzziness fields', () => {
  const SETTINGS: ColorRangeSettings = { antialias: true, color: '#ff0000', criterion: 'composite', feather: 4, mode: 'replace', threshold: 32 };
  function Host({ onSubmit }: { onSubmit: (settings: ColorRangeSettings) => void }) {
    const [settings, setSettings] = useState(SETTINGS);
    return <TooltipProvider><ColorRangeDialog documentHeight={600} documentWidth={800} onOpenChange={vi.fn()}
      onSettingsChange={(patch) => setSettings((current) => ({ ...current, ...patch }))} onSubmit={() => onSubmit(settings)} open
      previewBounds={null} settings={settings} /></TooltipProvider>;
  }

  it('names the maximum on the first Enter and submits the clamped value on the second', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Host onSubmit={onSubmit} />);
    const field = screen.getByRole('spinbutton', { name: 'Threshold' }) as HTMLInputElement;
    await user.clear(field);
    await user.type(field, '999{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(status()).toBe('Threshold set to the 255 maximum.');
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ threshold: 255 }));
  });

  it('clears the reason on the next commit', async () => {
    const user = userEvent.setup();
    render(<Host onSubmit={vi.fn()} />);
    const field = screen.getByRole('spinbutton', { name: 'Feather' });
    await user.clear(field);
    await user.type(field, '900');
    await user.tab();
    expect(status()).toBe('Feather set to the 256 px maximum.');
    await user.clear(field);
    await user.type(field, '10');
    await user.tab();
    expect(status()).toBe('');
  });
});

describe('Mask feather and density', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(createDocument({ name: 'Mask', width: 2, height: 1, activeLayerId: 'a',
      layers: [createRasterLayer({ id: 'a', name: 'Mask', width: 2, height: 1, hasMask: true })] }));
  });
  function open(kind: 'feather' | 'density') {
    openMaskCommand(kind, 'a');
    render(<TooltipProvider><MaskCommandDialog request={useMaskCommandStore.getState().request!} /></TooltipProvider>);
  }

  it.each([
    ['feather', 'Mask feather (px)', '5000', 'Mask feather set to the 1,000 px maximum.', 1000],
    ['density', 'Mask density (%)', '500', 'Mask density set to the 100 % maximum.', 1],
  ] as const)('%s: first Enter shows the bound, second Enter applies it', async (kind, label, typed, notice, stored) => {
    const user = userEvent.setup();
    open(kind);
    const field = screen.getByRole('spinbutton', { name: label });
    await user.clear(field);
    await user.type(field, typed + '{Enter}');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(useMaskCommandStore.getState().request).not.toBeNull();
    expect(status()).toBe(notice);
    await user.keyboard('{Enter}');
    expect(useMaskCommandStore.getState().request).toBeNull();
    const props = useEditorStore.getState().document!.layers[0]!.maskProperties;
    expect(kind === 'feather' ? props?.feather : props?.density ?? 1).toBe(stored);
  });
});

describe('New Guide position', () => {
  function Host({ onSubmit }: { onSubmit: (position: number) => void }) {
    const [position, setPosition] = useState(10);
    const [orientation, setOrientation] = useState<GuideOrientation>('vertical');
    return <TooltipProvider><NewGuideDialog documentHeight={600} documentWidth={800} onOpenChange={vi.fn()}
      onOrientationChange={setOrientation} onPositionChange={setPosition} onSubmit={onSubmit} open
      orientation={orientation} position={position} /></TooltipProvider>;
  }

  it('first Enter shows the document edge and keeps the dialog; second Enter adds the guide there', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Host onSubmit={onSubmit} />);
    const field = screen.getByRole('spinbutton', { name: 'X position' });
    await user.clear(field);
    await user.type(field, '5000{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(status()).toBe('X position set to the 800 px maximum.');
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(800);
  });
});

describe('Photo action number field', () => {
  function Host({ onSubmit }: { onSubmit: (values: EditorCommandParameters) => void }) {
    const [values, setValues] = useState<EditorCommandParameters>({ tiles: 8, clipLimit: 2.5 });
    return <TooltipProvider><PhotoActionDialog label="Filter" method="adaptiveEqualize" onOpenChange={vi.fn()}
      onSubmit={() => onSubmit(values)} onValuesChange={setValues} open values={values} /></TooltipProvider>;
  }

  it('first Enter names the maximum; second Enter applies the clamped value', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Host onSubmit={onSubmit} />);
    const field = screen.getByRole('spinbutton', { name: 'Tiles value' });
    await user.clear(field);
    await user.type(field, '99{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(status()).toBe('Tiles set to the 16 maximum.');
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ tiles: 16 }));
  });

  it('drops the reason once Reset or the slider moves the value on', async () => {
    const user = userEvent.setup();
    render(<Host onSubmit={vi.fn()} />);
    const field = screen.getByRole('spinbutton', { name: 'Tiles value' });
    const slider = screen.getByRole('slider', { name: 'Tiles' });
    await user.clear(field);
    await user.type(field, '99{Enter}');
    expect(status()).toBe('Tiles set to the 16 maximum.');
    slider.focus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.queryByText('Tiles set to the 16 maximum.')).toBeNull();
    await user.clear(field);
    await user.type(field, '99{Enter}');
    expect(status()).toBe('Tiles set to the 16 maximum.');
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.queryByText('Tiles set to the 16 maximum.')).toBeNull();
  });
});
