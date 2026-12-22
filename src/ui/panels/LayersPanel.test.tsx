import { LAYER_OPACITY_DRAFT_COPY } from '@/lib/layer/layerOpacityDraftCopy';
import { LAYER_MASK_APPLY_LOCKED_REASON, LAYER_MASK_TARGET_COPY } from '@/lib/layer/layerMaskActions';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { primaryKeyName } from '@/lib/layer/layerMeta';
import { altKeyName } from '@/lib/shell/shortcutLabels';
// @vitest-environment jsdom
import { useEffect, type ReactNode } from 'react';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { SHORTCUTS, shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { createVectorFill, createVectorStroke, shapePathFromRect } from '@/model/VectorContent';
import type { ShowNotification } from '@/lib/platform/notifications';
import { type LayerResourceBridge, useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';

import { LayerMaskReviewDialogHost } from '@/ui/dialogs/LayerMaskReviewDialogHost';
import { closeLayerMaskReview } from '@/ui/dialogs/layerMaskReviewStore';
import { LAYER_MASK_REVIEW_COPY as MASK_COPY } from '@/ui/dialogs/layerMaskReviewCopy';
import { MASK_COMMAND_COPY } from '@/ui/dialogs/maskCommandCopy';
import { MENU_BAR_SELECTION_COPY } from '@/ui/layout/menuBarSelectionCopy';
import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import { LAYER_GROUPING_WORKFLOW_COPY as GROUP_COPY } from './layerGroupingWorkflowCopy';
import { LAYER_WORKFLOW_FILTER_COPY as FILTER_COPY, layerWorkflowDisclosureMeta } from './layerWorkflowFilterCopy';
import { LayersPanel } from './LayersPanel';
import { LAYER_FIND_TOOLS_COPY as FIND_COPY, LAYER_FIND_TOOLS_STORAGE_KEY } from './layerFindTools';
import { LAYER_SELECTION_WORKSPACE_COPY as SELECTION_COPY } from './layerSelectionWorkspaceCopy';
import { LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY as MERGE_COPY } from './layerPhotographicMergeWorkflowCopy';
import { LAYER_NAMING_WORKFLOW_COPY as NAMING_COPY } from './layerNamingWorkflowCopy';
import { LAYER_ALIGNMENT_WORKFLOW_COPY as ALIGNMENT_COPY } from './layerAlignmentWorkflowCopy';
import { LAYER_STYLE_SELECTION_WORKFLOW_COPY as STYLE_SELECTION_COPY } from './layerStyleSelectionWorkflowCopy';
import { LAYER_CLIPPING_WORKFLOW_COPY as CLIPPING_COPY } from './layerClippingWorkflowCopy';
import { MASK_REUSE_LAUNCH_COPY as MASK_REUSE_COPY } from './maskReuseCopy';
import { layerPanelFooterActionMeta } from '@/lib/layer/layerMeta';
import { selectedLayersOutsideFilteredViewNotice } from './layerSelectionFilterCopy';
import { closeLayerUngroupReview, useLayerUngroupReviewStore } from '@/ui/dialogs/layerUngroupReviewStore';
import { confirmLayerUngroupReview } from '@/ui/dialogs/layerUngroupReviewConfirm';

const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(window.navigator, 'clipboard');
const originalHasPointerCaptureDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'hasPointerCapture');
const originalScrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');

function ActionsRegistrar({ actions, children }: { actions: CanvasActions; children: ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();

  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);

  return <>{children}</>;
}

interface StandardFixture {
  base: Layer;
  child: Layer;
  document: Document;
  group: Layer;
  hero: Layer;
}

function standardDocument({ collapsed = false }: { collapsed?: boolean } = {}): StandardFixture {
  const base = createRasterLayer({
    id: 'layer-base',
    name: 'Background Plate',
    width: 640,
    height: 360,
  });
  const hero = createRasterLayer({
    blendMode: 'multiply',
    colorLabel: 'red',
    hasMask: true,
    id: 'layer-hero',
    locked: true,
    maskEnabled: false,
    name: 'Hero Glow',
    opacity: 0.42,
    visible: false,
    width: 320,
    height: 180,
  });
  const child = createRasterLayer({
    blendMode: 'screen',
    colorLabel: 'blue',
    id: 'layer-child',
    name: 'Group Child',
    opacity: 0.75,
    parentId: 'layer-group',
    width: 200,
    height: 100,
  });
  const group = createGroupLayer({
    collapsed,
    colorLabel: 'blue',
    id: 'layer-group',
    name: 'Retouch Group',
    width: 640,
    height: 360,
  });
  const document = createDocument({
    activeLayerId: hero.id,
    id: 'document-layers-panel',
    layers: [base, hero, child, group],
    name: 'Campaign Board',
    width: 640,
    height: 360,
  });

  return { base, child, document, group, hero };
}

function installDocument(document: Document): void {
  useEditorStore.getState().setDocument(document);
}

/** Short stacks keep search and filters behind Find Layers (UX10 C1). */
function revealFindLayers(): void {
  const button = screen.queryByRole('button', { name: FIND_COPY.reveal });
  if (button) fireEvent.click(button);
}

function installStandardDocument(options?: { collapsed?: boolean }): StandardFixture {
  const fixture = standardDocument(options);
  installDocument(fixture.document);
  return fixture;
}

// The standard hero is locked, and a lock refuses every mask edit; mask-edit cases unlock it first.
function installUnlockedHeroDocument(): StandardFixture {
  const fixture = standardDocument();
  const hero = { ...fixture.hero, locked: false };
  installDocument({ ...fixture.document, layers: fixture.document.layers.map((layer) => (layer.id === hero.id ? hero : layer)) });
  return { ...fixture, hero };
}

function renderPanel(actions?: Partial<CanvasActions>) {
  const panel = <TooltipProvider><LayersPanel /><LayerMaskReviewDialogHost /></TooltipProvider>;

  return render(
    <CanvasActionsProvider>
      {actions ? (
        <ActionsRegistrar actions={actions as CanvasActions}>{panel}</ActionsRegistrar>
      ) : panel}
    </CanvasActionsProvider>,
  );
}

function layerById(layerId: string): Layer {
  const layer = useEditorStore.getState().document?.layers.find((candidate) => candidate.id === layerId);
  expect(layer, 'layer remains in the current document').toBeDefined();
  return layer as Layer;
}

function row(name: string): HTMLElement {
  return screen.getByRole('row', { name });
}

function announcementRegion(): HTMLElement {
  const region = window.document.querySelector('div[aria-live="polite"].sr-only:not([data-selection-outcome])');
  expect(region, 'the layers panel live region is mounted').not.toBeNull();
  return region as HTMLElement;
}

/** What a screen reader would speak: the zero-width repeat marker is not spoken. */
function announced(): string {
  return (announcementRegion().textContent ?? '').replace(/\u200B/gu, '');
}

/** What the DOM holds, marker included — two identical sentences differ here. */
function announcedRaw(): string {
  return announcementRegion().textContent ?? '';
}

function dropGuide(layerName: string): HTMLElement | null {
  return row(layerName).querySelector('span[data-layer-drop-indicator]');
}

function selectedIds(): Set<string> {
  return new Set(useEditorStore.getState().selectedLayerIds);
}

function lastHistoryLabel(): string | undefined {
  const history = useEditorStore.getState().history.undoStack;
  return history[history.length - 1]?.label;
}

function dataTransfer(): DataTransfer {
  const values = new Map<string, string>();

  return {
    dropEffect: 'none',
    effectAllowed: 'uninitialized',
    files: [] as unknown as FileList,
    getData: (type: string) => values.get(type) ?? '',
    items: [] as unknown as DataTransferItemList,
    setData: (type: string, value: string) => {
      values.set(type, value);
    },
    get types() {
      return [...values.keys()];
    },
    clearData: (type?: string) => {
      if (type) values.delete(type);
      else values.clear();
    },
    setDragImage: () => undefined,
  };
}

function firePositionedDragEvent(
  target: HTMLElement,
  type: 'dragover' | 'drop',
  transfer: DataTransfer,
  clientX: number,
  clientY: number,
): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    clientX: { value: clientX },
    clientY: { value: clientY },
    dataTransfer: { value: transfer },
  });
  fireEvent(target, event);
}

async function openContextMenu(layerName: string): Promise<HTMLElement> {
  fireEvent.contextMenu(row(layerName), { clientX: 12, clientY: 12 });
  return screen.findByRole('menu');
}

async function openContextSubmenu(name: string): Promise<void> {
  const trigger = screen.getByRole('menuitem', { name });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowRight' });
  await waitFor(() => expect(screen.getAllByRole('menu')).toHaveLength(2));
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  Object.defineProperty(Element.prototype, 'hasPointerCapture', {
    configurable: true,
    value: () => false,
  });
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    value: () => undefined,
  });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    const rects = [new DOMRect(0, 0, 100, 24)];
    return Object.assign(rects, { item: (index: number) => rects[index] ?? null });
  });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro' });
});

afterEach(() => {
  cleanup();
  closeLayerUngroupReview();
  closeLayerMaskReview();
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
  if (originalClipboardDescriptor) {
    Object.defineProperty(window.navigator, 'clipboard', originalClipboardDescriptor);
  } else {
    Reflect.deleteProperty(window.navigator, 'clipboard');
  }
  if (originalHasPointerCaptureDescriptor) {
    Object.defineProperty(Element.prototype, 'hasPointerCapture', originalHasPointerCaptureDescriptor);
  } else {
    Reflect.deleteProperty(Element.prototype, 'hasPointerCapture');
  }
  if (originalScrollIntoViewDescriptor) {
    Object.defineProperty(Element.prototype, 'scrollIntoView', originalScrollIntoViewDescriptor);
  } else {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('LayersPanel document and row presentation', () => {
  it('reveals an externally selected row without moving focus or following unrelated renders', () => {
    const { base, hero } = installStandardDocument();
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    const canvasFocus = document.createElement('button');
    document.body.append(canvasFocus);
    renderPanel();
    canvasFocus.focus();

    expect(scrollIntoView.mock.instances.at(-1)).toBe(row('Hero Glow'));
    scrollIntoView.mockClear();
    act(() => useEditorStore.getState().setActiveLayer(base.id));

    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    expect(scrollIntoView.mock.instances.at(-1)).toBe(row('Background Plate'));
    expect(document.activeElement).toBe(canvasFocus);

    scrollIntoView.mockClear();
    act(() => useEditorStore.getState().setLayerLocked(base.id, true));
    expect(scrollIntoView).not.toHaveBeenCalled();

    // Move prevents the canvas press from taking focus, so the old row can
    // remain focused even though the active layer changes from the canvas.
    const previousRow = row('Background Plate');
    previousRow.focus();
    scrollIntoView.mockClear();
    act(() => useEditorStore.getState().setActiveLayer(hero.id));
    expect(scrollIntoView.mock.instances.at(-1)).toBe(row('Hero Glow'));
    expect(document.activeElement).toBe(previousRow);
    canvasFocus.remove();
  });

  it('leaves keyboard row navigation to its own focus scrolling', () => {
    installStandardDocument();
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    renderPanel();
    const current = row('Hero Glow');
    current.focus();
    scrollIntoView.mockClear();
    fireEvent.keyDown(current, { key: 'ArrowDown' });
    expect(useEditorStore.getState().activeLayerId).not.toBe('layer-hero');
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it.each([false, true])('settles initial sizing once and yields to early keyboard navigation: %s', (keyboard) => {
    installStandardDocument();
    const frames = new Map<number, FrameRequestCallback>();
    let frameId = 0;
    let resize: (() => void) | undefined;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback);
      return frameId;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    vi.stubGlobal('ResizeObserver', class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        if (target.hasAttribute('data-pro-dock-scroll')) resize = () => this.callback([], this as unknown as ResizeObserver);
      }
      disconnect() {}
      unobserve() {}
    });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    render(<CanvasActionsProvider><TooltipProvider><div data-pro-dock-scroll="stack"><LayersPanel /></div></TooltipProvider></CanvasActionsProvider>);
    scrollIntoView.mockClear();
    if (keyboard) fireEvent.keyDown(row('Hero Glow'), { key: 'ArrowDown' });
    act(() => {
      while (frames.size) {
        const pending = [...frames.values()];
        frames.clear();
        pending.forEach(callback => callback(0));
      }
    });
    expect(scrollIntoView).toHaveBeenCalledTimes(keyboard ? 0 : 1);
    scrollIntoView.mockClear();
    act(() => resize?.());
    expect(frames.size).toBe(0);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it.each(['essentials', 'pro', 'custom-pro'] as const)('fits only whole rows within all panel chrome in %s', (workspace) => {
    installStandardDocument();
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(384);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const top = this.hasAttribute('data-layer-search-query') ? 0
        : this.querySelector('[role="treegrid"]') && this.classList.contains('overflow-hidden') ? 128 : 0;
      // The empty status line between the list and the footer takes no height; the mask controls (28) and the closed Layer tools disclosure (28) follow the list, so they are part of every tail.
      const height = this.className === 'relative' ? 0 : this.tagName === 'DETAILS' || this.tagName === 'SUMMARY' || this.hasAttribute('data-layer-mask-slot') ? 28 : this.classList.contains('sticky') ? 38 : this.hasAttribute('data-layer-id') ? 53
        : this.hasAttribute('data-layer-search-query') ? 553
          : this.classList.contains('overflow-hidden') ? 371 : 384;
      return { x: 0, y: top, top, bottom: top + height, left: 0, right: 270, width: 270, height, toJSON: () => ({}) };
    });
    render(<CanvasActionsProvider><TooltipProvider>
      <div data-pro-dock-custom-split={workspace === 'custom-pro' ? 'true' : undefined}
        {...(workspace === 'essentials' ? { 'data-essential-panel-scroll': 'layers' } : { 'data-pro-dock-scroll': 'stack' })}>
        <LayersPanel />
      </div>
    </TooltipProvider></CanvasActionsProvider>);
    const scroll = screen.getByRole('treegrid', { name: 'Layers' }).closest<HTMLElement>('[data-layer-list-scroll]')!;
    const box = scroll.parentElement!;
    // The 28 px disclosure below the list takes the fourth row's room in this mock, so the footer never covers it.
    expect(box.style.maxHeight).toBe('161px');
    expect(scroll.style.scrollSnapType).toBe('y mandatory');
    expect(box.style.flexShrink).toBe('0');
    expect((parseFloat(box.style.maxHeight) - 2) % 53).toBe(0);
  });

  it.each([159, 371])('starts the selected row within the initial %i px list without scrolling a fitting stack', (height) => {
    installStandardDocument();
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height);
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(371);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const top = this.getAttribute('aria-selected') === 'true' ? 159 : 0;
      return { x: 0, y: top, top, bottom: top + 53, left: 0, right: 270, width: 270, height: 53, toJSON: () => ({}) };
    });
    render(<CanvasActionsProvider><TooltipProvider><div data-essential-panel-scroll="layers"><LayersPanel /></div></TooltipProvider></CanvasActionsProvider>);
    act(() => { while (frames.length) frames.shift()!(0); });
    const scroll = screen.getByRole('treegrid', { name: 'Layers' }).closest<HTMLElement>('[data-layer-list-scroll]')!;
    expect(scroll.scrollTop).toBe(height === 159 ? 159 : 0);
  });

  it('does not reveal an externally selected row while search owns focus or its group is collapsed', async () => {
    const { base, child, group, hero } = installStandardDocument({ collapsed: true });
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    const user = userEvent.setup();
    renderPanel();
    scrollIntoView.mockClear();
    revealFindLayers();

    act(() => useEditorStore.getState().setActiveLayer(child.id));
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(layerById(group.id).collapsed).toBe(true);

    const search = screen.getByRole('searchbox', { name: 'Search layers' });
    await user.type(search, 'background');
    scrollIntoView.mockClear();
    act(() => useEditorStore.getState().setActiveLayer(base.id));
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(search);
    expect((search as HTMLInputElement).value).toBe('background');

    await user.clear(search);
    scrollIntoView.mockClear();
    act(() => useEditorStore.getState().setActiveLayer(hero.id));
    expect(scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: FIND_COPY.reveal }));
  });

  it('explains the no-document state and exposes actionable disabled reasons', async () => {
    const user = userEvent.setup();
    renderPanel();

    expect(screen.getByText('No photo open')).toBeTruthy();
    expect(screen.getByText(FIRST_RUN_EMPTY_COPY.layersPhotoBody)).toBeTruthy();
    // With no document the find tools wait behind Find Layers, which carries the search's refusal.
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getByRole('button', { name: FIND_COPY.reveal })).toBeTruthy();
    revealFindLayers();
    await user.click(screen.getByText('Layer tools', { selector: 'summary' }));
    expect(screen.getByRole('button', { name: 'Copy Summary' }).getAttribute('aria-disabled')).toBe('true');
    // One "more" entry only: the header's "More layer actions" button is gone.
    expect(screen.queryByRole('button', { name: 'More layer actions' })).toBeNull();
    await user.click(screen.getByText('Layer tools', { selector: 'summary' }));
    expect(screen.getByRole('button', { name: 'Open or create a document to add a layer' }).getAttribute('aria-disabled')).toBe('true');
    const groupMeta = layerPanelFooterActionMeta('add-group', { activeLayer: null, hasDocument: false });
    expect(screen.getByRole('button', { name: groupMeta.ariaLabel }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByText('Layer tools', { selector: 'summary' }));
    expect(screen.getByRole('button', { name: 'Select a layer to lock or unlock' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByRole('treegrid', { name: 'Layers' })).toBeNull();
  });

  it('renders top-down tree semantics, layer metadata, and the active-layer readouts', () => {
    installStandardDocument();
    renderPanel();
    revealFindLayers();
    fireEvent.click(screen.getByText('Layer tools', { selector: 'summary' }));

    const treegrid = screen.getByRole('treegrid', { name: 'Layers' });
    expect(treegrid.getAttribute('aria-colcount')).toBe('5');
    expect(treegrid.getAttribute('aria-rowcount')).toBe('4');
    expect(treegrid.getAttribute('aria-multiselectable')).toBe('true');
    expect(within(treegrid).getAllByRole('row').map((element) => element.getAttribute('aria-label'))).toEqual([
      'Retouch Group',
      'Group Child',
      'Hero Glow',
      'Background Plate',
    ]);
    expect(row('Retouch Group').getAttribute('aria-level')).toBe('1');
    expect(row('Retouch Group').getAttribute('aria-expanded')).toBe('true');
    expect(row('Group Child').getAttribute('aria-level')).toBe('2');
    expect(row('Hero Glow').getAttribute('aria-selected')).toBe('true');
    expect(within(row('Hero Glow')).getByText('42% · Multiply · Mask off')).toBeTruthy();
    // The active layer's name is on its row and in the Inspector; the strip above the list does not repeat it, and
    // lock and Clip sit on the Layer Tools row, outside its summary so pressing them never toggles the disclosure.
    expect(screen.queryByText('Hero Glow', { selector: '[data-selected-layer-strip] span' })).toBeNull();
    const selectedControls = document.querySelector('[data-selected-layer-controls]');
    expect(selectedControls?.closest('details[data-layer-tools]')).toBeTruthy();
    expect(within(selectedControls as HTMLElement).getByRole('button', { name: /^(Lock|Unlock) layer Hero Glow$/ })).toBeTruthy();
    expect(within(selectedControls as HTMLElement).getByRole('button', { name: 'Clip to Layer Below' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Blend mode for layer Hero Glow' }).textContent).toContain('Multiply');
    expect(screen.getByRole('slider', { name: 'Opacity for layer Hero Glow' }).getAttribute('aria-valuetext')).toBe('42%');
  });

  it('reserves room for a numbered copy suffix and keeps the full layer name accessible', () => {
    const { hero } = installStandardDocument();
    const base = '02-recessed-mounted-horizontal-mailbox-6-door-high-unit';
    const name = base + ' copy 2';
    useEditorStore.getState().setLayerName(hero.id, name);
    renderPanel();

    const label = within(row(name)).getByRole('button', { name });
    expect(within(label).getByText(base).className).toContain('truncate');
    expect(within(label).getByText('copy 2').className).toContain('shrink-0');
  });

  it('spends the row meta line on what distinguishes a layer and keeps the full detail in its tooltip', async () => {
    installStandardDocument();
    renderPanel();

    // The 10px meta line truncates at the 288px dock width, so an ordinary
    // layer's "100% · Normal" would eat the tokens that actually distinguish it.
    // The colour-label word goes the same way: the row already draws the colour
    // as a 4px stripe named `Color label Red`, and the word was the one token a
    // reader could take in without reading text.
    expect(within(row('Background Plate')).queryByText('100% · Normal')).toBeNull();
    // An ordinary layer has no second line at all, so its name sits centred against the thumbnail.
    expect(within(row('Background Plate')).queryByText('Normal')).toBeNull();
    const heroMeta = within(row('Hero Glow')).getByText('42% · Multiply · Mask off');

    fireEvent.pointerMove(heroMeta);
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip.textContent).toContain('Raster layer: 42% · Multiply · Mask off · Red.');
  });

  it('lets the row meta line clear AA on active, selected and resting rows', () => {
    const fixture = installStandardDocument();
    useEditorStore.getState().setLayerBlendMode(fixture.base.id, 'multiply', false);
    renderPanel();

    function metaClassName(layerName: string): string {
      const meta = within(row(layerName)).getByText(/Normal|Multiply|Group/);
      return meta.className;
    }

    // `text-muted` composites to 2.69:1 on an active row's bg-accent-muted and
    // 3.09:1 on a multi-selected row's bg-active at 10px; the row's own
    // text-primary is 7.21 / 8.28.
    expect(metaClassName('Hero Glow')).not.toContain('text-muted');
    expect(metaClassName('Hero Glow')).not.toContain('text-secondary');
    expect(metaClassName('Background Plate')).toContain('text-secondary');

    act(() => {
      useEditorStore.setState({ selectedLayerIds: [fixture.hero.id, fixture.base.id] });
    });

    expect(metaClassName('Background Plate')).not.toContain('text-secondary');
    expect(metaClassName('Background Plate')).not.toContain('text-muted');
  });

  it('paints the command target louder than the rest of a multi-selection', () => {
    const fixture = installStandardDocument();
    renderPanel();

    act(() => {
      useEditorStore.setState({ selectedLayerIds: [fixture.hero.id, fixture.base.id, fixture.group.id] });
    });

    // Distinct wash hooks let the active command target remain stronger without changing row geometry.
    expect(row('Hero Glow').className).toContain('layer-row-active');
    expect(row('Hero Glow').className).not.toContain('layer-row-selected');
    expect(row('Background Plate').className).toContain('layer-row-selected');
    expect(row('Background Plate').className).not.toContain('layer-row-active');
  });

  it('indents the name, not the row, so the eye keeps one column at every depth', () => {
    installStandardDocument();
    renderPanel();

    function nameCell(layerName: string): HTMLElement {
      const cell = row(layerName).querySelector('[role="gridcell"].min-w-0');
      expect(cell, 'the name gridcell is still findable').not.toBeNull();
      return cell as HTMLElement;
    }

    // Indent on the row moved the visibility toggle and the thumbnail to a
    // different x on every nesting level. Indenting the name cell instead keeps
    // the first two columns on one axis and spends only the name's own budget.
    expect(row('Group Child').style.paddingLeft).toBe('');
    expect(row('Background Plate').style.paddingLeft).toBe('');

    expect(nameCell('Group Child').style.paddingLeft).toBe('10px');
    expect(nameCell('Background Plate').style.paddingLeft).toBe('0px');
  });

  it('announces the result of a visibility toggle once, from the press', async () => {
    installStandardDocument();
    const user = userEvent.setup();
    renderPanel();

    // A live region carries the transition, never the ambient figure: it holds
    // nothing until a press gives it something to say.
    expect(announced()).toBe('');

    await user.click(within(row('Background Plate')).getByRole('button', { name: /^Hide layer Background Plate/ }));
    expect(announced()).toBe('Background Plate hidden.');

    await user.click(within(row('Background Plate')).getByRole('button', { name: /^Show layer Background Plate/ }));
    expect(announced()).toBe('Background Plate shown.');
  });

  it('announces one sentence for a batch toggle, not one per row', async () => {
    const fixture = installStandardDocument();
    const user = userEvent.setup();
    renderPanel();

    act(() => {
      useEditorStore.setState({ selectedLayerIds: [fixture.base.id, fixture.hero.id, fixture.group.id] });
    });

    await user.click(within(row('Background Plate')).getByRole('button', { name: 'Hide 3 selected layers' }));

    // One press changes three layers, and the sentence names the press, not a row.
    expect(announced()).toBe('3 selected layers hidden.');
  });

  it('announces one named result for Solo and Show All', async () => {
    installStandardDocument();
    const user = userEvent.setup();
    renderPanel();

    await openContextMenu('Background Plate');
    await user.click(screen.getByRole('menuitem', { name: 'Show Only This Layer' }));
    expect(announced()).toBe('Background Plate shown alone.');
    expect(useEditorStore.getState().document?.layers.filter((layer) => layer.visible)).toHaveLength(1);

    await openContextMenu('Background Plate');
    await user.click(screen.getByRole('menuitem', { name: 'Show All Layers' }));
    expect(announced()).toBe('All layers shown.');
    expect(useEditorStore.getState().document?.layers.every((layer) => layer.visible)).toBe(true);
  });

  it('announces one named result for an Option-click solo', () => {
    installStandardDocument();
    renderPanel();

    fireEvent.click(within(row('Background Plate')).getByRole('button', { name: /^Hide layer Background Plate/ }), { altKey: true });

    expect(useEditorStore.getState().document?.layers.filter((layer) => layer.visible)).toHaveLength(1);
    expect(announced()).toBe('Background Plate shown alone.');
  });

  it('re-announces two presses that produce the same sentence', async () => {
    const visible = (id: string, name: string): Layer => createRasterLayer({ height: 60, id, name, width: 80 });
    installDocument(createDocument({
      activeLayerId: 'pair-a',
      id: 'document-repeat-toggle',
      layers: [visible('pair-a', 'Pair A'), visible('pair-b', 'Pair B'), visible('pair-c', 'Pair C'), visible('pair-d', 'Pair D')],
      name: 'Repeat Toggle',
      width: 200,
      height: 120,
    }));
    const user = userEvent.setup();
    renderPanel();

    act(() => {
      useEditorStore.setState({ selectedLayerIds: ['pair-a', 'pair-b'] });
    });
    await user.click(within(row('Pair A')).getByRole('button', { name: 'Hide 2 selected layers' }));
    expect(announced()).toBe('2 selected layers hidden.');
    const firstPress = announcedRaw();

    act(() => {
      useEditorStore.setState({ selectedLayerIds: ['pair-c', 'pair-d'] });
    });
    await user.click(within(row('Pair C')).getByRole('button', { name: 'Hide 2 selected layers' }));

    // The spoken sentence is identical, so without the press counter React
    // renders the same string and the region stays silent the second time.
    expect(announced()).toBe('2 selected layers hidden.');
    expect(announcedRaw()).not.toBe(firstPress);
  });

  it('keeps an actual layer row in a bounded panel instead of shrinking its list to zero', () => {
    installStandardDocument();
    renderPanel();
    const viewport = document.querySelector('[data-layer-list-scroll]')!;
    expect(viewport.parentElement?.className).toContain('min-h-10');
    expect(document.querySelector('[data-layer-search-query]')?.className).toContain('h-full');
  });

  it('has no Move down or Move up button in the footer at either end of the stack; Move Layer is the one launcher', () => {
    const base = createRasterLayer({ id: 'bottom', name: 'Bottom', width: 32, height: 32 });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 32, height: 32 });
    installDocument(createDocument({ id: 'boundaries', name: 'Boundaries', width: 32, height: 32,
      layers: [base, top], activeLayerId: base.id }));
    renderPanel();
    expect(screen.queryByRole('button', { name: /^Move layer .* (up|down)$/u })).toBeNull();
    expect(screen.getByRole('button', { name: 'Move Layer' })).toBeTruthy();
    act(() => useEditorStore.getState().setActiveLayer(top.id));
    expect(screen.queryByRole('button', { name: /^Move layer .* (up|down)$/u })).toBeNull();
    expect(screen.getByRole('button', { name: 'Move Layer' })).toBeTruthy();
  });

  it('draws no reorder controls for a one-layer stack', () => {
    const only = createRasterLayer({ id: 'only', name: 'Only', width: 32, height: 32 });
    installDocument(createDocument({ id: 'single', name: 'Single', width: 32, height: 32,
      layers: [only], activeLayerId: only.id }));
    renderPanel();
    expect(screen.queryByRole('button', { name: /^Move layer Only/u })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Move Layer/u })).toBeNull();
  });

  it('refuses the arrange buttons under a filter, with the same sentence the drag path uses', async () => {
    installStandardDocument();
    const user = userEvent.setup();
    renderPanel();
    revealFindLayers();

    expect(screen.getByRole('button', { name: 'Move Layer' }).getAttribute('aria-disabled')).not.toBe('true');

    await user.click(screen.getByRole('button', { name: layerWorkflowDisclosureMeta(true, 0, false).ariaLabel }));
    await user.click(screen.getByRole('button', { name: 'Filter red labeled layers, 1 layer' }));

    // The explicit Move dialog requires an unfiltered stack.
    const refused = screen.getAllByRole('button', { name: 'Clear filters to reorder layers' });
    expect(refused).toHaveLength(1);

    for (const button of refused) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      // A refusal a keyboard user cannot reach is a refusal nobody hears.
      expect(button.tabIndex).toBe(0);
    }
  });

  it('keeps the footer to the six controls that fit the dock', () => {
    installStandardDocument();
    renderPanel();

    // The footer's content box is 288 (the default dock) - 16 (the panel root's
    // p-2) - 2 (this border) - 8 (its p-1) = 262px. Nine 28px boxes with seven
    // 4px gaps need 280, so the ninth was sliced by the dock edge at every desktop
    // viewport (round 7, G3) and justify-between had nothing left to distribute.
    // Seven fit as two groups: 5x28 + 4x4 = 156 and 2x28 + 4 = 60, 216 in 262.
    // UX10 C3 moved the Move Layer launcher in beside the arrows: 3x28 + 2x4 = 92, 248 in 262.
    // Move down and Move up left the foot (shortcuts, drag and the Move dialog remain): the Move Layer
    // launcher joined the first group, and Delete stands alone at the far edge: 188 in 262, and in 223 at the
    // 240px minimum dock.
    // Counted as laid-out boxes, not as role=button nodes: a disabled Dropdown
    // trigger nests its stand-in span around its button and would count twice.
    const footer = screen.getByRole('button', { name: /^New layer/ }).closest('div.justify-between');
    expect(footer, 'the footer is still findable from its first button').not.toBeNull();

    const groups = Array.from((footer as HTMLElement).children);
    expect(groups, 'the footer still splits into two justified groups').toHaveLength(2);
    expect(groups.flatMap((group) => Array.from(group.children))).toHaveLength(6);
    expect(Array.from(groups[1].children)).toHaveLength(1);
    expect(within(groups[1] as HTMLElement).getByRole('button', { name: /^Delete layer / })).toBeTruthy();
    expect(within(groups[0] as HTMLElement).getByRole('button', { name: 'Move Layer' })).toBeTruthy();
    // One glyph size across the row.
    for (const icon of (footer as HTMLElement).querySelectorAll('svg')) expect(icon.getAttribute('class')).toContain('h-4 w-4');

    // The two boundary moves live at Layer > Move to Boundary now, and nowhere in
    // this panel: a name still ending in "to top" or "to bottom" is the regression.
    expect(screen.queryAllByRole('button', { name: /to (top|bottom)$/u })).toHaveLength(0);
  });

  it('carries the clipping consequence into the multi-selection delete dialog', async () => {
    installDocument(createDocument({
      activeLayerId: 'clip-base',
      id: 'document-clip-delete',
      layers: [
        createRasterLayer({ height: 60, id: 'clip-base', name: 'Base Plate', width: 80 }),
        createRasterLayer({ clipToBelow: true, height: 60, id: 'clip-grade', name: 'Grade A', width: 80 }),
        createRasterLayer({ height: 60, id: 'spare', name: 'Spare', width: 80 }),
      ],
      name: 'Clipped Stack',
      width: 200,
      height: 120,
    }));
    const user = userEvent.setup();
    renderPanel();

    act(() => {
      useEditorStore.setState({ selectedLayerIds: ['clip-base', 'spare'] });
    });

    await user.click(screen.getByRole('button', { name: 'Delete 2 selected layers' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Selected Layers' });

    // The multi-selection branch rebuilds the body from scratch, so this is the
    // case that proves it did not drop the clause the single-layer path gained.
    expect(dialog.textContent).toContain('Delete 2 selected layers?');
    expect(dialog.textContent).toContain('The layer clipped to it, “Grade A”, will lose its clipping base.');
    expect(dialog.textContent).toContain('This can be undone from History.');
  });

  it('names the whole selection once, on the label submenu, and draws each color', async () => {
    const fixture = installStandardDocument();
    renderPanel();

    // A single selection keeps the tick, which is truthful about one row.
    await openContextMenu('Hero Glow');
    await openContextSubmenu('Labels');
    expect(screen.getByRole('menuitemradio', { name: 'Red' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('menuitemradio', { name: 'Blue' }).getAttribute('aria-checked')).toBe('false');
    cleanup();

    installStandardDocument();
    renderPanel();
    act(() => {
      useEditorStore.setState({ selectedLayerIds: [fixture.hero.id, fixture.base.id, fixture.group.id] });
    });

    await openContextMenu('Hero Glow');
    await openContextSubmenu('Label 3 Selected Layers');
    const red = screen.getByRole('menuitem', { name: 'Red' });
    expect(red.querySelector<HTMLElement>('[data-layer-label-swatch]')?.style.backgroundColor).toBe('rgb(239, 68, 68)');
    expect(screen.getByRole('menuitem', { name: 'Blue' })).toBeTruthy();

    // The tick would claim a state for three layers on the evidence of one.
    expect(screen.queryAllByRole('menuitemradio')).toEqual([]);
  });

  it('gives every refused control in the panel a reachable, named reason', () => {
    // A layer at the bottom of its parent has nothing below to clip to, so the
    // clipping control is refused. The reason used to live only in a tooltip
    // the disabled button could receive by neither pointer nor focus, behind a
    // focusable wrapper that announced nothing at all.
    installDocument(createDocument({
      activeLayerId: 'lone',
      id: 'document-unclippable',
      layers: [createRasterLayer({ height: 60, id: 'lone', name: 'Lone Plate', width: 80 })],
      name: 'Unclippable',
      width: 200,
      height: 120,
    }));
    renderPanel();
    revealFindLayers();
    fireEvent.click(screen.getByText('Layer tools', { selector: 'summary' }));

    const refusal = screen.getByRole('button', { name: 'Move this layer above a raster or group in the same parent first' });
    expect(refusal.getAttribute('aria-disabled')).toBe('true');
    expect(refusal.tabIndex).toBe(0);
    // Announced once: the button it wraps is hidden while refused.
    expect(screen.queryByRole('button', { name: 'Clip to Layer Below' })).toBeNull();

    cleanup();
    useEditorStore.getState().setDocument(null);
    renderPanel();

    // With no document the chips are gone rather than rendered disabled behind
    // a tooltip nothing can open.
    expect(screen.queryByRole('group', { name: FILTER_COPY.group })).toBeNull();
    revealFindLayers();
    fireEvent.click(screen.getByText('Layer tools', { selector: 'summary' }));
    expect(screen.getByRole('button', { name: 'Select a layer before changing clipping' }).tabIndex).toBe(0);
  });

  it('sizes the layer context menu to the space its anchor actually has', async () => {
    installStandardDocument();
    renderPanel();

    const menu = await openContextMenu('Hero Glow');

    // Radix publishes the available height on Content and SubContent alike;
    // 100vh is the wrong reference for a menu anchored mid-column.
    expect(menu.className).toContain('max-h-[var(--radix-popper-available-height,calc(100vh-24px))]');
    expect(menu.className).not.toContain('max-h-[calc(100vh-24px)]');

    await openContextSubmenu('Masks');
    const submenu = screen.getAllByRole('menu')[1];
    expect(submenu?.className).toContain('max-h-[var(--radix-popper-available-height,calc(100vh-24px))]');
  });

  it('summarizes visible, hidden, group, and text counts from the whole stack', () => {
    const fixture = standardDocument();
    const textLayer: Layer = {
      ...createRasterLayer({ id: 'layer-text', name: 'Headline', width: 640, height: 120 }),
      text: createTextContent(640, 120),
    };
    installDocument(createDocument({
      activeLayerId: fixture.hero.id,
      id: 'document-with-text',
      layers: [...fixture.document.layers, textLayer],
      name: 'Campaign Board',
      width: 640,
      height: 360,
    }));
    renderPanel();
    revealFindLayers();

    const status = screen.getByLabelText('Layer stack status: 4/5 visible, 1 hidden, 1 group, 1 text layer');
    expect(status.textContent).toContain('4/5');
    expect(status.textContent).toContain('1');
  });
});

describe('LayersPanel selection and direct row actions', () => {
  it('selects one layer, toggles membership with Control, and promotes the remaining active layer', () => {
    const { base, hero } = installStandardDocument();
    renderPanel();

    fireEvent.click(row('Background Plate'));
    expect(selectedIds()).toEqual(new Set([base.id]));
    expect(useEditorStore.getState().activeLayerId).toBe(base.id);
    expect(row('Background Plate').getAttribute('aria-selected')).toBe('true');

    fireEvent.click(row('Hero Glow'), { ctrlKey: true });
    expect(selectedIds()).toEqual(new Set([base.id, hero.id]));
    expect(useEditorStore.getState().activeLayerId).toBe(hero.id);
    expect(row('Background Plate').getAttribute('aria-selected')).toBe('true');
    expect(row('Hero Glow').getAttribute('aria-selected')).toBe('true');

    fireEvent.click(row('Hero Glow'), { ctrlKey: true });
    expect(selectedIds()).toEqual(new Set([base.id]));
    expect(useEditorStore.getState().activeLayerId).toBe(base.id);
  });

  it('selects a visible pointer range from the last unmodified anchor', () => {
    const { child, group, hero } = installStandardDocument();
    renderPanel();
    revealFindLayers();
    fireEvent.click(screen.getByText('Layer tools', { selector: 'summary' }));

    fireEvent.click(row('Retouch Group'));
    fireEvent.click(row('Hero Glow'), { shiftKey: true });

    expect(selectedIds()).toEqual(new Set([group.id, child.id, hero.id]));
    expect(useEditorStore.getState().activeLayerId).toBe(hero.id);
    expect(row('Group Child').getAttribute('aria-selected')).toBe('true');
    expect(row('Background Plate').getAttribute('aria-selected')).toBe('false');
    expect(screen.getByRole('button', { name: /^(Lock|Unlock) (all )?3 selected layers/ })).toBeTruthy();
  });

  it('excludes hidden descendants when Shift-selecting across a collapsed group', () => {
    const { base, child, group, hero } = installStandardDocument({ collapsed: true });
    renderPanel();

    fireEvent.click(row('Retouch Group'));
    fireEvent.click(row('Background Plate'), { shiftKey: true });

    expect(selectedIds()).toEqual(new Set([group.id, hero.id, base.id]));
    expect(selectedIds()).not.toContain(child.id);
    expect(screen.queryByRole('row', { name: 'Group Child' })).toBeNull();
    expect(useEditorStore.getState().activeLayerId).toBe(base.id);
  });

  it('moves the active row with arrows and extends selection with Shift+Arrow', () => {
    const { child, hero } = installStandardDocument();
    renderPanel();

    fireEvent.keyDown(row('Hero Glow'), { key: 'ArrowUp' });
    expect(useEditorStore.getState().activeLayerId).toBe(child.id);
    expect(selectedIds()).toEqual(new Set([child.id]));
    expect(document.activeElement).toBe(row('Group Child'));

    fireEvent.keyDown(row('Group Child'), { key: 'ArrowDown', shiftKey: true });
    expect(useEditorStore.getState().activeLayerId).toBe(hero.id);
    expect(selectedIds()).toEqual(new Set([child.id, hero.id]));
    expect(row('Group Child').getAttribute('aria-selected')).toBe('true');
    expect(row('Hero Glow').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(row('Hero Glow'));
  });

  it('moves to the first and last visible rows with Home and End', () => {
    const { base, group } = installStandardDocument();
    renderPanel();

    fireEvent.keyDown(row('Hero Glow'), { key: 'Home' });
    expect(useEditorStore.getState().activeLayerId).toBe(group.id);
    expect(document.activeElement).toBe(row('Retouch Group'));

    fireEvent.keyDown(row('Retouch Group'), { key: 'End' });
    expect(useEditorStore.getState().activeLayerId).toBe(base.id);
    expect(document.activeElement).toBe(row('Background Plate'));
  });

  it('activates a filtered endpoint when it is already the roving fallback row', async () => {
    const { base, hero } = installStandardDocument();
    const user = userEvent.setup();
    renderPanel();
    revealFindLayers();

    await user.type(screen.getByRole('searchbox', { name: 'Search layers' }), 'background');
    expect(useEditorStore.getState().activeLayerId).toBe(hero.id);
    expect(row('Background Plate').tabIndex).toBe(0);

    fireEvent.keyDown(row('Background Plate'), { key: 'Home' });
    expect(useEditorStore.getState().activeLayerId).toBe(base.id);
    expect(selectedIds()).toEqual(new Set([base.id]));
    expect(document.activeElement).toBe(row('Background Plate'));
  });

  it('collapses, expands, and traverses parent-child rows with Left and Right', () => {
    const { child, group } = installStandardDocument();
    useEditorStore.getState().setActiveLayer(group.id);
    renderPanel();

    row('Retouch Group').focus();
    fireEvent.keyDown(row('Retouch Group'), { key: 'ArrowLeft' });
    expect(layerById(group.id).collapsed).toBe(true);
    expect(screen.queryByRole('row', { name: 'Group Child' })).toBeNull();
    expect(document.activeElement).toBe(row('Retouch Group'));

    fireEvent.keyDown(row('Retouch Group'), { key: 'ArrowRight' });
    expect(layerById(group.id).collapsed).toBe(false);
    expect(row('Group Child')).toBeTruthy();
    expect(document.activeElement).toBe(row('Retouch Group'));

    // An open group's Right enters the row's controls, as on any row; Down reaches the first child.
    fireEvent.keyDown(row('Retouch Group'), { key: 'ArrowRight' });
    expect(useEditorStore.getState().activeLayerId).toBe(group.id);
    expect(document.activeElement).toBe(within(row('Retouch Group')).getByRole('button', { name: /^Hide / }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    fireEvent.keyDown(row('Retouch Group'), { key: 'ArrowDown' });
    expect(useEditorStore.getState().activeLayerId).toBe(child.id);
    expect(document.activeElement).toBe(row('Group Child'));

    fireEvent.keyDown(row('Group Child'), { key: 'ArrowLeft' });
    expect(useEditorStore.getState().activeLayerId).toBe(group.id);
    expect(document.activeElement).toBe(row('Retouch Group'));
  });

  it('does not turn Shift plus Left or Right hierarchy navigation into range selection', () => {
    const { child, group } = installStandardDocument();
    useEditorStore.getState().setActiveLayer(group.id);
    renderPanel();

    row('Retouch Group').focus();
    fireEvent.keyDown(row('Retouch Group'), { key: 'ArrowRight', shiftKey: true });
    expect(useEditorStore.getState().activeLayerId).toBe(group.id);
    expect(selectedIds()).toEqual(new Set([group.id]));

    act(() => useEditorStore.getState().setActiveLayer(child.id));

    fireEvent.keyDown(row('Group Child'), { key: 'ArrowLeft', shiftKey: true });
    expect(useEditorStore.getState().activeLayerId).toBe(group.id);
    expect(selectedIds()).toEqual(new Set([group.id]));
    expect(document.activeElement).toBe(row('Retouch Group'));
  });

  it('uses Control+Space to add and remove a focused row without losing the other selection', () => {
    const { base, hero } = installStandardDocument();
    renderPanel();

    fireEvent.keyDown(row('Background Plate'), { ctrlKey: true, key: ' ' });
    expect(selectedIds()).toEqual(new Set([hero.id, base.id]));
    expect(useEditorStore.getState().activeLayerId).toBe(base.id);

    fireEvent.keyDown(row('Background Plate'), { ctrlKey: true, key: ' ' });
    expect(selectedIds()).toEqual(new Set([hero.id]));
    expect(useEditorStore.getState().activeLayerId).toBe(hero.id);
  });

  it('updates selected layers together from the row visibility and header lock controls', async () => {
    const { base, hero } = installStandardDocument();
    useEditorStore.getState().setLayerSelection([hero.id, base.id], hero.id);
    const user = userEvent.setup();
    renderPanel();
    revealFindLayers();
    fireEvent.click(screen.getByText('Layer tools', { selector: 'summary' }));

    expect(screen.getByRole('combobox', { name: 'Blend mode for 2 selected layers' })).toBeTruthy();
    await user.click(within(row('Hero Glow')).getByRole('button', { name: 'Show 2 selected layers' }));
    expect(layerById(hero.id).visible).toBe(true);
    expect(layerById(base.id).visible).toBe(true);
    expect(within(row('Hero Glow')).getByRole('button', { name: 'Hide 2 selected layers' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Unlock all 2 selected layers (some are locked)' }));
    expect(layerById(hero.id).locked).toBe(false);
    expect(layerById(base.id).locked).toBe(false);
    expect(screen.getByRole('button', { name: 'Lock 2 selected layers' })).toBeTruthy();
  });

  it('locks and unlocks a layer from its own row without opening the find tools', async () => {
    const { hero } = installStandardDocument();
    const user = userEvent.setup();
    renderPanel();

    // The Layer Tools lock sits in the closed find popover (0x0); the row's lock track is reachable as it renders.
    const unlock = within(row('Hero Glow')).getByRole('button', { name: 'Unlock layer Hero Glow' });
    expect(unlock.getAttribute('aria-pressed')).toBe('true');
    expect(unlock.className.split(' ')).not.toContain('hidden');
    await user.click(unlock);
    expect(layerById(hero.id).locked).toBe(false);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Unlock layer');
    // The Unlock button leaves with the lock; focus stays in the row instead of dropping to the page.
    await waitFor(() => expect(row('Hero Glow').contains(globalThis.document.activeElement)).toBe(true));

    // Unlocked: the row has no lock button at all (the name keeps the width); "Lock" lives in the context menu.
    expect(within(row('Hero Glow')).queryByRole('button', { name: 'Lock layer Hero Glow' })).toBeNull();
    expect(row('Hero Glow').querySelector('[data-layer-row-lock]')).toBeNull();
    useEditorStore.getState().setLayerLocked(hero.id, true, false);
    expect(await within(row('Hero Glow')).findByRole('button', { name: 'Unlock layer Hero Glow' })).toBeTruthy();
  });

  it('switches between layer pixels and its mask, while Shift-click toggles mask enablement', async () => {
    const { base, hero } = installUnlockedHeroDocument();
    const user = userEvent.setup();
    renderPanel();

    await user.click(within(row('Background Plate')).getByRole('button', { name: 'Select pixels for layer Background Plate' }));
    expect(useEditorStore.getState().activeLayerId).toBe(base.id);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'layer', layerId: base.id });

    const maskButton = within(row('Hero Glow')).getByRole('button', {
      name: 'Select layer mask for Hero Glow. Shift-click to enable mask, ' + altKeyName() + '-click to view it alone, ' + primaryKeyName() + '-click to load it as a selection.',
    });
    await user.click(maskButton);
    expect(useEditorStore.getState().activeLayerId).toBe(hero.id);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId: hero.id });

    const activeMaskButton = within(row('Hero Glow')).getByRole('button', {
      name: 'Layer mask selected for Hero Glow. Shift-click to enable mask, ' + altKeyName() + '-click to view it alone, ' + primaryKeyName() + '-click to load it as a selection.',
    });
    fireEvent.click(activeMaskButton, { shiftKey: true });
    expect(layerById(hero.id).maskEnabled).toBe(true);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId: hero.id });
    expect(within(row('Hero Glow')).getByRole('button', {
      name: 'Layer mask selected for Hero Glow. Shift-click to disable mask, ' + altKeyName() + '-click to view it alone, ' + primaryKeyName() + '-click to load it as a selection.',
    })).toBeTruthy();
  });

  it('keeps painting on the mask when the layer menu opens or runs a mask item, until the pixel thumbnail is clicked', async () => {
    const { hero } = installStandardDocument();
    const user = userEvent.setup();
    renderPanel();

    await user.click(within(row('Hero Glow')).getByRole('button', { name: /^Select layer mask for Hero Glow\./ }));
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId: hero.id });

    await openContextMenu('Hero Glow');
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId: hero.id });
    await openContextSubmenu('Masks');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show Mask Alone' }));
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId: hero.id });

    await user.click(within(row('Hero Glow')).getByRole('button', { name: 'Select pixels for layer Hero Glow' }));
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'layer', layerId: hero.id });
  });

  it('keeps the painting ring on a mask that is off, and marks the mask shown on the canvas', () => {
    const { hero } = installStandardDocument();
    act(() => {
      if (layerById(hero.id).maskEnabled) useEditorStore.getState().toggleLayerMaskEnabled(hero.id);
      useEditorStore.getState().setActiveLayer(hero.id);
      useEditorStore.getState().setActiveEditTarget({ kind: 'mask', layerId: hero.id });
    });
    renderPanel();
    const maskButton = within(row('Hero Glow')).getByRole('button', { name: /^Layer mask selected for Hero Glow\./ });
    expect(maskButton.className).toContain('0_0_0_3px_var(--accent)');
    expect(maskButton.className).not.toContain('ring-danger');
    expect(maskButton.querySelector('.text-danger')).not.toBeNull();
    expect(maskButton.querySelector('[data-mask-viewed]')).toBeNull();
    try {
      act(() => useMaskViewStore.getState().toggle(useEditorStore.getState().document!.id, hero.id, 'alone'));
      expect(maskButton.querySelector('[data-mask-viewed]')).not.toBeNull();
    } finally {
      act(() => useMaskViewStore.getState().clear());
    }
  });

  it('leaves another layer’s mask view when painting moves to this mask, and keeps this mask’s own view', () => {
    const { base, hero } = installStandardDocument();
    const documentId = useEditorStore.getState().document!.id;
    renderPanel();
    const maskButton = within(row('Hero Glow')).getByRole('button', { name: /^Select layer mask for Hero Glow\./ });
    try {
      act(() => useMaskViewStore.getState().toggle(documentId, base.id, 'alone'));
      fireEvent.click(maskButton);
      expect(useMaskViewStore.getState().mode).toBeNull();
      act(() => useMaskViewStore.getState().toggle(documentId, hero.id, 'overlay'));
      fireEvent.click(maskButton);
      expect(useMaskViewStore.getState()).toMatchObject({ layerId: hero.id, mode: 'overlay' });
    } finally {
      act(() => useMaskViewStore.getState().clear());
    }
  });

  it('Cmd/Ctrl+Click on an inactive mask thumbnail loads that mask without switching layers and reports empty/unavailable outcomes', async () => {
    const { base, hero } = installStandardDocument();
    const originalSelectMask = useEditorStore.getState().selectFromActiveLayerMask;
    const selectFromActiveLayerMask = vi.fn<typeof originalSelectMask>(async () => 'applied');
    const showToast = vi.fn();
    useEditorStore.setState({ selectFromActiveLayerMask });
    useEditorStore.getState().setActiveLayer(base.id);
    useMaskViewStore.getState().clear();
    try {
      renderPanel({ showToast });
      const heroMaskButton = within(row('Hero Glow')).getByRole('button', {
        name: 'Select layer mask for Hero Glow. Shift-click to enable mask, ' + altKeyName() + '-click to view it alone, ' + primaryKeyName() + '-click to load it as a selection.',
      });

      fireEvent.click(heroMaskButton, { metaKey: true });
      fireEvent.click(heroMaskButton, { ctrlKey: true, shiftKey: true });
      fireEvent.click(heroMaskButton, { metaKey: true, altKey: true });
      fireEvent.click(heroMaskButton, { metaKey: true, shiftKey: true, altKey: true });

      expect(useEditorStore.getState().activeLayerId).toBe(base.id);
      expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'layer', layerId: base.id });
      // Cmd/Ctrl+Alt loads with subtract; it must not also open the mask alone.
      expect(useMaskViewStore.getState().mode).toBeNull();
      expect(selectFromActiveLayerMask.mock.calls).toEqual([
        ['replace', undefined, hero.id],
        ['add', undefined, hero.id],
        ['subtract', undefined, hero.id],
        ['intersect', undefined, hero.id],
      ]);
      await waitFor(() => expect(showToast).not.toHaveBeenCalled());

      selectFromActiveLayerMask.mockResolvedValueOnce('empty');
      fireEvent.click(heroMaskButton, { metaKey: true });
      await waitFor(() => expect(showToast).toHaveBeenCalledWith(MENU_BAR_SELECTION_COPY.maskEmpty, 'info'));

      selectFromActiveLayerMask.mockResolvedValueOnce('unavailable');
      fireEvent.click(heroMaskButton, { metaKey: true });
      await waitFor(() => expect(showToast).toHaveBeenCalledWith(MENU_BAR_SELECTION_COPY.maskUnavailable, 'error'));

      showToast.mockClear();
      selectFromActiveLayerMask.mockResolvedValueOnce('superseded');
      fireEvent.click(heroMaskButton, { metaKey: true });
      await waitFor(() => expect(selectFromActiveLayerMask).toHaveBeenCalledTimes(7));
      expect(showToast).not.toHaveBeenCalled();
    } finally {
      useEditorStore.setState({ selectFromActiveLayerMask: originalSelectMask });
    }
  });

  it('Cmd/Ctrl+Click on a raster pixel thumbnail loads alpha selection without switching layers or clearing Mask View', async () => {
    const { base, hero, group } = installStandardDocument();
    const originalAlpha = useEditorStore.getState().alphaToSelection;
    const alphaToSelection = vi.fn<typeof originalAlpha>(async () => 'applied');
    const showToast = vi.fn();
    useEditorStore.setState({ alphaToSelection });
    useEditorStore.getState().setActiveLayer(hero.id);
    const docId = useEditorStore.getState().document!.id;
    useMaskViewStore.getState().toggle(docId, hero.id, 'alone');
    try {
      renderPanel({ showToast });
      const baseThumb = within(row('Background Plate')).getByRole('button', { name: 'Select pixels for layer Background Plate' });

      fireEvent.click(baseThumb, { metaKey: true, shiftKey: true });
      fireEvent.click(baseThumb, { ctrlKey: true });
      fireEvent.click(baseThumb, { metaKey: true, altKey: true });
      fireEvent.click(baseThumb, { metaKey: true, shiftKey: true, altKey: true });

      expect(useEditorStore.getState().activeLayerId).toBe(hero.id);
      expect(useMaskViewStore.getState().mode).toBe('alone');
      expect(alphaToSelection.mock.calls).toEqual([
        [base.id, 'add'],
        [base.id, 'replace'],
        [base.id, 'subtract'],
        [base.id, 'intersect'],
      ]);
      await waitFor(() => expect(showToast).not.toHaveBeenCalled());

      alphaToSelection.mockResolvedValueOnce('empty');
      fireEvent.click(baseThumb, { metaKey: true });
      await waitFor(() => expect(showToast).toHaveBeenCalledWith(MENU_BAR_SELECTION_COPY.alphaEmpty, 'info'));

      alphaToSelection.mockResolvedValueOnce('unavailable');
      fireEvent.click(baseThumb, { metaKey: true });
      await waitFor(() => expect(showToast).toHaveBeenCalledWith(MENU_BAR_SELECTION_COPY.alphaUnavailable, 'error'));

      // A non-raster thumbnail keeps the active layer and says alpha is unavailable rather than doing nothing.
      alphaToSelection.mockClear();
      showToast.mockClear();
      alphaToSelection.mockResolvedValueOnce('no-layer');
      const groupThumb = within(row(group.name)).getByRole('button', { name: `Select group ${group.name}` });
      fireEvent.click(groupThumb, { metaKey: true });
      expect(useEditorStore.getState().activeLayerId).toBe(hero.id);
      expect(alphaToSelection.mock.calls).toEqual([[group.id, 'replace']]);
      await waitFor(() => expect(showToast).toHaveBeenCalledExactlyOnceWith(MENU_BAR_SELECTION_COPY.alphaUnavailable, 'error'));
    } finally {
      useMaskViewStore.getState().clear();
      useEditorStore.setState({ alphaToSelection: originalAlpha });
    }
  });

  it('reports empty mask outcomes from mask-select context menu actions', async () => {
    const { hero } = installStandardDocument();
    const originalSelectMask = useEditorStore.getState().selectFromActiveLayerMask;
    const selectFromActiveLayerMask = vi.fn<typeof originalSelectMask>(async () => 'empty');
    const showToast = vi.fn();
    useEditorStore.setState({ selectFromActiveLayerMask });
    try {
      renderPanel({ showToast });
      for (const label of [MASK_COMMAND_COPY.selection, MASK_COMMAND_COPY.add, MASK_COMMAND_COPY.subtract, MASK_COMMAND_COPY.intersect]) {
        showToast.mockClear();
        await openContextMenu(hero.name);
        await openContextSubmenu('Masks');
        fireEvent.click(screen.getByRole('menuitem', { name: label }));
        await waitFor(() => expect(showToast).toHaveBeenCalledWith(MENU_BAR_SELECTION_COPY.maskEmpty, 'info'));
      }
    } finally {
      useEditorStore.setState({ selectFromActiveLayerMask: originalSelectMask });
    }
  });
});

describe('LayersPanel groups, filters, and rename', () => {
  it('reviews one context group without mutating selected peers or History on Cancel', async () => {
    const { group, child, hero } = installStandardDocument();
    useEditorStore.getState().setLayerSelection([group.id, hero.id], group.id);
    renderPanel();
    const before = useEditorStore.getState();
    await openContextMenu(group.name);
    await openContextSubmenu('Groups');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ungroup Layer' }));
    const review = useLayerUngroupReviewStore.getState().review;
    expect(review).toMatchObject({ groupId: group.id, phase: 'review' });
    expect(review?.origin?.panel.deref()?.contains(review.origin.filters.deref() ?? null)).toBe(true);
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(selectedIds()).toEqual(new Set([group.id, hero.id]));
    act(() => closeLayerUngroupReview());
    expect(layerById(child.id).parentId).toBe(group.id);
    expect(selectedIds()).toEqual(new Set([group.id, hero.id]));
  });

  it('retains the existing unselected-row activation before capturing Ungroup review', async () => {
    const { group, child } = installStandardDocument();
    renderPanel();
    const history = useEditorStore.getState().history;
    await openContextMenu(group.name);
    expect(useEditorStore.getState().activeLayerId).toBe(group.id);
    expect(selectedIds()).toEqual(new Set([group.id]));
    await openContextSubmenu('Groups');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ungroup Layer' }));
    expect(useEditorStore.getState().history).toBe(history);
    act(() => confirmLayerUngroupReview());
    expect(useLayerUngroupReviewStore.getState().review?.phase).toBe('applied');
    expect(layerById(child.id).parentId).toBeNull();
    expect(useEditorStore.getState().document?.layers.some((layer) => layer.id === group.id)).toBe(false);
  });

  it('makes a filtered-out active target clear and recoverable without disabling its safe controls', async () => {
    installStandardDocument();
    const user = userEvent.setup();
    renderPanel();
    revealFindLayers();

    await user.type(screen.getByRole('searchbox', { name: 'Search layers' }), 'background');

    const notice = selectedLayersOutsideFilteredViewNotice(1);
    const status = screen.getByText(notice.message).closest('[role="status"]');
    expect(status).toBeDefined();
    expect(status?.textContent).toContain(notice.message);
    expect(screen.getByRole('button', { name: 'Clear Filters' })).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Opacity for layer Hero Glow' }).getAttribute('aria-disabled')).not.toBe('true');

    await user.click(screen.getByRole('button', { name: 'Clear Filters' }));
    expect(screen.queryByText(notice.message)).toBeNull();
    expect(row('Hero Glow')).toBeTruthy();
  });

  it('treats an empty group as a tree leaf with no collapse control or history action', () => {
    const empty = createGroupLayer({ collapsed: false, id: 'empty-group', name: 'Empty Group', width: 100, height: 80 });
    const base = createRasterLayer({ id: 'empty-base', name: 'Base', width: 100, height: 80 });
    installDocument(createDocument({ activeLayerId: empty.id, id: 'empty-group-document', layers: [base, empty], name: 'Empty group', width: 100, height: 80 }));
    renderPanel();

    const emptyRow = row('Empty Group');
    expect(emptyRow.getAttribute('aria-expanded')).toBeNull();
    expect(within(emptyRow).queryByRole('button', { name: /group$/ })).toBeNull();

    emptyRow.focus();
    fireEvent.keyDown(emptyRow, { key: 'ArrowLeft' });
    fireEvent.keyDown(emptyRow, { key: 'ArrowRight' });
    expect(layerById(empty.id).collapsed).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('collapses and expands a group while preserving its descendant in the document', async () => {
    const { child, group } = installStandardDocument();
    const user = userEvent.setup();
    renderPanel();

    await user.click(within(row('Retouch Group')).getByRole('button', { name: 'Collapse group' }));
    expect(layerById(group.id).collapsed).toBe(true);
    expect(screen.queryByRole('row', { name: 'Group Child' })).toBeNull();
    expect(row('Retouch Group').getAttribute('aria-expanded')).toBe('false');
    expect(layerById(child.id).parentId).toBe(group.id);

    await user.click(within(row('Retouch Group')).getByRole('button', { name: 'Expand group' }));
    expect(layerById(group.id).collapsed).toBe(false);
    expect(row('Group Child').getAttribute('aria-level')).toBe('2');
    expect(row('Retouch Group').getAttribute('aria-expanded')).toBe('true');
  });

  it('searches by layer name, reports the match count, disables reordering, and clears the query', async () => {
    installStandardDocument();
    const user = userEvent.setup();
    renderPanel();
    revealFindLayers();

    const search = screen.getByRole('searchbox', { name: 'Search layers' });
    await user.type(search, 'hero');

    expect(screen.getByRole('treegrid', { name: 'Layers' }).getAttribute('aria-rowcount')).toBe('1');
    expect(row('Hero Glow').getAttribute('draggable')).toBe('false');
    expect(row('Hero Glow').getAttribute('title')).toBe('Clear filters to reorder layers');
    expect(screen.getByText('1/4')).toBeTruthy();
    expect(screen.queryByRole('row', { name: 'Background Plate' })).toBeNull();
    await user.click(screen.getByText('Layer tools', { selector: 'summary' }));
    expect(screen.getByRole('button', { name: 'Copy Summary' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Clear layer search' }));
    expect(screen.getByRole('treegrid', { name: 'Layers' }).getAttribute('aria-rowcount')).toBe('4');
    expect(row('Hero Glow').getAttribute('draggable')).toBe('true');
    expect((search as HTMLInputElement).value).toBe('');
  });

  it('keeps label filters compact until requested, then reports active filters and retains clear access', async () => {
    installStandardDocument();
    const user = userEvent.setup();
    renderPanel();
    revealFindLayers();

    const disclosure = screen.getByRole('button', { name: layerWorkflowDisclosureMeta(true, 0, false).ariaLabel });
    expect(disclosure.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('group', { name: FILTER_COPY.group })).toBeNull();
    expect(screen.queryByRole('button', { name: FILTER_COPY.clear })).toBeNull();

    disclosure.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: layerWorkflowDisclosureMeta(true, 0, true).ariaLabel }).getAttribute('aria-expanded')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Filter red labeled layers, 1 layer' }));

    expect(screen.getByRole('button', { name: layerWorkflowDisclosureMeta(true, 1, true).ariaLabel }).textContent).toContain('Filters · 1 active');
    expect(screen.getByRole('button', { name: FILTER_COPY.clear }).getAttribute('aria-disabled')).toBeNull();

    await user.click(screen.getByRole('button', { name: layerWorkflowDisclosureMeta(true, 1, true).ariaLabel }));
    expect(screen.queryByRole('group', { name: FILTER_COPY.group })).toBeNull();
    expect(screen.getByRole('button', { name: layerWorkflowDisclosureMeta(true, 1, false).ariaLabel })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: FILTER_COPY.clear }));
    const clearedDisclosure = screen.getByRole('button', { name: FIND_COPY.reveal });
    expect(clearedDisclosure).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(clearedDisclosure));
  });

  it('shows exact query-and-label empty copy and clears both filters in one action', async () => {
    installStandardDocument();
    const user = userEvent.setup();
    renderPanel();
    revealFindLayers();

    await user.click(screen.getByRole('button', { name: layerWorkflowDisclosureMeta(true, 0, false).ariaLabel }));
    expect(screen.getByRole('group', { name: FILTER_COPY.group })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Filter red labeled layers, 1 layer' }));
    expect(screen.getByRole('button', { name: 'Showing red labeled layers, 1 layer' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('treegrid', { name: 'Layers' }).getAttribute('aria-rowcount')).toBe('1');
    expect(row('Hero Glow')).toBeTruthy();

    await user.type(screen.getByRole('searchbox', { name: 'Search layers' }), 'background');
    expect(screen.getByText('No matching layers')).toBeTruthy();
    expect(screen.getByText('No layer labeled Red matches “background”.')).toBeTruthy();
    expect(screen.queryByRole('treegrid', { name: 'Layers' })).toBeNull();

    // One button: the filtered-out selection's notice already offers it.
    await user.click(screen.getByRole('button', { name: 'Clear Filters' }));
    const recoveryDisclosure = screen.getByRole('button', { name: FIND_COPY.reveal });
    await waitFor(() => expect(document.activeElement).toBe(recoveryDisclosure));
    expect(screen.getByRole('treegrid', { name: 'Layers' }).getAttribute('aria-rowcount')).toBe('4');

    revealFindLayers();
    await user.click(screen.getByRole('button', { name: 'Filter red labeled layers, 1 layer' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search layers' }), 'background');

    await user.click(screen.getByRole('button', { name: FILTER_COPY.clear }));
    expect(screen.getByRole('treegrid', { name: 'Layers' }).getAttribute('aria-rowcount')).toBe('4');
    revealFindLayers();
    expect(screen.getByRole('button', { name: 'Showing all layer labels, 4 layers' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: FILTER_COPY.clear })).toBeNull();
  });

  it('forces a collapsed group open only in filtered results so a matching descendant stays discoverable', async () => {
    installStandardDocument({ collapsed: true });
    const user = userEvent.setup();
    renderPanel();
    revealFindLayers();

    expect(screen.queryByRole('row', { name: 'Group Child' })).toBeNull();
    expect(row('Retouch Group').getAttribute('aria-expanded')).toBe('false');

    await user.type(screen.getByRole('searchbox', { name: 'Search layers' }), 'group child');
    expect(row('Retouch Group').getAttribute('aria-expanded')).toBe('true');
    expect(within(row('Retouch Group')).queryByRole('button', { name: 'Collapse group' })).toBeNull();
    expect(row('Group Child').getAttribute('aria-level')).toBe('2');
    expect(layerById('layer-group').collapsed).toBe(true);

    fireEvent.keyDown(row('Retouch Group'), { key: 'ArrowLeft' });
    expect(layerById('layer-group').collapsed).toBe(true);
    fireEvent.keyDown(row('Retouch Group'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(row('Group Child'));
  });

  it('commits a trimmed F2 rename and cancels a later rename with Escape', async () => {
    const { hero } = installStandardDocument();
    const user = userEvent.setup();
    renderPanel();

    fireEvent.keyDown(within(row('Hero Glow')).getByRole('button', { name: 'Hero Glow' }), { key: 'F2' });
    const rename = within(row('Hero Glow')).getByRole('textbox', { name: 'Rename Hero Glow' });
    await user.clear(rename);
    await user.type(rename, '  Hero Final  {Enter}');

    expect(layerById(hero.id).name).toBe('Hero Final');
    expect(row('Hero Final')).toBeTruthy();
    expect(screen.queryByRole('row', { name: 'Hero Glow' })).toBeNull();

    await user.click(within(row('Hero Final')).getByRole('button', { name: 'Rename Hero Final' }));
    const cancelledRename = within(row('Hero Final')).getByRole('textbox');
    await user.clear(cancelledRename);
    await user.type(cancelledRename, 'Should Not Save{Escape}');
    expect(layerById(hero.id).name).toBe('Hero Final');
    expect(within(row('Hero Final')).queryByRole('textbox')).toBeNull();
  });

  it('keeps a focused rename draft steady when the active layer changes elsewhere', async () => {
    const { base } = installStandardDocument();
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    const user = userEvent.setup();
    renderPanel();

    fireEvent.keyDown(within(row('Hero Glow')).getByRole('button', { name: 'Hero Glow' }), { key: 'F2' });
    const rename = within(row('Hero Glow')).getByRole('textbox', { name: 'Rename Hero Glow' });
    await user.clear(rename);
    await user.type(rename, 'Unfinished name');
    scrollIntoView.mockClear();
    act(() => useEditorStore.getState().setActiveLayer(base.id));

    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(rename);
    expect((rename as HTMLInputElement).value).toBe('Unfinished name');
  });
});

describe('LayersPanel footer, clipboard, context menu, and drag wiring', () => {
  it('guards context-menu rasterization before it activates another text layer', async () => {
    const active = {
      ...createRasterLayer({ name: 'Headline', width: 120, height: 60 }),
      text: createTextContent(120, 60),
    };
    const neighbor = {
      ...createRasterLayer({ name: 'Caption', width: 120, height: 60 }),
      text: createTextContent(120, 60),
    };
    installDocument(createDocument({ activeLayerId: active.id, layers: [active, neighbor], name: 'Poster', width: 120, height: 60 }));
    const hasInlineTextDraft = vi.fn(() => true);
    const showToast = vi.fn();
    renderPanel({ hasInlineTextDraft, showToast });
    const user = userEvent.setup();
    const before = useEditorStore.getState();
    await openContextMenu(neighbor.name);
    await openContextSubmenu('Text');
    await user.click(screen.getByRole('menuitem', { name: 'Rasterize Text Layer' }));

    expect(hasInlineTextDraft.mock.calls).toEqual([[before.document?.id], [before.document?.id]]);
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(useEditorStore.getState().activeLayerId).toBe(active.id);
    expect(showToast).toHaveBeenCalledExactlyOnceWith(textPlacementCopy.finishCanvasDraft, 'info', undefined, undefined,
      expect.objectContaining({ ending: { kind: 'condition', key: 'inline-text-draft' } }));
  });

  it('adds the first layer and group from the empty-stack state and enables footer actions', async () => {
    installDocument(createDocument({ id: 'empty-document', layers: [], name: 'Empty Stack', width: 100, height: 80 }));
    const user = userEvent.setup();
    renderPanel();

    expect(screen.getByText('No layers yet')).toBeTruthy();
    expect(screen.getByText(FIRST_RUN_EMPTY_COPY.layersEmptyBody)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'New Layer' }));
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    expect(screen.getByRole('treegrid', { name: 'Layers' }).getAttribute('aria-rowcount')).toBe('1');
    expect(screen.getByRole('button', { name: /^Duplicate layer / })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: GROUP_COPY.launcher }));
    await user.click(screen.getByRole('menuitem', { name: GROUP_COPY.empty }));
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
    expect(screen.getByRole('treegrid', { name: 'Layers' }).getAttribute('aria-rowcount')).toBe('2');
  });

  it('confirms footer deletion before removing the active layer', async () => {
    const { hero } = installStandardDocument();
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'Delete layer Hero Glow' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Layer' });
    expect(dialog.textContent).toContain('Hero Glow');
    expect(dialog.textContent).toContain('This can be undone from History.');
    expect(layerById(hero.id)).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Delete Layer' }));
    await waitFor(() => expect(useEditorStore.getState().document?.layers.some((layer) => layer.id === hero.id)).toBe(false));
    expect(screen.queryByRole('row', { name: 'Hero Glow' })).toBeNull();
    const deleteHistory = useEditorStore.getState().history.undoStack;
    expect(deleteHistory[deleteHistory.length - 1]?.label).toBe('Delete layer');
  });

  it('withdraws a reviewed deletion after a document or selection change, even if the old target returns', async () => {
    const { base, hero } = installStandardDocument();
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'Delete layer Hero Glow' }));
    expect(await screen.findByRole('alertdialog', { name: 'Delete Layer' })).toBeTruthy();
    act(() => useEditorStore.getState().setActiveLayer(base.id));
    act(() => useEditorStore.getState().setActiveLayer(hero.id));
    expect(screen.queryByRole('alertdialog', { name: 'Delete Layer' })).toBeNull();
    expect(layerById(hero.id)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Delete layer Hero Glow' }));
    expect(await screen.findByRole('alertdialog', { name: 'Delete Layer' })).toBeTruthy();
    act(() => useEditorStore.getState().setDocument(standardDocument().document));
    expect(screen.queryByRole('alertdialog', { name: 'Delete Layer' })).toBeNull();
    expect(layerById(hero.id)).toBeTruthy();
  });

  it('refuses Delete when its reviewed selection changes before the Confirm click handler', async () => {
    const { base, hero } = installStandardDocument();
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'Delete layer Hero Glow' }));
    const confirm = within(await screen.findByRole('alertdialog', { name: 'Delete Layer' }))
      .getByRole('button', { name: 'Delete Layer' });
    const historyCount = useEditorStore.getState().history.undoStack.length;
    confirm.addEventListener('click', () => useEditorStore.getState().setActiveLayer(base.id), { once: true });
    fireEvent.click(confirm);

    expect(layerById(hero.id)).toBeTruthy();
    expect(layerById(base.id)).toBeTruthy();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyCount);
    expect(screen.queryByRole('alertdialog', { name: 'Delete Layer' })).toBeNull();
  });

  it('dispatches blend, opacity, duplicate, and move controls into model history', async () => {
    const { hero } = installStandardDocument();
    const user = userEvent.setup();
    renderPanel({ previewLayerBlendMode: vi.fn(() => true) });

    const blend = screen.getByRole('combobox', { name: 'Blend mode for layer Hero Glow' });
    await user.click(blend);
    await user.click(await screen.findByRole('option', { name: 'Screen' }));
    expect(layerById(hero.id).blendMode).toBe('screen');
    expect(lastHistoryLabel()).toBe('Change blend mode');

    const opacity = screen.getByRole('slider', { name: 'Opacity for layer Hero Glow' });
    fireEvent.keyDown(opacity, { key: 'End' });
    fireEvent.keyUp(screen.getByRole('slider', { name: 'Opacity for layer Hero Glow' }), { key: 'End' });
    expect(layerById(hero.id).opacity).toBe(1);
    expect(lastHistoryLabel()).toBe('Change layer opacity');

    await user.click(screen.getByRole('button', { name: 'Duplicate layer Hero Glow' }));
    const clone = useEditorStore.getState().document?.layers.find((layer) => layer.name === 'Hero Glow copy');
    expect(clone).toBeDefined();
    expect(useEditorStore.getState().activeLayerId).toBe(clone?.id);
    expect(lastHistoryLabel()).toBe('Duplicate layer');

    // The footer no longer carries a to-bottom button (round 7, layers-panel-1);
    // Layer ▸ Move to Boundary drives this store action, so the history label is
    // pinned through the action rather than through a control that is gone.
    act(() => {
      useEditorStore.getState().moveActiveLayerToBoundary(-1);
    });
    expect(useEditorStore.getState().document?.layers[0]?.id).toBe(clone?.id);
    expect(lastHistoryLabel()).toBe('Move layer to bottom');
  });

  it('keeps an open blend menu through a registry republish and retires it when the preview port is replaced', async () => {
    installStandardDocument();
    const user = userEvent.setup();
    const previewLayerBlendMode = vi.fn(() => true);
    const tree = (actions: Partial<CanvasActions>) => (
      <CanvasActionsProvider>
        <ActionsRegistrar actions={actions as CanvasActions}>
          <TooltipProvider><LayersPanel /></TooltipProvider>
        </ActionsRegistrar>
      </CanvasActionsProvider>
    );
    const { rerender } = render(tree({ previewLayerBlendMode }));

    await user.click(screen.getByRole('combobox', { name: 'Blend mode for layer Hero Glow' }));
    expect(await screen.findByRole('listbox')).toBeTruthy();

    // An idle tab-thumbnail capture republishes the registry with the same commands.
    rerender(tree({ previewLayerBlendMode }));
    expect(screen.getByRole('listbox')).toBeTruthy();
    expect(previewLayerBlendMode).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'end' }));

    rerender(tree({ previewLayerBlendMode: vi.fn(() => true) }));
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(previewLayerBlendMode).toHaveBeenCalledWith(expect.objectContaining({ kind: 'end' }));
  });

  it('dispatches the footer mask menu to the active layer', async () => {
    const { base } = installStandardDocument();
    useEditorStore.getState().setLayerSelection([base.id], base.id);
    const createMask = vi.fn();
    useEditorStore.getState().setResourceBridge({
      createMask,
      deleteMask: vi.fn(),
      disposeLayer: vi.fn(),
    } as unknown as LayerResourceBridge);
    const user = userEvent.setup();
    renderPanel();

    const trigger = screen.getByRole('button', { name: 'Add layer mask to Background Plate' });
    expect(trigger.getAttribute('aria-disabled')).toBeNull();
    await user.click(trigger);
    await user.click(await screen.findByRole('menuitem', { name: 'Reveal All' }));

    expect(createMask).toHaveBeenCalledWith(expect.objectContaining({ id: base.id }), 1);
    expect(layerById(base.id).hasMask).toBe(true);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId: base.id });
    expect(lastHistoryLabel()).toBe('Add white mask');
  });

  it('creates a mask from the nearby selection action and follows the edit target and lower layer', async () => {
    const base = createRasterLayer({ id: 'original', name: 'Original', width: 2, height: 1 });
    const copy = { ...base, id: 'copy', name: 'Copy' };
    installDocument(createDocument({ name: 'Selection mask', layers: [base, copy], activeLayerId: copy.id, width: 2, height: 1 }));
    const uploadMask = vi.fn();
    const deleteMask = vi.fn();
    const state = useEditorStore.getState;
    state().setResourceBridge({ createMask: vi.fn(), uploadMask, deleteMask } as unknown as LayerResourceBridge);
    const user = userEvent.setup();
    renderPanel();

    const copyRow = within(row(copy.name));
    const { backdrop, editingMask, editingPixels, fromSelection } = LAYER_MASK_TARGET_COPY;
    // One thing to paint on, so nothing to say; the label arrives with the mask.
    expect(copyRow.queryByText(editingPixels)).toBeNull();
    expect(screen.queryByRole('button', { name: fromSelection })).toBeNull();
    act(() => state().setSelectionDirect(createSelectionFromMask(2, 1, new Float32Array([1, 0]))));
    const before = state().document;
    const historyBefore = state().history.undoStack.length;
    const action = screen.getByRole('button', { name: fromSelection });
    action.focus();
    expect(state().history.undoStack).toHaveLength(historyBefore);
    await user.keyboard('{Enter}');

    expect(uploadMask).toHaveBeenCalledWith(copy.id, 2, 1, new Float32Array([1, 0]));
    expect(state().document?.selection).toBe(before?.selection);
    expect(state().history.undoStack).toHaveLength(historyBefore + 1);
    expect(screen.queryByRole('button', { name: fromSelection })).toBeNull();
    expect(copyRow.getByText(editingMask)).toBeTruthy();
    expect(screen.getByText(backdrop)).toBeTruthy();

    act(() => state().undo());
    expect(deleteMask).toHaveBeenCalledWith(copy.id);
    expect(state().document).toBe(before);
    expect(copyRow.queryByText(editingPixels)).toBeNull();
    expect(screen.queryByText(backdrop)).toBeNull();
    act(() => state().redo());

    const count = state().history.undoStack.length;
    await user.click(copyRow.getByRole('button', { name: 'Select pixels for layer Copy' }));
    expect(copyRow.getByText(editingPixels)).toBeTruthy();
    expect(screen.queryByText(backdrop)).toBeNull();
    await user.click(copyRow.getByRole('button', { name: /^Select layer mask for Copy/ }));
    expect(copyRow.getByText(editingMask)).toBeTruthy();
    expect(state().history.undoStack).toHaveLength(count);
    await user.click(within(row(base.name)).getByRole('button', { name: /^Hide layer Original/ }));
    expect(screen.queryByText(backdrop)).toBeNull();
    expect(copyRow.getByText(editingMask)).toBeTruthy();
  });

  it('refuses the selection mask action if a different layer takes over before the click is handled', () => {
    const base = createRasterLayer({ id: 'original', name: 'Original', width: 2, height: 1 });
    const copy = { ...base, id: 'copy', name: 'Copy' };
    installDocument(createDocument({ name: 'Selection mask', layers: [base, copy], activeLayerId: copy.id, width: 2, height: 1 }));
    const createMask = vi.fn();
    const state = useEditorStore.getState;
    state().setResourceBridge({ createMask, uploadMask: vi.fn() } as unknown as LayerResourceBridge);
    state().setSelectionDirect(createSelectionFromMask(2, 1, new Float32Array([1, 0])));
    const history = state().history;
    renderPanel();

    const action = screen.getByRole('button', { name: LAYER_MASK_TARGET_COPY.fromSelection });
    action.addEventListener('click', () => state().setActiveLayer(base.id), { once: true });
    fireEvent.click(action);
    expect(state().activeLayerId).toBe(base.id);
    expect(createMask).not.toHaveBeenCalled();
    expect(state().history).toBe(history);
  });

  it('copies the exact whole-stack and filtered handoff payloads and reports success', async () => {
    installStandardDocument();
    const writtenText: string[] = [];
    const writeText = vi.fn(async (text: string) => {
      writtenText.push(text);
    });
    const showToast = vi.fn();
    const user = userEvent.setup();
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    renderPanel({ showToast });
    revealFindLayers();

    await user.click(screen.getByText('Layer tools', { selector: 'summary' }));
    await user.click(await screen.findByRole('button', { name: 'Copy Summary' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writtenText[0]).toContain('Document: Campaign Board');
    expect(writtenText[0]).toContain('Visible layers: 3');
    expect(writtenText[0]).toContain('3. Hero Glow (Raster layer) - Hidden, Locked, Active - 42% · Multiply · Mask off · Red');
    expect(showToast).toHaveBeenCalledWith('Copied layer stack summary (4 layers).', 'success');

    await user.type(screen.getByRole('searchbox', { name: 'Search layers' }), 'hero');
    await user.click(await screen.findByRole('button', { name: 'Copy Summary' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(writtenText[1]).toContain('Stack scope: Filtered layers (1/4 rows)');
    expect(writtenText[1]).not.toContain('Background Plate');
    expect(showToast).toHaveBeenLastCalledWith('Copied filtered layer stack summary (1 row).', 'success');
  });

  it('labels batch context actions and exposes the merge-down disabled reason', async () => {
    const { base, hero } = installStandardDocument();
    useEditorStore.getState().setLayerSelection([hero.id, base.id], hero.id);
    renderPanel();
    await openContextMenu('Hero Glow');

    expect(screen.getByRole('menuitem', { name: 'Duplicate 2 Selected Layers' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Delete 2 Selected Layers' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Unlock 2 Selected Layers' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Show 2 Selected Layers' })).toBeTruthy();

    cleanup();
    useEditorStore.getState().setDocument(standardDocument().document);
    renderPanel();
    await openContextMenu('Background Plate');
    const merge = screen.getByRole('menuitem', { name: 'Merge Down, unavailable: No same-level layer below' });
    expect(merge.getAttribute('aria-disabled')).toBe('true');
    // The reason is the row's tooltip, not a chip that squeezes the label; focus shows it without a pointer.
    act(() => merge.focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe('No same-level layer below');
  });

  it('targets an inactive right-click row before dispatching Duplicate', async () => {
    const { base, hero } = installStandardDocument();
    const user = userEvent.setup();
    renderPanel();

    expect(useEditorStore.getState().activeLayerId).toBe(hero.id);
    await openContextMenu('Background Plate');
    expect(useEditorStore.getState().activeLayerId).toBe(base.id);
    expect(selectedIds()).toEqual(new Set([base.id]));

    await user.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    const clone = useEditorStore.getState().document?.layers.find((layer) => layer.name === 'Background Plate copy');
    expect(clone).toBeDefined();
    expect(useEditorStore.getState().activeLayerId).toBe(clone?.id);
    expect(selectedIds()).toEqual(new Set(clone ? [clone.id] : []));
    expect(lastHistoryLabel()).toBe('Duplicate layer');
  });

  it('opens Merge Down confirmation and dispatches only after approval', async () => {
    installStandardDocument();
    const mergeDown = vi.fn();
    const user = userEvent.setup();
    renderPanel({ mergeDown });

    await openContextMenu('Hero Glow');
    await user.click(screen.getByRole('menuitem', { name: 'Merge Down' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Merge Down' });
    expect(mergeDown).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain('Background Plate');

    await user.click(within(dialog).getByRole('button', { name: 'Merge Down' }));
    expect(mergeDown).toHaveBeenCalledTimes(1);
  });

  it('withdraws Merge Down when its neighbor changes and refuses a stale Confirm after target change', async () => {
    const { base, hero } = installStandardDocument();
    const mergeDown = vi.fn();
    const user = userEvent.setup();
    renderPanel({ mergeDown });

    await openContextMenu('Hero Glow');
    await user.click(screen.getByRole('menuitem', { name: 'Merge Down' }));
    expect(await screen.findByRole('alertdialog', { name: 'Merge Down' })).toBeTruthy();
    act(() => useEditorStore.getState().setLayerName(base.id, 'New Lower Layer'));
    expect(screen.queryByRole('alertdialog', { name: 'Merge Down' })).toBeNull();
    expect(mergeDown).not.toHaveBeenCalled();

    await openContextMenu('Hero Glow');
    await user.click(screen.getByRole('menuitem', { name: 'Merge Down' }));
    const confirm = within(await screen.findByRole('alertdialog', { name: 'Merge Down' }))
      .getByRole('button', { name: 'Merge Down' });
    confirm.addEventListener('click', () => useEditorStore.getState().setActiveEditTarget({ kind: 'mask', layerId: hero.id }), { once: true });
    fireEvent.click(confirm);
    expect(mergeDown).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog', { name: 'Merge Down' })).toBeNull();
  });

  it('creates a white mask from the context submenu and selects the new mask target', async () => {
    const { base } = installStandardDocument();
    const createMask = vi.fn();
    useEditorStore.getState().setResourceBridge({
      createMask,
      deleteMask: vi.fn(),
      disposeLayer: vi.fn(),
    } as unknown as LayerResourceBridge);
    const user = userEvent.setup();
    renderPanel();

    await openContextMenu('Background Plate');
    await openContextSubmenu('Masks');
    await user.click(screen.getByRole('menuitem', { name: 'Reveal All' }));

    expect(createMask).toHaveBeenCalledWith(expect.objectContaining({ id: base.id }), 1);
    expect(layerById(base.id).hasMask).toBe(true);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId: base.id });
    expect(lastHistoryLabel()).toBe('Add white mask');
  });

  it('deletes a simple layer mask immediately from the context menu with an Undo notice', async () => {
    const { hero } = installUnlockedHeroDocument();
    const copyMask = vi.fn();
    const deleteMask = vi.fn();
    const showToast = vi.fn<ShowNotification>();
    useEditorStore.getState().setResourceBridge({
      copyMask,
      deleteMask,
    } as unknown as LayerResourceBridge);
    const user = userEvent.setup();
    renderPanel({ showToast });

    await openContextMenu('Hero Glow');
    await openContextSubmenu('Masks');
    await user.click(screen.getByRole('menuitem', { name: 'Delete Layer Mask' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(copyMask).toHaveBeenCalledWith(hero.id, expect.stringMatching(/^delete-mask-backup-/));
    expect(deleteMask).toHaveBeenCalledWith(hero.id);
    expect(layerById(hero.id).hasMask).toBe(false);
    expect(lastHistoryLabel()).toBe('Delete layer mask');
    const state = useEditorStore.getState();
    expect(showToast).toHaveBeenCalledWith(
      MASK_COPY.deleted,
      'success',
      expect.objectContaining({ label: MASK_COPY.undoAction }),
      undefined,
      expect.objectContaining({ subject: { kind: 'document', documentId: state.document?.id } }),
    );
    const policy = showToast.mock.calls[0]?.[4];
    expect(typeof policy === 'object' ? policy.undoCommand?.deref() : undefined).toBe(state.history.undoStack.at(-1));
  });

  it('gates context-menu mask deletion behind confirmation when consequences exist', async () => {
    const fixture = standardDocument();
    const heroWithEffect: Layer = {
      ...fixture.hero,
      locked: false,
      effects: [{ id: 'fx-1', type: 'gaussian-blur', enabled: true, params: { radius: 4 } }],
    };
    installDocument({
      ...fixture.document,
      layers: fixture.document.layers.map((layer) => (layer.id === fixture.hero.id ? heroWithEffect : layer)),
    });
    const copyMask = vi.fn();
    const deleteMask = vi.fn();
    useEditorStore.getState().setResourceBridge({
      copyMask,
      deleteMask,
    } as unknown as LayerResourceBridge);
    const user = userEvent.setup();
    renderPanel();

    await openContextMenu('Hero Glow');
    await openContextSubmenu('Masks');
    await user.click(screen.getByRole('menuitem', { name: 'Delete Layer Mask' }));
    const dialog = await screen.findByRole('dialog', { name: MASK_COPY.deleteTitle });
    expect(copyMask).not.toHaveBeenCalled();
    expect(deleteMask).not.toHaveBeenCalled();
    expect(layerById(fixture.hero.id).hasMask).toBe(true);

    await user.click(within(dialog).getByRole('button', { name: MASK_COPY.delete }));
    expect(copyMask).toHaveBeenCalledWith(fixture.hero.id, expect.stringMatching(/^delete-mask-backup-/));
    expect(deleteMask).toHaveBeenCalledWith(fixture.hero.id);
    expect(layerById(fixture.hero.id).hasMask).toBe(false);
    expect(lastHistoryLabel()).toBe('Delete layer mask');
  });

  it('surfaces mask disabled reasons in the lazy context submenu', async () => {
    installStandardDocument();
    renderPanel();
    await openContextMenu('Background Plate');
    expect(screen.queryByRole('menuitem', { name: 'Vector' })).toBeNull();
    await openContextSubmenu('Masks');

    expect(screen.getByRole('menuitem', { name: 'Reveal Selection, unavailable: Make a selection first' }).getAttribute('aria-disabled')).toBe('true');
    // No mask yet: the mask-only commands are not listed at all, instead of 15 greyed rows.
    for (const gone of ['Disable Layer Mask', 'Apply Layer Mask', 'Delete Layer Mask', 'Invert Mask', 'Copy Mask']) {
      expect(screen.queryByRole('menuitem', { name: new RegExp('^' + gone) })).toBeNull();
    }
    expect(screen.getAllByRole('menuitem', { name: /, unavailable: Make a selection first$/ })).toHaveLength(3);
    expect(screen.queryAllByRole('menuitem', { name: /Add a layer mask first/ })).toHaveLength(0);
  });

  it('explains how to enable Apply in the context submenu for a locked layer', async () => {
    installStandardDocument();
    renderPanel();
    await openContextMenu('Hero Glow');
    await openContextSubmenu('Masks');

    const apply = screen.getByRole('menuitem', { name: 'Apply Layer Mask, unavailable: ' + LAYER_MASK_APPLY_LOCKED_REASON });
    expect(apply.getAttribute('aria-disabled')).toBe('true');
    // The store refuses every mask edit on a locked layer, so Delete gives the same reason.
    expect(screen.getByRole('menuitem', { name: 'Delete Layer Mask, unavailable: ' + LAYER_MASK_APPLY_LOCKED_REASON }).getAttribute('aria-disabled')).toBe('true');
  });

  it('keeps path-to-selection available while a locked vector layer explains why rasterize is blocked', async () => {
    const base = createRasterLayer({ id: 'vector-base', name: 'Vector Base', width: 100, height: 80 });
    const vector: Layer = {
      ...createRasterLayer({ id: 'vector-layer', locked: true, name: 'Logo Path', width: 100, height: 80 }),
      vector: {
        shapes: [{
          id: 'logo-rect',
          path: shapePathFromRect('rect', { x: 10, y: 10, w: 40, h: 30 }),
          fill: createVectorFill(),
          stroke: createVectorStroke(),
        }],
      },
    };
    installDocument(createDocument({ activeLayerId: vector.id, id: 'vector-document', layers: [base, vector], name: 'Vector', width: 100, height: 80 }));
    renderPanel();
    await openContextMenu('Logo Path');
    await openContextSubmenu('Vector');

    expect(screen.getByRole('menuitem', { name: 'Rasterize Vector Layer, unavailable: Unlock the active vector layer first' }).getAttribute('aria-disabled')).toBe('true');

    cleanup();
    installDocument(createDocument({ activeLayerId: vector.id, id: 'vector-document-2', layers: [base, vector], name: 'Vector', width: 100, height: 80 }));
    renderPanel();
    await openContextMenu('Logo Path');
    await openContextSubmenu('Selection');
    expect(screen.getByRole('menuitem', { name: 'Vector Path to Selection' }).getAttribute('aria-disabled')).toBeNull();
  });

  it('reorders rows through the component drag payload and clears its drop indicator', async () => {
    const { base, hero } = installStandardDocument();
    renderPanel();
    const transfer = dataTransfer();

    fireEvent.dragStart(row('Hero Glow'), { dataTransfer: transfer });
    expect(transfer.effectAllowed).toBe('copyMove');
    expect(transfer.getData('text/plain')).toBe('');
    expect(transfer.getData('application/x-gimpshop-layer-selection')).toMatch(/^[0-9a-f-]{36}$/);
    expect(selectedIds()).toEqual(new Set([hero.id]));
    const baseRow = row('Background Plate');
    vi.spyOn(baseRow, 'getBoundingClientRect').mockReturnValue({
      bottom: 100,
      height: 100,
      left: 0,
      right: 240,
      top: 0,
      width: 240,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    firePositionedDragEvent(baseRow, 'dragover', transfer, 20, 10);
    await waitFor(() => expect(dropGuide('Background Plate')?.className).toContain('top-0'));
    firePositionedDragEvent(baseRow, 'dragover', transfer, 20, 90);
    await waitFor(() => expect(dropGuide('Background Plate')?.className).toContain('bottom-0'));
    firePositionedDragEvent(baseRow, 'drop', transfer, 20, 90);

    const reorderHistory = useEditorStore.getState().history.undoStack;
    expect(reorderHistory[reorderHistory.length - 1]?.label).toBe('Reorder layer');
    expect(screen.getAllByRole('row').map((element) => element.getAttribute('aria-label'))).toEqual([
      'Retouch Group',
      'Group Child',
      'Background Plate',
      'Hero Glow',
    ]);
    expect(dropGuide('Background Plate')).toBeNull();
    expect(selectedIds()).toEqual(new Set([hero.id]));
    expect(layerById(base.id)).toBeTruthy();
  });

  it('says where a drag will land in one short line, and nothing over the row being dragged', async () => {
    installStandardDocument();
    renderPanel();
    const transfer = dataTransfer();
    fireEvent.dragStart(row('Hero Glow'), { dataTransfer: transfer });

    firePositionedDragEvent(row('Hero Glow'), 'dragover', transfer, 20, 0);
    expect(transfer.dropEffect).toBe('none');
    expect(dropGuide('Hero Glow')).toBeNull();
    expect(screen.queryByText(/Move |itself/u)).toBeNull();

    firePositionedDragEvent(row('Background Plate'), 'dragover', transfer, 20, 10);
    expect(await screen.findByText(/^Move (above|below) “Background Plate”/u)).toBeTruthy();

    firePositionedDragEvent(row('Background Plate'), 'drop', transfer, 20, 10);
    expect(await screen.findByText(/^(Moved\. You can undo it\.|Already in that position\. Nothing moved\.)/u)).toBeTruthy();
  });

  it('starts the drop line at the nested name when the layer will land inside that group', () => {
    installStandardDocument();
    renderPanel();
    const transfer = dataTransfer();
    fireEvent.dragStart(row('Hero Glow'), { dataTransfer: transfer });

    firePositionedDragEvent(row('Group Child'), 'dragover', transfer, 20, 10);
    expect(dropGuide('Group Child')?.style.left).toBe('90px');
    firePositionedDragEvent(row('Background Plate'), 'dragover', transfer, 20, 10);
    expect(dropGuide('Background Plate')?.style.left).toBe('');
  });

  it('opens a closed destination group so Add Layer lands on a row the user can reach', async () => {
    const { group } = installStandardDocument({ collapsed: true });
    useEditorStore.getState().setActiveLayer(group.id);
    const user = userEvent.setup();
    renderPanel();

    expect(screen.queryByRole('row', { name: 'Group Child' })).toBeNull();

    await user.click(screen.getByRole('button', { name: /^New layer/ }));

    const added = layerById(useEditorStore.getState().document?.activeLayerId ?? '');
    expect(added.parentId).toBe(group.id);
    expect(layerById(group.id).collapsed).toBe(false);
    // The treegrid's roving tab stop is the active layer's row, so a layer with
    // no row leaves the whole list with no tab stop at all.
    expect(row(added.name).getAttribute('tabindex')).toBe('0');
    expect(screen.getAllByRole('row').filter((element) => element.getAttribute('tabindex') === '0')).toHaveLength(1);
    expect(lastHistoryLabel()).toBe('Add layer');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('names the destination group in the Add Layer tooltip', async () => {
    const { group } = installStandardDocument({ collapsed: true });
    useEditorStore.getState().setActiveLayer(group.id);
    renderPanel();

    fireEvent.pointerMove(screen.getByRole('button', { name: /^New layer/ }));
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip.textContent).toContain('New layer in Retouch Group');
  });

  it('adds the registry shortcuts to the footer tooltips', async () => {
    const { base } = installStandardDocument();
    useEditorStore.getState().setActiveLayer(base.id);
    renderPanel();

    fireEvent.pointerMove(screen.getByRole('button', { name: /^New layer/ }));
    expect((await screen.findByRole('tooltip')).textContent).toContain(shortcutGlyphLabel(SHORTCUTS.newLayer));
    fireEvent.pointerMove(screen.getByRole('button', { name: /^Duplicate layer/ }));
    await waitFor(() => expect(screen.getByRole('tooltip').textContent).toContain('Duplicate'));
    // Cmd+J is Layer via Copy, not this button.
    expect(screen.getByRole('tooltip').textContent).not.toContain(shortcutGlyphLabel(SHORTCUTS.duplicateLayer));
  });

  it('shows adjustment scope as a checkable submenu without a text tick', async () => {
    const { document } = installStandardDocument();
    const adjustment = createAdjustmentLayer({ name: 'Tone', width: 10, height: 10, effects: [] });
    useEditorStore.setState({ document: { ...document, layers: [...document.layers, adjustment] } });
    useEditorStore.getState().setActiveLayer(adjustment.id);
    renderPanel();

    await openContextMenu('Tone');
    await openContextSubmenu('Adjustment Scope');
    const backdrop = screen.getByRole('menuitemradio', { name: 'Backdrop' });
    expect(backdrop.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('menuitemradio', { name: /^Parent Group/ }).getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByText(/✓/)).toBeNull();
  });

  it('lists every adjustment scope by what it changes and says what unlocks the unavailable ones', async () => {
    const user = userEvent.setup();
    const adjustment = createAdjustmentLayer({ name: 'Tone', width: 10, height: 10, effects: [] });
    const plate = createRasterLayer({ id: 'scope-plate', name: 'Plate', width: 10, height: 10 });
    installDocument(createDocument({ activeLayerId: adjustment.id, id: 'document-scope', layers: [adjustment, plate], name: 'Scope', width: 10, height: 10 }));
    useEditorStore.getState().setActiveLayer(adjustment.id);
    renderPanel();
    revealFindLayers();
    fireEvent.click(screen.getByText('Layer tools', { selector: 'summary' }));

    await user.click(screen.getByRole('combobox', { name: 'Adjustment scope for Tone' }));
    const options = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      'Everything below',
      'This group only: Move the adjustment into a group first',
      'Clipped layer only: Place the adjustment above a raster layer or group first',
    ]);
    expect(options.map((option) => option.getAttribute('aria-disabled') === 'true')).toEqual([false, true, true]);
    expect(options.some((option) => /Backdrop|base/u.test(option.textContent ?? ''))).toBe(false);
  });

  it('opens a closed destination group when a row is dropped inside it', async () => {
    const { base, group } = installStandardDocument({ collapsed: true });
    renderPanel();
    const transfer = dataTransfer();

    fireEvent.dragStart(row('Background Plate'), { dataTransfer: transfer });
    const groupRow = row('Retouch Group');
    vi.spyOn(groupRow, 'getBoundingClientRect').mockReturnValue({
      bottom: 100,
      height: 100,
      left: 0,
      right: 240,
      top: 0,
      width: 240,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    firePositionedDragEvent(groupRow, 'dragover', transfer, 20, 50);
    await waitFor(() => {
      const guide = dropGuide('Retouch Group');
      expect(guide?.getAttribute('data-layer-drop-indicator')).toBe('inside');
      expect(guide?.className).toContain('ring-accent');
      expect(guide?.className).not.toContain('top-1/2');
    });
    firePositionedDragEvent(groupRow, 'drop', transfer, 20, 50);

    expect(layerById(base.id).parentId).toBe(group.id);
    expect(layerById(group.id).collapsed).toBe(false);
    expect(row('Background Plate')).toBeTruthy();
    expect(lastHistoryLabel()).toBe('Reorder layer');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('moves a multi-selection inside a group from the component drag payload', async () => {
    const { base, group, hero } = installStandardDocument();
    useEditorStore.getState().setLayerSelection([base.id, hero.id], hero.id);
    renderPanel();
    const transfer = dataTransfer();

    fireEvent.dragStart(row('Hero Glow'), { dataTransfer: transfer });
    expect(transfer.getData('application/x-gimpshop-layer-selection')).toMatch(/^[0-9a-f-]{36}$/);
    expect(selectedIds()).toEqual(new Set([base.id, hero.id]));
    const groupRow = row('Retouch Group');
    vi.spyOn(groupRow, 'getBoundingClientRect').mockReturnValue({
      bottom: 100,
      height: 100,
      left: 0,
      right: 240,
      top: 0,
      width: 240,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    firePositionedDragEvent(groupRow, 'dragover', transfer, 100, 50);
    await waitFor(() => {
      const guide = dropGuide('Retouch Group');
      expect(guide?.getAttribute('data-layer-drop-indicator')).toBe('inside');
      expect(guide?.className).toContain('ring-accent');
    });
    firePositionedDragEvent(groupRow, 'drop', transfer, 100, 50);

    expect(layerById(base.id).parentId).toBe(group.id);
    expect(layerById(hero.id).parentId).toBe(group.id);
    expect(selectedIds()).toEqual(new Set([base.id, hero.id]));
    expect(lastHistoryLabel()).toBe('Reorder layer');
    expect(dropGuide('Retouch Group')).toBeNull();
  });
});

describe('LayersPanel rows inside a group the compositor skips', () => {
  it('says which group is hiding a child whose own eye is open', async () => {
    const { group } = installStandardDocument();
    act(() => {
      useEditorStore.getState().setLayerVisibility(group.id, false);
    });
    renderPanel();

    const childRow = row('Group Child');
    const eye = within(childRow).getByRole('button', { name: /^Hide layer Group Child/ });

    expect(eye.getAttribute('aria-label')).toBe(
      'Hide layer Group Child. ' + altKeyName() + '-click to show only this layer. Group Retouch Group is off, so Group Child is not on the canvas.',
    );
    // State reaches the glyph, never the sentence: `--text-muted` clears 3:1 for
    // an icon and stays under the 4.5:1 a label would need.
    expect(eye.className).toContain('text-muted');
    expect(eye.className).not.toContain('text-secondary');
    expect(within(childRow).getByText('Group off · 75% · Screen')).toBeTruthy();

    fireEvent.pointerMove(eye);
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip.textContent).toContain('Group Retouch Group is off, so Group Child is not on the canvas.');
  });

  it('says the same for a group held at zero opacity', () => {
    const { group } = installStandardDocument();
    act(() => {
      useEditorStore.getState().setLayerOpacity(group.id, 0);
    });
    renderPanel();

    expect(within(row('Group Child')).getByRole('button', { name: /^Hide layer Group Child/ }).getAttribute('aria-label')).toContain(
      'Group Retouch Group is off, so Group Child is not on the canvas.',
    );
  });

  it('leaves an unblocked row and a child whose own eye is shut alone', () => {
    const { child, group } = installStandardDocument();
    renderPanel();

    const unblocked = within(row('Group Child')).getByRole('button', { name: /^Hide layer Group Child/ });
    expect(unblocked.getAttribute('aria-label')).toBe('Hide layer Group Child. ' + altKeyName() + '-click to show only this layer.');
    expect(unblocked.className).toContain('text-secondary');
    expect(within(row('Group Child')).getByText('75% · Screen')).toBeTruthy();

    act(() => {
      useEditorStore.getState().setLayerVisibility(group.id, false);
      useEditorStore.getState().setLayerVisibility(child.id, false);
    });

    // A closed eye already reads as “not on the canvas”; only an open one lies.
    const shut = within(row('Group Child')).getByRole('button', { name: /^Show layer Group Child/ });
    expect(shut.getAttribute('aria-label')).toBe('Show layer Group Child. ' + altKeyName() + '-click to show only this layer.');
    expect(shut.className).toContain('text-secondary');
  });
});

describe('LayersPanel accessible names', () => {
  it('opens unavailable workflow tooltips from keyboard focus and refuses activation', async () => {
    const user = userEvent.setup();
    renderPanel();
    revealFindLayers();
    fireEvent.click(screen.getByText('Layer tools', { selector: 'summary' }));
    for (const copy of [MERGE_COPY, NAMING_COPY, ALIGNMENT_COPY, STYLE_SELECTION_COPY, CLIPPING_COPY]) {
      const launcher = screen.getByRole('button', { name: copy.launcher });
      expect(launcher.getAttribute('aria-disabled')).toBe('true');
      expect(launcher.hasAttribute('disabled')).toBe(false);
      act(() => launcher.focus());
      expect(document.activeElement).toBe(launcher);
      expect((await screen.findByRole('tooltip')).textContent).toBe(copy.unavailable);
      await user.keyboard('{Enter} ');
      fireEvent.click(launcher);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(useEditorStore.getState().document).toBeNull();
      act(() => launcher.blur());
    }
    const meta = layerPanelFooterActionMeta('add-group', { activeLayer: null, hasDocument: false });
    const grouping = screen.getByRole('button', { name: meta.ariaLabel });
    act(() => grouping.focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe(meta.tooltip);
    expect(grouping.querySelector('button')?.disabled).toBe(true);
    await user.keyboard('{Enter} ');
    fireEvent.click(grouping);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(useEditorStore.getState().document).toBeNull();
  });

  it('keeps an unavailable merge and multi-selection mask reuse focusable without opening a review', async () => {
    const fixture = installStandardDocument();
    useEditorStore.setState({ selectedLayerIds: [fixture.hero.id, fixture.base.id] });
    const before = useEditorStore.getState();
    renderPanel();
    revealFindLayers();
    fireEvent.click(screen.getByText('Layer tools', { selector: 'summary' }));
    const user = userEvent.setup();
    for (const copy of [MERGE_COPY, MASK_REUSE_COPY]) {
      const launcher = screen.getByRole('button', { name: copy.launcher });
      expect(launcher.getAttribute('aria-disabled')).toBe('true');
      act(() => launcher.focus());
      expect(document.activeElement).toBe(launcher);
      expect(await screen.findByRole('tooltip')).toBeTruthy();
      await user.keyboard('{Enter} ');
      fireEvent.click(launcher);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history).toBe(before.history);
      act(() => launcher.blur());
    }
  });

  /**
   * ARIA 1.2 maps a roleless div/span/p/pre to role=generic, where naming is
   * PROHIBITED: the browser discards the label and exposes the element unnamed.
   * jsdom does not implement the prohibition, so a `getByLabelText` passes on
   * exactly the markup that fails in a browser — the guard has to be structural.
   *
   * Narrowed to those four tags on purpose: a blanket `[aria-label]:not([role])`
   * would report every icon button in this panel, and a `<button>` has a native
   * role that permits naming even with no `role` ATTRIBUTE.
   *
   * Scoped to the status cluster for the same reason round 3 scoped its
   * ToolOptionsBar assertion: Radix's Slider renders its root as a roleless
   * `<span>` and copies our `aria-label` onto it as well as onto the
   * `role="slider"` thumb, so the name does reach the user and the root's copy
   * is a harmless duplicate this lane does not own. The source-wide guard is
   * `scripts/check-ui-contract.ts` rule 11.
   */
  const PROHIBITED_NAMING_HOSTS =
    'div[aria-label]:not([role]), span[aria-label]:not([role]), '
    + 'p[aria-label]:not([role]), pre[aria-label]:not([role])';

  it('gives the stack-status Tab stop a name a browser will honour', () => {
    installStandardDocument();
    renderPanel();
    revealFindLayers();

    // The worst case in the tree: a focus stop whose every child is aria-hidden,
    // so without a role that permits naming it announced nothing at all.
    const status = screen.getByLabelText(/^Layer stack status:/);
    expect(status.getAttribute('role')).toBe('group');
    expect(status.getAttribute('tabindex')).toBe('0');

    expect(Array.from(status.querySelectorAll(PROHIBITED_NAMING_HOSTS))).toEqual([]);
    expect(status.querySelectorAll(':scope > [aria-hidden="true"]')).toHaveLength(
      status.children.length,
    );
  });
});

describe('LayersPanel calm by default (UX10)', () => {
  function stackOf(count: number): Document {
    const layers = Array.from({ length: count }, (_, index) => createRasterLayer({
      id: 'calm-' + index.toString(), name: 'Calm ' + index.toString(), width: 40, height: 40,
    }));
    return createDocument({
      activeLayerId: layers[0]!.id, id: 'document-calm-' + count.toString(), layers, name: 'Calm', width: 40, height: 40,
    });
  }

  it('keeps search, the counter-and-filter row and the match buttons behind Find Layers below the threshold', async () => {
    installDocument(stackOf(8 - 1));
    const user = userEvent.setup();
    renderPanel();

    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByLabelText(/^Layer stack status:/)).toBeNull();
    expect(screen.queryByRole('button', { name: layerWorkflowDisclosureMeta(true, 0, false).ariaLabel })).toBeNull();
    expect(screen.queryByRole('button', { name: SELECTION_COPY.select })).toBeNull();
    expect(screen.queryByRole('button', { name: SELECTION_COPY.add })).toBeNull();
    expect(screen.queryByRole('button', { name: FIND_COPY.hide })).toBeNull();

    await user.click(screen.getByRole('button', { name: FIND_COPY.reveal }));
    const search = screen.getByRole('searchbox', { name: 'Search layers' });
    await waitFor(() => expect(document.activeElement).toBe(search));
    expect(screen.getByLabelText(/^Layer stack status:/)).toBeTruthy();
    expect(screen.getByRole('button', { name: SELECTION_COPY.select })).toBeTruthy();
    expect(screen.queryByRole('button', { name: FIND_COPY.reveal })).toBeNull();

    // Clearing the query closes Find and restores its header button.
    await user.type(search, 'Calm 1');
    expect(screen.getByRole('treegrid', { name: 'Layers' }).getAttribute('aria-rowcount')).toBe('1');
    await user.clear(search);
    expect(screen.queryByRole('searchbox')).toBeNull();
    revealFindLayers();

    // Hiding clears what the tools filtered and hands focus back to Find Layers.
    await user.type(search, 'Calm 1');
    await user.click(screen.getByRole('button', { name: FIND_COPY.hide }));
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getByRole('treegrid', { name: 'Layers' }).getAttribute('aria-rowcount')).toBe((8 - 1).toString());
    const reveal = screen.getByRole('button', { name: FIND_COPY.reveal });
    await waitFor(() => expect(document.activeElement).toBe(reveal));
  });

  it('keeps Find closed at eight and twelve layers until requested', () => {
    for (const count of [8, 12]) {
      installDocument(stackOf(count));
      const view = renderPanel();
      expect(screen.queryByRole('searchbox')).toBeNull();
      revealFindLayers();
      expect(screen.getByRole('searchbox', { name: 'Search layers' })).toBeTruthy();
      expect(screen.getByRole('button', { name: FIND_COPY.hide })).toBeTruthy();
      view.unmount();
      localStorage.clear();
    }
  });

  it('keeps the find tools while a search is active even when the stack drops below the threshold', async () => {
    const stack = stackOf(8);
    installDocument(stack);
    const user = userEvent.setup();
    renderPanel();

    revealFindLayers();
    await user.type(screen.getByRole('searchbox', { name: 'Search layers' }), 'Calm');
    act(() => useEditorStore.getState().setDocument({ ...stack, layers: stack.layers.slice(1) }));
    expect(screen.getByRole('searchbox', { name: 'Search layers' })).toBeTruthy();
    expect(screen.getByRole('button', { name: SELECTION_COPY.select })).toBeTruthy();
  });

  it('shows Review selected layers only for a selection of more than one layer', () => {
    const stack = stackOf(3);
    installDocument(stack);
    renderPanel();
    revealFindLayers();

    expect(screen.queryByRole('button', { name: /^Review selected layers/u })).toBeNull();
    act(() => useEditorStore.getState().setLayerSelection([stack.layers[0]!.id, stack.layers[1]!.id], stack.layers[1]!.id));
    expect(screen.getByRole('button', { name: 'Review selected layers · 2 layers' })).toBeTruthy();
    act(() => useEditorStore.getState().setLayerSelection([stack.layers[1]!.id], stack.layers[1]!.id));
    expect(screen.queryByRole('button', { name: /^Review selected layers/u })).toBeNull();
  });

  it('moves focus to Find Layers when collapsing a single-layer review removes the review control', async () => {
    const stack = stackOf(3);
    installDocument(stack);
    const user = userEvent.setup();
    renderPanel();
    revealFindLayers();

    act(() => useEditorStore.getState().setLayerSelection([stack.layers[0]!.id, stack.layers[1]!.id], stack.layers[1]!.id));
    await user.click(screen.getByRole('button', { name: 'Review selected layers · 2 layers' }));
    act(() => useEditorStore.getState().setLayerSelection([stack.layers[1]!.id], stack.layers[1]!.id));
    // An open review stays until collapsed; collapsing it now removes the control under focus.
    const review = screen.getByRole('button', { name: 'Review selected layers · 1 layer' });
    await user.click(review);
    expect(screen.queryByRole('button', { name: /^Review selected layers/u })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: layerWorkflowDisclosureMeta(true, 0, false).ariaLabel })));
  });

  it('keeps opacity recovery and its settlement feedback outside row layout', async () => {
    installDocument(stackOf(12));
    renderPanel();
    act(() => {
      const state = useEditorStore.getState();
      const result = state.beginLayerOpacityChange(state.activeLayerId!);
      if (result.status !== 'started') throw new Error('Expected an opacity draft.');
      state.previewLayerOpacity(result.token, 0.5);
    });
    const recovery = document.querySelector<HTMLElement>('[data-layer-opacity-recovery]')!;
    expect(recovery.classList.contains('absolute')).toBe(true);
    fireEvent.click(within(recovery).getByRole('button', { name: LAYER_OPACITY_DRAFT_COPY.cancel }));
    expect(useEditorStore.getState().opacityDraft).toBeNull();
    expect(recovery.classList.contains('absolute')).toBe(true);
  });

  it('remembers Find across remounts and handles the focused panel shortcut', async () => {
    installDocument(stackOf(12));
    const view = renderPanel();
    const first = screen.getByRole('row', { name: 'Calm 0' });
    first.focus();
    fireEvent.keyDown(first, { key: 'f', ctrlKey: true });
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Search layers' })).toBe(document.activeElement));
    expect(localStorage.getItem(LAYER_FIND_TOOLS_STORAGE_KEY)).toBe('true');
    view.unmount();
    renderPanel();
    expect(screen.getByRole('searchbox', { name: 'Search layers' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: FIND_COPY.hide }));
    expect(localStorage.getItem(LAYER_FIND_TOOLS_STORAGE_KEY)).toBe('false');
  });

  it('opens the Move Layer dialog from its toolbar launcher', async () => {
    installStandardDocument();
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'Move Layer' }));
    expect(await screen.findByRole('dialog', { name: 'Move Layer' })).toBeTruthy();
  });

  it('opens the Delete confirmation dialog on Delete or Backspace for single and multi-selected rows, without firing during rename', async () => {
    const { base, hero } = installStandardDocument();
    renderPanel();

    const heroRow = row('Hero Glow');
    heroRow.focus();
    fireEvent.keyDown(heroRow, { key: 'Backspace' });
    const singleDialog = await screen.findByRole('alertdialog', { name: 'Delete Layer' });
    expect(singleDialog.textContent).toContain('Hero Glow');
    fireEvent.click(within(singleDialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();

    act(() => useEditorStore.getState().setLayerSelection([base.id, hero.id], hero.id));
    heroRow.focus();
    fireEvent.keyDown(heroRow, { key: 'Delete' });
    const multiDialog = await screen.findByRole('alertdialog', { name: 'Delete Selected Layers' });
    expect(multiDialog.textContent).toContain('2 selected layers');
    fireEvent.click(within(multiDialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    // Pressing Backspace while focused on the layer name button also opens Delete confirmation.
    const heroNameButton = within(heroRow).getByRole('button', { name: 'Hero Glow' });
    heroNameButton.focus();
    fireEvent.keyDown(heroNameButton, { key: 'Backspace' });
    const nameDialog = await screen.findByRole('alertdialog', { name: 'Delete Selected Layers' });
    fireEvent.click(within(nameDialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    // While renaming, Backspace and Delete edit the text input instead of opening Delete confirmation.
    fireEvent.keyDown(heroRow, { key: 'F2' });
    const renameInput = within(heroRow).getByRole('textbox', { name: 'Rename Hero Glow' });
    fireEvent.keyDown(renameInput, { key: 'Backspace' });
    fireEvent.keyDown(renameInput, { key: 'Delete' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
