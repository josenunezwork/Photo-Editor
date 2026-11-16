// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_LAYER_WORKFLOW_FILTERS, layerWorkflowFilterKey } from '@/lib/layer/layerWorkflowFilters';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { LayerUngroupDialogHost } from './LayerUngroupDialogHost';
import { LAYER_UNGROUP_COPY as COPY } from './layerUngroupCopy';
import { closeLayerUngroupReview, requestLayerUngroupReview, useLayerUngroupReviewStore, type UngroupOrigin } from './layerUngroupReviewStore';

const nativeUngroup = useEditorStore.getState().ungroupLayer;
let panel: HTMLElement;
let filters: HTMLButtonElement;
let replacement: HTMLButtonElement;
let other: HTMLButtonElement;
function install() {
  const child = createRasterLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: 'group' });
  const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
  useEditorStore.getState().setDocument(createDocument({ name: 'Focus', width: 10, height: 10, layers: [child, group], activeLayerId: group.id }));
  return { group, document: useEditorStore.getState().document, history: useEditorStore.getState().history };
}
function origin(): UngroupOrigin {
  return { panel: new WeakRef(panel), filters: new WeakRef(filters), query: '', color: 'all', filterKey: layerWorkflowFilterKey('', 'all', DEFAULT_LAYER_WORKFLOW_FILTERS) };
}
function open(withOrigin = true, strict = false) {
  const before = install();
  requestLayerUngroupReview(before.group.id, withOrigin ? origin() : null);
  const host = <TooltipProvider><LayerUngroupDialogHost /></TooltipProvider>;
  return { ...before, ...render(strict ? <StrictMode>{host}</StrictMode> : host) };
}
function clickFocused(name: string) {
  const button = screen.getByRole('button', { name });
  button.focus();
  fireEvent.click(button);
}

beforeEach(() => {
  closeLayerUngroupReview();
  useEditorStore.setState({ ungroupLayer: nativeUngroup, resourceBridge: null, automationIsolationQuarantine: null });
  useEditorStore.getState().setDocument(null);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.hidden ? [] : [new DOMRect(0, 0, 100, 24)]) as unknown as DOMRectList;
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  panel = document.createElement('section');
  panel.setAttribute('data-layer-search-query', '');
  panel.setAttribute('data-layer-color-filter', 'all');
  panel.setAttribute('data-layer-filter-key', layerWorkflowFilterKey('', 'all', DEFAULT_LAYER_WORKFLOW_FILTERS));
  filters = document.createElement('button');
  filters.textContent = 'Filters';
  replacement = document.createElement('button');
  replacement.dataset.layerId = 'child';
  replacement.textContent = 'Child row';
  other = document.createElement('button');
  other.textContent = 'Newer focus';
  panel.append(filters, replacement, other);
  document.body.append(panel);
});
afterEach(async () => {
  cleanup();
  closeLayerUngroupReview();
  await Promise.resolve();
  panel.remove();
  useEditorStore.setState({ ungroupLayer: nativeUngroup });
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

describe('Ungroup review dialog lifecycle', () => {
  it('focuses Cancel and changes nothing on cancellation', () => {
    const before = open();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.cancel }));
    clickFocused(COPY.cancel);
    expect(useLayerUngroupReviewStore.getState().review).toBeNull();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it('retains the request across StrictMode effect replay and retires it on host departure', async () => {
    const host = open(true, true);
    await act(async () => { await Promise.resolve(); });
    expect(useLayerUngroupReviewStore.getState().review?.phase).toBe('review');
    host.unmount();
    await act(async () => { await Promise.resolve(); });
    expect(useLayerUngroupReviewStore.getState().review).toBeNull();
    expect(useEditorStore.getState().document).toBe(host.document);
  });

  it('requires a fresh review after correspondence departure', () => {
    const before = open();
    act(() => useEditorStore.getState().setLayerSelection(['child'], 'child'));
    expect(screen.queryByRole('button', { name: COPY.confirm })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(COPY.refused);
    clickFocused(COPY.reviewAgain);
    expect(screen.getByRole('button', { name: COPY.confirm })).toBeTruthy();
    clickFocused(COPY.confirm);
    expect(useEditorStore.getState().document?.layers.map((layer) => layer.id)).toEqual(['child']);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history.undoStack.length + 1);
  });

  it('offers a single Done action for a successful menu review', () => {
    open(false);
    clickFocused(COPY.confirm);
    expect(screen.getByRole('status').textContent).toBe(COPY.applied);
    expect(screen.queryByRole('button', { name: COPY.done })).toBeNull();
    clickFocused(COPY.menuDone);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Ungroup terminal focus handoff', () => {
  it('returns to the visible replacement row after the explicit terminal action', () => {
    open();
    clickFocused(COPY.confirm);
    expect(document.activeElement).not.toBe(replacement);
    clickFocused(COPY.done);
    expect(document.activeElement).toBe(replacement);
    expect(replacement.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
  });

  it('returns to connected filters when the replacement row is hidden without changing filters', () => {
    replacement.hidden = true;
    open();
    clickFocused(COPY.confirm);
    clickFocused(COPY.done);
    expect(document.activeElement).toBe(filters);
    expect(panel.getAttribute('data-layer-search-query')).toBe('');
    expect(replacement.scrollIntoView).not.toHaveBeenCalled();
  });

  it('returns to the same panel header Find when its replacement row is hidden', () => {
    const section = document.createElement('section');
    const body = document.createElement('div');
    for (const attribute of panel.attributes) body.setAttribute(attribute.name, attribute.value);
    body.append(...panel.childNodes);
    panel.replaceWith(section);
    panel = body;
    const header = document.createElement('header');
    const actions = document.createElement('div');
    actions.setAttribute('data-layer-header-actions', 'true');
    filters.setAttribute('data-layer-find-tools', 'reveal');
    actions.append(filters);
    header.append(actions);
    section.append(header, panel);
    replacement.hidden = true;
    try {
      open();
      clickFocused(COPY.confirm);
      clickFocused(COPY.done);
      expect(document.activeElement).toBe(filters);
      expect(panel.contains(filters)).toBe(false);
    } finally { section.remove(); }
  });

  it('yields to a newer keyboard intent before the terminal close commits', () => {
    open();
    clickFocused(COPY.confirm);
    const button = screen.getByRole('button', { name: COPY.done });
    button.focus();
    const focusNewer = () => fireEvent.keyDown(document, { key: 'Tab' });
    document.addEventListener('click', focusNewer);
    try { fireEvent.click(button); } finally { document.removeEventListener('click', focusNewer); }
    expect(document.activeElement).not.toBe(replacement);
    expect(document.activeElement).not.toBe(filters);
    expect(replacement.scrollIntoView).not.toHaveBeenCalled();
  });

  it('does not restore row focus across a changed filter view', () => {
    open();
    clickFocused(COPY.confirm);
    panel.setAttribute('data-layer-search-query', 'new query');
    panel.setAttribute('data-layer-filter-key', layerWorkflowFilterKey('new query', 'all', DEFAULT_LAYER_WORKFLOW_FILTERS));
    clickFocused(COPY.done);
    expect(document.activeElement).not.toBe(replacement);
    expect(document.activeElement).not.toBe(filters);
  });

  it('does not restore focus after a type filter changes with search and color unchanged', () => {
    open();
    clickFocused(COPY.confirm);
    panel.setAttribute('data-layer-filter-key', layerWorkflowFilterKey('', 'all', { ...DEFAULT_LAYER_WORKFLOW_FILTERS, layerType: 'raster' }));
    clickFocused(COPY.done);
    expect(document.activeElement).not.toBe(replacement);
    expect(document.activeElement).not.toBe(filters);
    expect(replacement.scrollIntoView).not.toHaveBeenCalled();
  });

  it('offers inspection and no automatic replay after an uncertain native result', () => {
    open();
    useEditorStore.setState({ ungroupLayer: () => useEditorStore.setState({ activeLayerId: 'child' }) });
    clickFocused(COPY.confirm);
    expect(screen.getByRole('status').textContent).toBe(COPY.uncertain);
    expect(screen.queryByRole('button', { name: COPY.confirm })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.reviewAgain })).toBeNull();
    clickFocused(COPY.inspect);
    expect(document.activeElement).toBe(replacement);
    expect(useEditorStore.getState().document?.layers.map((layer) => layer.id)).toEqual(['child', 'group']);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
