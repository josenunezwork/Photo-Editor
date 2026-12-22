// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real HistoryPanel inside the real dock: History's row and counters-line measurement and the
// follow-reveal both read its DOM, which PanelDock.test replaces with a stub.
const measured = vi.hoisted(() => ({ row: 40, footer: 15, observers: [] as { target: Element; callback: ResizeObserverCallback }[] }));

vi.mock('@/ui/panels/ColorPanel', () => ({ ColorPanel: () => <div>Color</div> }));
vi.mock('@/ui/panels/LayersPanel', () => ({ LayersPanel: () => <div>Layers</div> }));
vi.mock('@/ui/panels/NavigatorPanel', () => ({ NavigatorPanel: () => <div>Navigator</div> }));
vi.mock('@/ui/panels/PropertiesPanel', () => ({ PropertiesPanel: () => <div>Properties</div> }));
vi.mock('@/ui/panels/ScopesPanel', () => ({ ScopesPanel: () => <div>Scopes</div> }));
vi.mock('@/ui/panels/AutomationPanel', () => ({ AutomationPanel: () => <div>Automation</div> }));
vi.mock('@/ui/panels/ProjectPanel', () => ({ ProjectPanel: () => <div>Project</div> }));
vi.mock('@/ui/panels/ChannelsPanel', () => ({ ChannelsPanel: () => <div>Channels</div> }));

import { PanelDock } from './PanelDock';
import { proPanelDockHistoryHeight } from '@/lib/shell/panelDockView';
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
const panels = (open: { history: boolean; color: boolean }) => ({
  layers: false, properties: false, history: !open.history, color: !open.color, scopes: true, navigator: true, channels: true, project: true,
});
const renderDock = () => render(<CanvasActionsProvider><TooltipProvider><PanelDock /></TooltipProvider></CanvasActionsProvider>);
const historyHeight = () => screen.getByRole('region', { name: 'History' }).closest('section')!.style.height;

beforeEach(() => {
  measured.row = 40;
  measured.footer = 15;
  measured.observers = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-history-key')) return box(measured.row);
    if (this.getAttribute('aria-label') === 'History statistics') return box(measured.footer);
    return box(0);
  });
  localStorage.clear();
  useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'History measure'));
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  localStorage.clear();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('History is measured whenever its body mounts', () => {
  it('measures a wrapped counters line when History unfolds after Color closes', () => {
    measured.footer = 30;
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: panels({ history: true, color: true }) });
    renderDock();
    fireEvent.click(screen.getByRole('button', { name: /^Expand History panel/ }));
    expect(historyHeight()).toBe(`${proPanelDockHistoryHeight(40, 30)}px`);
  });

  it('observes the new counters line after History -> Color -> History', () => {
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: panels({ history: true, color: false }) });
    renderDock();
    const first = screen.getByRole('group', { name: 'History statistics' });
    expect(measured.observers.some((o) => o.target === first)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /^Expand Color panel/ }));
    expect(measured.observers.some((o) => o.target === first)).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /^Expand History panel/ }));
    const second = screen.getByRole('group', { name: 'History statistics' });
    expect(second).not.toBe(first);
    expect(measured.observers.some((o) => o.target === second)).toBe(true);
  });

  it('measures a wrapped counters line when the divider moves with History and Color open', () => {
    measured.footer = 30;
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: panels({ history: true, color: true }) });
    renderDock();
    fireEvent.keyDown(screen.getByRole('separator', { name: /^Resize panel groups/ }), { key: 'Home' });
    expect(historyHeight()).toBe(`${proPanelDockHistoryHeight(40, 30)}px`);
  });
});

describe('History follows the newest step after the dock resizes it', () => {
  it('lands the view on a whole row once a wrapped counters line grows History', () => {
    measured.footer = 30;
    act(() => {
      for (let i = 0; i < 6; i += 1) useEditorStore.getState().commitCompletedResourceCommand(`Paint ${i}`, () => undefined, () => undefined);
    });
    // Geometry of the History scrollport: toolbar, 7 rows of 40 px, gap, counters line, bookmarks.
    const rowTop = (index: number) => 48 + index * 40;
    const statsTop = 48 + 7 * 40 + 4 + 8;
    const statsScrollBottom = statsTop + 30 + 8;
    // Browser semantics: `end` aligns the bottom edge, `nearest` scrolls only as far as needed.
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value(this: HTMLElement, options?: ScrollIntoViewOptions) {
        const viewport = this.closest<HTMLElement>('[data-pro-dock-scroll][aria-label="History"]');
        const section = viewport?.closest<HTMLElement>('section');
        if (!viewport || !section) return;
        const viewportHeight = parseFloat(section.style.height) - 37;
        let top = 0;
        let bottom = 0;
        if (this.getAttribute('aria-label') === 'History statistics') {
          top = statsTop;
          bottom = statsScrollBottom;
        } else if (this.hasAttribute('data-history-key')) {
          top = rowTop(Number(this.dataset.historyIndex ?? 0) + 1);
          bottom = top + 40;
        } else return;
        if (options?.block === 'end') viewport.scrollTop = bottom - viewportHeight;
        else if (top < viewport.scrollTop) viewport.scrollTop = top;
        else if (bottom > viewport.scrollTop + viewportHeight) viewport.scrollTop = bottom - viewportHeight;
      },
    });
    // The same geometry as boxes: the History viewport starts at 0, the counters line moves with its scroll.
    const historyViewport = () => document.querySelector<HTMLElement>('[data-pro-dock-scroll][aria-label="History"]');
    const viewportBottom = () => parseFloat(historyViewport()!.closest('section')!.style.height) - 37;
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-history-key')) return box(measured.row);
      if (this === historyViewport()) return { ...box(viewportBottom()), toJSON: () => ({}) } as DOMRect;
      if (this.getAttribute('aria-label') === 'History statistics') {
        const top = statsTop - historyViewport()!.scrollTop;
        return { ...box(30), top, bottom: top + 30, y: top, toJSON: () => ({}) } as DOMRect;
      }
      return box(0);
    });
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const style = computed(element, pseudo);
      // jsdom has no Tailwind: `scroll-mb-2` on the counters line.
      return element.getAttribute('aria-label') === 'History statistics' ? { ...style, scrollMarginBottom: '8px' } as CSSStyleDeclaration : style;
    });
    useEditorStore.setState({ experienceMode: 'pro', collapsedPanels: panels({ history: false, color: false }) });
    renderDock();
    fireEvent.click(screen.getByRole('button', { name: /^Expand History panel/ }));
    expect(historyHeight()).toBe(`${proPanelDockHistoryHeight(40, 30)}px`);
    expect(screen.getByRole('region', { name: 'History' }).scrollTop).toBe(rowTop(4));
  });
});
