// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LAYER_MOVE_COPY } from './layerMoveCopy';
import { LayersPanel } from './LayersPanel';
import { passTime, skippableClock } from '@/test/skippableClock';

function renderStack(names: readonly string[] = ['Base', 'Hero'], activeIndex = 1) {
  const layers = names.map((name, index) => createRasterLayer({
    height: 32, id: 'layer-' + index.toString(), name, width: 32,
  }));
  const activeLayerId = layers[activeIndex]?.id ?? null;
  const document = { ...createDocument({ height: 32, name: 'Stack', width: 32 }), activeLayerId, layers };
  useEditorStore.setState({
    activeEditTarget: activeLayerId ? { kind: 'layer', layerId: activeLayerId } : null,
    activeLayerId,
    document,
    hubOpen: false,
    layerThumbnails: {},
    selectedLayerIds: activeLayerId ? [activeLayerId] : [],
  });
  render(
    <CanvasActionsProvider>
      <TooltipProvider delayDuration={0}>
        <LayersPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
}

const launcher = () => screen.getByRole('button', { name: LAYER_MOVE_COPY.title });
const launcherTooltipShown = () =>
  Array.from(document.querySelectorAll('[data-gimpshop-tooltip="true"]'))
    .some((node) => node.textContent?.includes(LAYER_MOVE_COPY.openTooltip));

async function flushFrames() {
  await act(async () => {
    await new Promise((resolve) => { requestAnimationFrame(() => resolve(null)); });
  });
  await act(async () => {
    await new Promise((resolve) => { requestAnimationFrame(() => resolve(null)); });
  });
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, activeLayerId: null, selectedLayerIds: [], layerThumbnails: {} });
  vi.restoreAllMocks();
});

describe('LayersPanel Move Layer launcher tooltip', () => {
  it('suppresses the launcher tooltip while Move Layer is open and keeps it closed when focus returns on Cancel', async () => {
    renderStack();
    const button = launcher();

    // Focusing the launcher opens its tooltip before the dialog launches.
    act(() => button.focus());
    expect(launcherTooltipShown()).toBe(true);

    // Opening Move Layer suppresses the tooltip immediately, even if focus/pointer events reach the trigger.
    fireEvent.click(button);
    expect(screen.getByRole('dialog', { name: LAYER_MOVE_COPY.title })).toBeTruthy();
    expect(launcherTooltipShown()).toBe(false);

    fireEvent.pointerMove(button);
    fireEvent.focus(button);
    expect(launcherTooltipShown()).toBe(false);

    // Closing via Cancel returns focus to the launcher without reopening its tooltip.
    fireEvent.click(screen.getByRole('button', { name: LAYER_MOVE_COPY.cancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await flushFrames();

    expect(document.activeElement).toBe(button);
    expect(launcherTooltipShown()).toBe(false);

    // A later deliberate blur + focus restores normal tooltip behaviour.
    act(() => button.blur());
    act(() => button.focus());
    expect(launcherTooltipShown()).toBe(true);
  });

  it('returns focus quietly on Escape even after an unfocused click, and stays quiet across repeated open/close cycles', async () => {
    skippableClock();
    renderStack();
    const button = launcher();

    // Clicking without prior focus (e.g. WebKit button click) still remembers the launcher as opener.
    fireEvent.click(button);
    const search = screen.getByRole('searchbox', { name: LAYER_MOVE_COPY.search });
    expect(document.activeElement).toBe(search);
    expect(launcherTooltipShown()).toBe(false);

    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await flushFrames();

    expect(document.activeElement).toBe(button);
    expect(launcherTooltipShown()).toBe(false);

    // Moving the pointer over the launcher wakes hover tooltips again after TOOLTIP_DELAY_MS.
    fireEvent.pointerMove(button);
    await act(async () => { await passTime(400); });
    expect(launcherTooltipShown()).toBe(true);

    // Second open/close cycle suppresses again while open and on focus return.
    fireEvent.click(button);
    expect(screen.getByRole('dialog', { name: LAYER_MOVE_COPY.title })).toBeTruthy();
    expect(launcherTooltipShown()).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: LAYER_MOVE_COPY.cancel }));
    await flushFrames();

    expect(document.activeElement).toBe(button);
    expect(launcherTooltipShown()).toBe(false);
  });

  it('returns focus quietly after confirming a move and after context retirement', async () => {
    renderStack(['Base', 'Middle', 'Hero'], 2);
    const button = launcher();

    act(() => button.focus());
    expect(launcherTooltipShown()).toBe(true);

    fireEvent.click(button);
    expect(launcherTooltipShown()).toBe(false);

    // Confirm a move to Below Base.
    fireEvent.click(screen.getByRole('radio', { name: LAYER_MOVE_COPY.below }));
    fireEvent.click(screen.getByRole('radio', { name: '3. Base' }));
    fireEvent.click(screen.getByRole('button', { name: LAYER_MOVE_COPY.submit }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await flushFrames();

    expect(document.activeElement).toBe(button);
    expect(launcherTooltipShown()).toBe(false);

    // Open again, then retire via store layer mutation.
    fireEvent.click(button);
    expect(screen.getByRole('dialog', { name: LAYER_MOVE_COPY.title })).toBeTruthy();
    expect(launcherTooltipShown()).toBe(false);

    act(() => {
      const state = useEditorStore.getState();
      if (!state.document) return;
      const extra = createRasterLayer({ height: 32, id: 'layer-extra', name: 'Extra', width: 32 });
      useEditorStore.setState({
        document: { ...state.document, layers: [...state.document.layers, extra] },
      });
    });

    expect(screen.queryByRole('dialog')).toBeNull();
    await flushFrames();

    expect(document.activeElement).toBe(button);
    expect(launcherTooltipShown()).toBe(false);
  });
});
