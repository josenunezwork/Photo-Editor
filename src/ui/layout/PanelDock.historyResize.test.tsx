// @vitest-environment jsdom
// History shrinking below its reserve (Layers folds under a placed divider) keeps the newest step in view.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const measured = vi.hoisted(() => ({
  row: 40,
  footer: 15,
  flexHistoryHeight: 84,
  observers: [] as { target: Element; callback: ResizeObserverCallback }[],
}));

vi.mock('@/ui/panels/ColorPanel', () => ({ ColorPanel: () => <div>Color</div> }));
vi.mock('@/ui/panels/LayersPanel', () => ({ LayersPanel: () => <div>Layers</div> }));
vi.mock('@/ui/panels/NavigatorPanel', () => ({ NavigatorPanel: () => <div>Navigator</div> }));
vi.mock('@/ui/panels/PropertiesPanel', () => ({ PropertiesPanel: () => <div>Properties</div> }));
vi.mock('@/ui/panels/ScopesPanel', () => ({ ScopesPanel: () => <div>Scopes</div> }));
vi.mock('@/ui/panels/AutomationPanel', () => ({ AutomationPanel: () => <div>Automation</div> }));
vi.mock('@/ui/panels/ProjectPanel', () => ({ ProjectPanel: () => <div>Project</div> }));
vi.mock('@/ui/panels/ChannelsPanel', () => ({ ChannelsPanel: () => <div>Channels</div> }));

import { PanelDock } from './PanelDock';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

class FakeResizeObserver {
  private readonly callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) { this.callback = callback; }
  observe(target: Element) { measured.observers.push({ target, callback: this.callback }); }
  unobserve() {}
  disconnect() { measured.observers = measured.observers.filter((o) => o.callback !== this.callback); }
}

const box = (height: number) => ({ height, width: 260, top: 0, bottom: height, left: 0, right: 260, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
const renderDock = () => render(<CanvasActionsProvider><TooltipProvider><PanelDock /></TooltipProvider></CanvasActionsProvider>);

beforeEach(() => {
  measured.row = 40;
  measured.footer = 15;
  measured.flexHistoryHeight = 84;
  measured.observers = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  localStorage.clear();
  useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'History resize'));
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  localStorage.clear();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setupGeometry(rowCount: number) {
  const rowTop = (index: number) => 48 + index * measured.row;
  const statsTop = 48 + rowCount * measured.row + 4 + 8;
  const statsScrollBottom = () => statsTop + measured.footer + 8;
  const historyViewport = () => document.querySelector<HTMLElement>('[data-pro-dock-scroll][aria-label="History"]');
  const viewportHeight = () => {
    const section = historyViewport()!.closest('section')!;
    const explicit = parseFloat(section.style.height);
    const panelHeight = Number.isFinite(explicit) ? explicit : measured.flexHistoryHeight;
    return panelHeight - 37;
  };

  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value(this: HTMLElement, options?: ScrollIntoViewOptions) {
      const viewport = this.closest<HTMLElement>('[data-pro-dock-scroll][aria-label="History"]');
      if (!viewport) return;
      const vh = viewportHeight();
      let top = 0;
      let bottom = 0;
      if (this.getAttribute('aria-label') === 'History statistics') {
        top = statsTop;
        bottom = statsScrollBottom();
      } else if (this.hasAttribute('data-history-key')) {
        top = rowTop(Number(this.dataset.historyIndex ?? 0) + 1);
        bottom = top + measured.row;
      } else return;
      if (options?.block === 'end') viewport.scrollTop = bottom - vh;
      else if (top < viewport.scrollTop) viewport.scrollTop = top;
      else if (bottom > viewport.scrollTop + vh) viewport.scrollTop = bottom - vh;
    },
  });

  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-history-key')) {
      const top = rowTop(Number(this.dataset.historyIndex ?? 0) + 1) - (historyViewport()?.scrollTop ?? 0);
      return { ...box(measured.row), top, bottom: top + measured.row, y: top, toJSON: () => ({}) } as DOMRect;
    }
    if (this === historyViewport()) return { ...box(viewportHeight()), toJSON: () => ({}) } as DOMRect;
    if (this.getAttribute('aria-label') === 'History statistics') {
      const top = statsTop - (historyViewport()?.scrollTop ?? 0);
      return { ...box(measured.footer), top, bottom: top + measured.footer, y: top, toJSON: () => ({}) } as DOMRect;
    }
    return box(0);
  });

  const computed = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const style = computed(element, pseudo);
    return element.getAttribute('aria-label') === 'History statistics'
      ? { ...style, scrollMarginBottom: '8px' } as CSSStyleDeclaration
      : style;
  });

  return { rowTop, statsTop, viewportHeight };
}

describe('History keeps its newest step in view when the dock shrinks it', () => {
  it('keeps the newest (current) step visible when Layers collapses under a placed divider with Color open (wrapped footer)', () => {
    measured.footer = 30;
    measured.flexHistoryHeight = 84;
    act(() => {
      for (let i = 0; i < 6; i += 1) {
        useEditorStore.getState().commitCompletedResourceCommand(`Paint ${i}`, () => undefined, () => undefined);
      }
    });
    const { rowTop, viewportHeight } = setupGeometry(7);

    localStorage.setItem('gimpshop:proPanelDockSplit', '28');
    useEditorStore.setState({
      experienceMode: 'pro',
      collapsedPanels: {
        layers: false, properties: false, history: false, color: false,
        scopes: true, navigator: true, channels: true, project: true,
      },
    });
    renderDock();

    const viewport = screen.getByRole('region', { name: 'History' });
    expect(viewport.scrollTop).toBe(rowTop(4));

    fireEvent.click(screen.getByRole('button', { name: /^Collapse Layers panel/ }));

    const currentRowTop = rowTop(6); // 288
    const currentRowBottom = currentRowTop + 40; // 328
    const vh = viewportHeight(); // 47
    expect(viewport.scrollTop).toBeLessThanOrEqual(currentRowTop);
    expect(viewport.scrollTop + vh).toBeGreaterThanOrEqual(currentRowBottom);
  });

  it('keeps the newest (current) step unclipped when Layers collapses under a placed divider with unwrapped footer (15px)', () => {
    measured.footer = 15;
    measured.flexHistoryHeight = 84;
    act(() => {
      for (let i = 0; i < 6; i += 1) {
        useEditorStore.getState().commitCompletedResourceCommand(`Paint ${i}`, () => undefined, () => undefined);
      }
    });
    const { rowTop, viewportHeight } = setupGeometry(7);

    localStorage.setItem('gimpshop:proPanelDockSplit', '28');
    useEditorStore.setState({
      experienceMode: 'pro',
      collapsedPanels: {
        layers: false, properties: false, history: false, color: false,
        scopes: true, navigator: true, channels: true, project: true,
      },
    });
    renderDock();

    const viewport = screen.getByRole('region', { name: 'History' });
    expect(viewport.scrollTop).toBe(rowTop(4));

    fireEvent.click(screen.getByRole('button', { name: /^Collapse Layers panel/ }));

    const currentRowTop = rowTop(6); // 288
    const currentRowBottom = currentRowTop + 40; // 328
    const vh = viewportHeight(); // 47
    expect(viewport.scrollTop).toBeLessThanOrEqual(currentRowTop);
    expect(viewport.scrollTop + vh).toBeGreaterThanOrEqual(currentRowBottom);
  });
});
