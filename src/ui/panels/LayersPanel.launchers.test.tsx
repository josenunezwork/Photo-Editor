// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

// Hold Style Selected Layers in its loading state while testing the inline loading fallback.
vi.mock('@/ui/panels/layer-style-selection-lazy/LayerStyleSelectionWorkspace', () => new Promise(() => {}));

// Force Clipping Relationships and Reuse Mask Coverage lazy imports to reject so the load-failed fallback renders.
vi.mock('@/ui/panels/layer-clipping-lazy/LayerClippingWorkspace', () => {
  throw new Error('simulated clipping chunk failure');
});
vi.mock('@/ui/panels/mask-reuse-lazy/MaskReuseWorkspace', () => {
  throw new Error('simulated mask reuse chunk failure');
});

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LAYER_ALIGNMENT_WORKFLOW_COPY } from './layerAlignmentWorkflowCopy';
import { LAYER_CLIPPING_WORKFLOW_COPY } from './layerClippingWorkflowCopy';
import { LAYER_NAMING_WORKFLOW_COPY } from './layerNamingWorkflowCopy';
import { LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY } from './layerPhotographicMergeWorkflowCopy';
import { LAYER_STYLE_SELECTION_WORKFLOW_COPY } from './layerStyleSelectionWorkflowCopy';
import { MASK_REUSE_LAUNCH_COPY } from './maskReuseCopy';
import { LayersPanel } from './LayersPanel';

function renderLayersPanel(options: { withDocument?: boolean; masked?: boolean; multiSelect?: boolean } = {}) {
  const { withDocument = true, masked = true, multiSelect = false } = options;
  if (withDocument) {
    const base = createRasterLayer({ height: 32, id: 'layer-base', name: 'Background', width: 32 });
    const hero = createRasterLayer({ height: 32, id: 'layer-hero', name: 'Subject', width: 32 });
    if (masked) {
      hero.hasMask = true;
      hero.maskEnabled = true;
    }
    const document = {
      ...createDocument({ height: 32, name: 'Masked Stack', width: 32 }),
      activeLayerId: hero.id,
      layers: [base, hero],
    };
    useEditorStore.setState({
      activeEditTarget: { kind: masked ? 'mask' : 'layer', layerId: hero.id },
      activeLayerId: hero.id,
      document,
      hubOpen: false,
      layerThumbnails: {},
      selectedLayerIds: multiSelect ? [hero.id, base.id] : [hero.id],
      showPanels: true,
      zenMode: false,
    });
  } else {
    useEditorStore.setState({
      activeEditTarget: null,
      activeLayerId: null,
      document: null,
      hubOpen: false,
      layerThumbnails: {},
      selectedLayerIds: [],
      showPanels: true,
      zenMode: false,
    });
  }

  render(
    <CanvasActionsProvider>
      <TooltipProvider delayDuration={0}>
        <LayersPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
}

function openLayerTools() {
  fireEvent.click(screen.getByRole('button', { name: 'Find' }));
  fireEvent.click(screen.getByText('Layer tools', { selector: 'summary' }));
}

function classTokens(element: Element): string[] {
  return (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue(
    [{ bottom: 480, height: 480, left: 0, right: 280, top: 0, width: 280, x: 0, y: 0, toJSON: () => ({}) }] as unknown as DOMRectList,
  );
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({
    activeEditTarget: null,
    activeLayerId: null,
    document: null,
    layerThumbnails: {},
    selectedLayerIds: [],
  });
  vi.restoreAllMocks();
});

describe('LayersPanel workflow launchers', () => {
  it('renders all workflow launchers as one quiet borderless group with leading icons and trailing ellipses', () => {
    renderLayersPanel({ masked: true });
    openLayerTools();

    const group = document.querySelector('[data-layer-workflow-launchers="true"]');
    expect(group).not.toBeNull();

    const copies = [
      LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY,
      LAYER_NAMING_WORKFLOW_COPY,
      LAYER_ALIGNMENT_WORKFLOW_COPY,
      LAYER_STYLE_SELECTION_WORKFLOW_COPY,
      LAYER_CLIPPING_WORKFLOW_COPY,
      MASK_REUSE_LAUNCH_COPY,
    ];

    for (const copy of copies) {
      expect(copy.launcher.endsWith('…')).toBe(true);
      const button = within(group as HTMLElement).getByRole('button', { name: copy.launcher });
      const tokens = classTokens(button);
      expect(tokens).toContain('rounded');
      expect(tokens).toContain('bg-button-fill');
      expect(tokens).toContain('hover:bg-button-fill-hover');
      expect(tokens).not.toContain('border');
      expect(tokens).not.toContain('border-control');
      expect(tokens).not.toContain('bg-input');

      const icon = button.querySelector('svg');
      expect(icon).not.toBeNull();
      expect(icon?.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('preserves aria-disabled, focusability, tooltips, and click refusal when unavailable', async () => {
    renderLayersPanel({ withDocument: false });
    openLayerTools();

    for (const copy of [
      LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY,
      LAYER_NAMING_WORKFLOW_COPY,
      LAYER_ALIGNMENT_WORKFLOW_COPY,
      LAYER_STYLE_SELECTION_WORKFLOW_COPY,
      LAYER_CLIPPING_WORKFLOW_COPY,
    ]) {
      const button = screen.getByRole('button', { name: copy.launcher });
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.hasAttribute('disabled')).toBe(false);
      act(() => button.focus());
      expect(document.activeElement).toBe(button);
      expect((await screen.findByRole('tooltip')).textContent).toBe(copy.unavailable);
      fireEvent.click(button);
      expect(document.querySelector('[data-layer-workflow-fallback]')).toBeNull();
      act(() => button.blur());
    }

    expect(screen.queryByRole('button', { name: MASK_REUSE_LAUNCH_COPY.launcher })).toBeNull();
  });

  it('says a layer must be selected when a document has none selected', async () => {
    renderLayersPanel();
    act(() => useEditorStore.setState({ activeLayerId: null, selectedLayerIds: [] }));
    openLayerTools();
    for (const copy of [LAYER_NAMING_WORKFLOW_COPY, LAYER_ALIGNMENT_WORKFLOW_COPY, LAYER_CLIPPING_WORKFLOW_COPY]) {
      const button = screen.getByRole('button', { name: copy.launcher });
      expect(button.getAttribute('aria-disabled')).toBe('true');
      act(() => button.focus());
      expect((await screen.findByRole('tooltip')).textContent).toBe('Select a layer first');
      act(() => button.blur());
    }
  });

  it('marks Reuse Mask Coverage aria-disabled on multi-selection while keeping Style and Clipping enabled', async () => {
    renderLayersPanel({ masked: true, multiSelect: true });
    openLayerTools();

    const maskReuse = screen.getByRole('button', { name: MASK_REUSE_LAUNCH_COPY.launcher });
    expect(maskReuse.getAttribute('aria-disabled')).toBe('true');
    expect(maskReuse.hasAttribute('disabled')).toBe(false);
    act(() => maskReuse.focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe(MASK_REUSE_LAUNCH_COPY.unavailable);
    fireEvent.click(maskReuse);
    expect(document.querySelector('[data-layer-workflow-fallback]')).toBeNull();
    act(() => maskReuse.blur());

    const styleLauncher = screen.getByRole('button', { name: LAYER_STYLE_SELECTION_WORKFLOW_COPY.launcher });
    const clippingLauncher = screen.getByRole('button', { name: LAYER_CLIPPING_WORKFLOW_COPY.launcher });
    expect(styleLauncher.getAttribute('aria-disabled')).toBeNull();
    expect(clippingLauncher.getAttribute('aria-disabled')).toBeNull();
  });

  it('shows the quiet inline loading fallback for Style Selected Layers and dismisses it via quiet Close', () => {
    renderLayersPanel({ masked: true });
    openLayerTools();

    const launcher = screen.getByRole('button', { name: LAYER_STYLE_SELECTION_WORKFLOW_COPY.launcher });
    expect(launcher.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(launcher);

    // Clicking the launcher marks it aria-disabled while loading and renders the quiet inline status.
    expect(launcher.getAttribute('aria-disabled')).toBe('true');
    const fallback = document.querySelector('[data-layer-workflow-fallback="loading"]');
    expect(fallback).not.toBeNull();
    const fallbackTokens = classTokens(fallback as Element);
    expect(fallbackTokens).toContain('bg-control-fill');
    expect(fallbackTokens).not.toContain('bg-input');
    expect(fallbackTokens).not.toContain('border');

    expect(within(fallback as HTMLElement).getByRole('status').textContent).toBe(LAYER_STYLE_SELECTION_WORKFLOW_COPY.loading);
    const closeButton = within(fallback as HTMLElement).getByRole('button', { name: LAYER_STYLE_SELECTION_WORKFLOW_COPY.close });
    const closeTokens = classTokens(closeButton);
    expect(closeTokens).not.toContain('border');
    expect(closeTokens).not.toContain('border-control');
    expect(closeTokens).toContain('hover:bg-button-fill');

    fireEvent.click(closeButton);
    expect(document.querySelector('[data-layer-workflow-fallback]')).toBeNull();
    expect(launcher.getAttribute('aria-disabled')).toBeNull();
  });

  it('shows the quiet inline load-failed fallback for Clipping Relationships and Reuse Mask Coverage and dismisses via Close', async () => {
    renderLayersPanel({ masked: true });
    openLayerTools();

    // 1. Clipping Relationships load-failed fallback
    const clippingLauncher = screen.getByRole('button', { name: LAYER_CLIPPING_WORKFLOW_COPY.launcher });
    fireEvent.click(clippingLauncher);

    await screen.findByText(LAYER_CLIPPING_WORKFLOW_COPY.loadFailed);
    const clippingFallback = document.querySelector('[data-layer-workflow-fallback="failed"]');
    expect(clippingFallback).not.toBeNull();
    expect(classTokens(clippingFallback as Element)).not.toContain('bg-input');
    expect(classTokens(clippingFallback as Element)).not.toContain('border');
    expect(within(clippingFallback as HTMLElement).getByRole('status').textContent).toBe(LAYER_CLIPPING_WORKFLOW_COPY.loadFailed);

    const clippingClose = within(clippingFallback as HTMLElement).getByRole('button', { name: LAYER_CLIPPING_WORKFLOW_COPY.close });
    expect(classTokens(clippingClose)).not.toContain('border');
    expect(classTokens(clippingClose)).not.toContain('border-control');

    fireEvent.click(clippingClose);
    expect(document.querySelector('[data-layer-workflow-fallback]')).toBeNull();
    expect(clippingLauncher.getAttribute('aria-disabled')).toBeNull();

    // 2. Reuse Mask Coverage load-failed fallback
    const maskReuseLauncher = screen.getByRole('button', { name: MASK_REUSE_LAUNCH_COPY.launcher });
    fireEvent.click(maskReuseLauncher);

    await screen.findByText(MASK_REUSE_LAUNCH_COPY.loadFailed);
    const maskFallback = document.querySelector('[data-layer-workflow-fallback="failed"]');
    expect(maskFallback).not.toBeNull();
    expect(within(maskFallback as HTMLElement).getByRole('status').textContent).toBe(MASK_REUSE_LAUNCH_COPY.loadFailed);

    const maskClose = within(maskFallback as HTMLElement).getByRole('button', { name: MASK_REUSE_LAUNCH_COPY.close });
    expect(classTokens(maskClose)).not.toContain('border');
    fireEvent.click(maskClose);
    expect(document.querySelector('[data-layer-workflow-fallback]')).toBeNull();
    expect(maskReuseLauncher.getAttribute('aria-disabled')).toBeNull();
  });
});
