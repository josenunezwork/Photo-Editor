// @vitest-environment jsdom
/**
 * Clearing an Inspector search from a button that the clear itself unmounts (the picker ×,
 * or an empty state's "Clear Search") must leave keyboard focus in that search field, not
 * drop it to <body> so the next Tab starts from the top of the page.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  persistInspectorDisclosurePrefs,
} from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';

function stubCanvas2D(): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  const context = {
    clearRect: () => {},
    fillStyle: '#000000',
    fillText: () => {},
    font: '',
    getImageData: (_x: number, _y: number, width: number, height: number) => ({
      data: new Uint8ClampedArray(Math.max(1, width * height * 4)),
    }),
    measureText: (text: string) => ({ width: text.length * 8 }),
    textAlign: 'left',
    textBaseline: 'top',
  };
  HTMLCanvasElement.prototype.getContext =
    (() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}

let restoreCanvas: (() => void) | null = null;

function renderInspector(options: { text?: boolean } = {}): void {
  useEditorStore.getState().newDocument(160, 90, 'transparent');
  if (options.text) useEditorStore.getState().addTextLayer({ content: 'Headline' });
  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
}

function section(selector: string): HTMLElement {
  const element = globalThis.document.querySelector(selector);
  if (!(element instanceof HTMLElement)) throw new Error('Expected ' + selector);
  return element;
}

function openAdjustmentPicker(): HTMLInputElement {
  fireEvent.click(within(section('[data-inspector-primary="effects"]')).getByRole('button', { name: 'Add' }));
  return screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search adjustments' });
}

function openLayerStylePicker(): HTMLInputElement {
  fireEvent.click(within(section('[data-inspector-section="layer-effects"]')).getByRole('button', { name: 'Add' }));
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Search layer styles' });
}

/** Type a no-match query, then focus and press the clear button the way a keyboard user would. */
function clearWith(search: HTMLInputElement, findButton: () => HTMLElement): void {
  search.focus();
  fireEvent.change(search, { target: { value: 'zzz' } });
  expect(search.value).toBe('zzz');
  const button = findButton();
  button.focus();
  expect(globalThis.document.activeElement).toBe(button);
  fireEvent.click(button);
  expect(search.value).toBe('');
  expect(button.isConnected).toBe(false);
  expect(globalThis.document.activeElement).toBe(search);
}

beforeEach(() => {
  restoreCanvas = stubCanvas2D();
  persistInspectorDisclosurePrefs({
    ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
    looks: true,
    'text-styles': true,
    'layer-effects': true,
  });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  restoreCanvas?.();
  restoreCanvas = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Inspector search clear buttons keep focus in their field', () => {
  it('adjustments picker ×', () => {
    renderInspector();
    const search = openAdjustmentPicker();
    clearWith(search, () => within(search.parentElement!).getByRole('button', { name: 'Clear Search' }));
  });

  it('adjustments picker empty state', () => {
    renderInspector();
    const search = openAdjustmentPicker();
    const results = section('[data-add-picker-results="adjustments"]');
    clearWith(search, () => within(results).getByRole('button', { name: 'Clear Search' }));
  });

  it('look presets empty state', () => {
    renderInspector();
    const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search look presets' });
    clearWith(search, () => screen.getByRole('button', { name: 'Clear Search' }));
  });

  it('Type Styles empty state', () => {
    renderInspector({ text: true });
    const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search Type Styles' });
    clearWith(search, () => screen.getByRole('button', { name: 'Clear Search' }));
  });

  it('layer styles picker ×', () => {
    renderInspector();
    const search = openLayerStylePicker();
    clearWith(search, () => screen.getByRole('button', { name: 'Clear layer style search' }));
  });

  it('layer styles picker empty state', () => {
    renderInspector();
    const search = openLayerStylePicker();
    const results = section('[data-add-picker-results="layer-styles"]');
    clearWith(search, () => within(results).getByRole('button', { name: 'Clear Search' }));
  });

  it('layer style presets empty state', () => {
    renderInspector();
    const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search layer style presets' });
    clearWith(search, () => screen.getByRole('button', { name: 'Clear Search' }));
  });
});
