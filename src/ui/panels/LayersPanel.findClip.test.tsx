// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';

const SCROLLS = /(^|\s)overflow(-y)?-(auto|scroll)(\s|$)/;

function renderPanel(layers?: Layer[], activeId?: string, selectedIds?: string[]) {
  const defaultLayer = createRasterLayer({ height: 16, id: 'layer-a', name: 'Sky', width: 16 });
  const stack = layers ?? [defaultLayer];
  const active = activeId ?? stack[0]!.id;
  useEditorStore.setState({
    activeEditTarget: { kind: 'layer', layerId: active },
    activeLayerId: active,
    document: { ...createDocument({ height: 16, name: 'Clip', width: 16 }), activeLayerId: active, layers: stack },
    hubOpen: false,
    layerThumbnails: {},
    selectedLayerIds: selectedIds ?? [active],
    showPanels: true,
    zenMode: false,
  });
  render(
    <CanvasActionsProvider>
      <TooltipProvider delayDuration={0}><LayersPanel /></TooltipProvider>
    </CanvasActionsProvider>,
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('Find Layers flow and Layer Tools reach', () => {
  it('renders Find in flow without covering matching rows, keeps one scroll container, and moves Layer Tools out of Find', () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Find' }));
    const panel = screen.getByTestId('drive-layers-panel');
    const surface = panel.querySelector<HTMLElement>('[data-layer-find-surface="true"]')!;
    const tools = panel.querySelector<HTMLElement>('[data-layer-tools="true"]')!;
    expect(surface).not.toBeNull();
    expect(tools).not.toBeNull();
    expect(panel.className).toMatch(SCROLLS);
    expect(surface.className).not.toMatch(SCROLLS);
    expect(surface.className).not.toMatch(/max-h-/);
    expect(surface.className).not.toMatch(/(^|\s)absolute(\s|$)/);
    expect(surface.className).toMatch(/(^|\s)shrink-0(\s|$)/);
    expect(surface.querySelector('[data-layer-tools="true"]')).toBeNull();
    const listScroll = panel.querySelector<HTMLElement>('[data-layer-list-scroll="true"]')!;
    expect(Boolean(tools.compareDocumentPosition(listScroll) & Node.DOCUMENT_POSITION_PRECEDING)).toBe(true);
    const nested = [surface, ...surface.querySelectorAll<HTMLElement>('*')].filter((el) => SCROLLS.test(el.getAttribute('class') ?? ''));
    expect(nested).toEqual([]);
  });

  it('does not make the panel itself a scroller while Find and Layer Tools are closed', () => {
    renderPanel();
    const panel = screen.getByTestId('drive-layers-panel');
    expect(panel.className).not.toMatch(SCROLLS);
    expect(panel.querySelector<HTMLDetailsElement>('[data-layer-tools="true"]')?.open).toBe(false);
  });

  it('keeps Layer tools below the layer list and caps its grid', () => {
    const base = createRasterLayer({ height: 16, id: 'layer-base', name: 'Base', width: 16 });
    renderPanel([base], base.id, [base.id]);
    const panel = screen.getByTestId('drive-layers-panel');
    const tools = panel.querySelector<HTMLDetailsElement>('[data-layer-tools="true"]')!;
    const list = panel.querySelector<HTMLElement>('[data-layer-list-scroll="true"]')!;
    expect(list.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tools.querySelector('summary')!.textContent).toBe('Layer tools');
    expect(tools.querySelector('summary + div')!.className).toContain('max-h-[45%]');
  });

  it('opens Layer Tools without opening Find and keeps one scroll container on the panel root', () => {
    const base = createRasterLayer({ height: 16, id: 'layer-base', name: 'Base', width: 16 });
    const top = createRasterLayer({ height: 16, id: 'layer-top', name: 'Top', width: 16 });
    renderPanel([base, top], top.id, [top.id]);
    const panel = screen.getByTestId('drive-layers-panel');
    const tools = panel.querySelector<HTMLDetailsElement>('[data-layer-tools="true"]')!;
    fireEvent.click(screen.getByText('Layer tools', { selector: 'summary' }));
    fireEvent(tools, new Event('toggle'));
    expect(tools.open).toBe(true);
    expect(panel.className).toMatch(SCROLLS);
    expect(tools.className).not.toMatch(SCROLLS);
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Clip to Layer Below' })).toBeTruthy();
  });

  it('shows Adjustment Scope in the top strip for a single adjustment layer without opening Find', () => {
    const base = createRasterLayer({ height: 16, id: 'layer-base', name: 'Base', width: 16 });
    const tone = createAdjustmentLayer({ effects: [], height: 16, id: 'layer-tone', name: 'Tone', width: 16 });
    renderPanel([base, tone], tone.id, [tone.id]);
    const strip = screen.getByTestId('drive-layers-panel').querySelector<HTMLElement>('[data-selected-layer-strip="true"]')!;
    expect(strip.querySelector('[data-layer-adjustment-scope-control="true"]')).not.toBeNull();
    expect(screen.getByRole('combobox', { name: 'Adjustment scope for Tone' })).toBeTruthy();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('seats the blend note beside the blend menu, clear of the opacity value and Find', () => {
    const base = createRasterLayer({ blendMode: 'multiply', height: 16, id: 'layer-base', name: 'Base', width: 16 });
    renderPanel([base], base.id, [base.id]);
    const note = screen.getByRole('note');
    expect(note.className).not.toMatch(/(^|\s)absolute(\s|$)/);
    expect(note.parentElement!.querySelector('[data-layer-blend-mode-control="true"]')).not.toBeNull();
    expect(note.parentElement!.querySelector('[data-layer-opacity-control="true"]')).toBeNull();
  });

  it('puts opacity on its own row under the blend and Find row', () => {
    const base = createRasterLayer({ height: 16, id: 'layer-base', name: 'Base', width: 16 });
    renderPanel([base], base.id, [base.id]);
    const strip = screen.getByTestId('drive-layers-panel').querySelector<HTMLElement>('[data-selected-layer-strip="true"]')!;
    const grid = strip.firstElementChild as HTMLElement;
    expect(grid.className).toContain('grid-cols-[minmax(0,1fr)_auto_auto]');
    const opacity = strip.querySelector<HTMLElement>('[data-layer-opacity-control="true"]')!;
    expect(opacity.parentElement!.className).toContain('col-span-full');
    expect(opacity.parentElement!.className).toContain('row-start-2');
    expect(screen.queryByRole('button', { name: 'More layer actions' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Find' }).closest('[data-selected-layer-strip="true"]')).toBe(strip);
  });

  it('seats the mask controls under the list, so a new mask never moves the rows', () => {
    const masked = { ...createRasterLayer({ height: 16, id: 'layer-masked', name: 'Cutout', width: 16 }), hasMask: true, maskEnabled: true };
    renderPanel([masked], masked.id, [masked.id]);
    const list = screen.getByTestId('drive-layers-panel').querySelector<HTMLElement>('[data-layer-list-scroll="true"]')!;
    const trigger = screen.getByRole('button', { name: /Mask Properties/ });
    expect(list.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // One height with the Mask from Selection button it replaces.
    expect(trigger.className).toContain('h-7');
  });

  it('shows Mask Properties inline when the active layer has a mask without opening Find or Layer Tools', () => {
    const masked = { ...createRasterLayer({ height: 16, id: 'layer-masked', name: 'Cutout', width: 16 }), hasMask: true, maskEnabled: true };
    renderPanel([masked], masked.id, [masked.id]);
    const panel = screen.getByTestId('drive-layers-panel');
    const trigger = screen.getByRole('button', { name: /Mask Properties/ });
    expect(trigger).toBeTruthy();
    expect(trigger.closest('[data-layer-find-surface="true"]')).toBeNull();
    expect(trigger.closest('[data-layer-tools="true"]')).toBeNull();
    expect(panel.querySelector<HTMLDetailsElement>('[data-layer-tools="true"]')?.open).toBe(false);
  });
});
