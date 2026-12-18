// @vitest-environment jsdom
//
// The Start screen's editor-opening buttons and the Hub's idle prefetch both reach the editor-entry
// warm-up AppShell registers. The real AppShell renders the real StartSection (as the Hub's Start
// section), and the count is taken on the production callback: `warmEditorChromeSurfaces` calls
// `preload()` on the five EditorChrome surfaces, so each warm-up adds one `Toolbar` preload.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const preloadCounts = vi.hoisted(() => new Map<string, number>());

vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

vi.mock('@/ui/layout/LazySurfaceBoundary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/ui/layout/LazySurfaceBoundary')>();
  return {
    ...actual,
    retryableSurface: ((...args: Parameters<typeof actual.retryableSurface>) => {
      const surface = actual.retryableSurface(...args);
      const preload = surface.preload;
      surface.preload = () => {
        preloadCounts.set(args[1], (preloadCounts.get(args[1]) ?? 0) + 1);
        return preload();
      };
      return surface;
    }) as typeof actual.retryableSurface,
  };
});
vi.mock('@/ui/layout/EditorChrome', () => ({
  ToolOptionsBar: () => <div />,
  Toolbar: () => <div />,
  DocumentTabStrip: () => <div />,
  StatusBar: () => <div />,
  PanelDock: () => <div />,
}));
vi.mock('@/ui/canvas/CanvasView', () => ({
  CanvasView: () => useEditorStore((state) => state.hubOpen)
    ? <section id="project-hub" tabIndex={-1}><StartSection {...startProps()} /></section>
    : <section id="canvas-workspace" tabIndex={-1} />,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useOptionalCanvasActions: () => null,
  CanvasActionsProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/automationRuntime/AutomationBridge', () => ({ AutomationBridge: () => null }));
vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', () => ({
  AutomationJobCoordinatorProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  EditorCommandRegistryProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/automationRuntime/AutomationWorkspaceHost', () => ({ AutomationWorkspaceHost: () => null }));
vi.mock('@/ui/layout/MenuBar', () => ({ MenuBar: () => <div data-menu-bar="mounted" /> }));

import { emptyCanvasActionMeta, emptyCanvasSampleTourItems } from '@/lib/shell/emptyCanvas';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { AppShell } from '@/ui/layout/AppShell';
import { folderImportMeta, START_MORE_OPTIONS_STORAGE_KEY, StartSection, type StartSectionProps } from './StartSection';

function startProps(): StartSectionProps {
  return {
    newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
    pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'), sampleTourItems: emptyCanvasSampleTourItems(),
    quickCanvasRequest: { width: 1600, height: 1000, dpi: 72, fill: 'transparent' },
    onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(), onImportFolder: vi.fn(), onImportFolderAsProject: vi.fn(),
    onPasteImage: vi.fn(), onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(), onOpenSampleTour: vi.fn(), onOpenProjects: vi.fn(),
  };
}

/** Production warm-ups reached so far: one Toolbar preload per `warmEditorChromeSurfaces` call. */
const warmups = (): number => preloadCounts.get('Toolbar') ?? 0;

let frames: FrameRequestCallback[] = [];
let idles: IdleRequestCallback[] = [];
let hubPresentWhenFrameRequested: boolean[] = [];

function flushFrames(): void {
  const queued = frames;
  frames = [];
  act(() => queued.forEach((callback) => callback(performance.now())));
}

function flushIdle(): void {
  const queued = idles;
  idles = [];
  act(() => queued.forEach((callback) => callback({ didTimeout: false, timeRemaining: () => 50 })));
}

function setSaveData(saveData: boolean | undefined, effectiveType?: string): void {
  Object.defineProperty(navigator, 'connection', {
    configurable: true,
    value: saveData === undefined && effectiveType === undefined ? undefined : { saveData, effectiveType },
  });
}

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' });
}

const initialEditor = useEditorStore.getState();

beforeEach(() => {
  preloadCounts.clear();
  frames = [];
  idles = [];
  hubPresentWhenFrameRequested = [];
  localStorage.clear();
  setSaveData(undefined);
  setHidden(false);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    hubPresentWhenFrameRequested.push(document.querySelector('#project-hub button') !== null);
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal('requestIdleCallback', (callback: IdleRequestCallback) => {
    idles.push(callback);
    return idles.length;
  });
  vi.stubGlobal('cancelIdleCallback', () => undefined);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useEditorStore.setState(initialEditor);
  setSaveData(undefined);
  setHidden(false);
});

function renderHub(): void {
  render(<TooltipProvider><AppShell /></TooltipProvider>);
}

/** Every Start button that opens the editor (HubPhotoEntry's own buttons are covered by HubPhotoEntry). */
function editorOpeningButtons(): HTMLElement[] {
  const presets = screen.getAllByRole('button', { name: /^Create .*canvas/i, hidden: true })
    .filter((button) => !/quick 1600/.test(button.getAttribute('aria-label') ?? ''));
  return [
    screen.getByRole('button', { name: emptyCanvasActionMeta('sample').ariaLabel, hidden: true }),
    screen.getByRole('button', { name: 'Create a quick 1600 by 1000 pixel transparent canvas', hidden: true }),
    screen.getByRole('button', { name: folderImportMeta(false).ariaLabel, hidden: true }),
    ...emptyCanvasSampleTourItems().map((item) => screen.getByRole('button', { name: item.actionLabel, hidden: true })),
    ...presets,
  ];
}

describe('StartSection editor warm-up', () => {
  it('hovering, focusing or pressing each editor-opening Start button runs the registered warm-up once', () => {
    localStorage.setItem(START_MORE_OPTIONS_STORAGE_KEY, 'true');
    renderHub();
    const buttons = editorOpeningButtons();
    expect(buttons.length).toBeGreaterThanOrEqual(8);
    for (const button of buttons) {
      const label = button.getAttribute('aria-label') ?? button.textContent;
      let before = warmups();
      fireEvent.pointerEnter(button);
      expect(warmups() - before, `hover ${label}`).toBe(1);
      before = warmups();
      act(() => button.focus());
      expect(warmups() - before, `focus ${label}`).toBe(1);
      before = warmups();
      fireEvent.pointerDown(button);
      expect(warmups() - before, `press ${label}`).toBe(1);
    }
  });

  it('runs the idle warm-up once, only after the Hub has painted and the page is idle', () => {
    localStorage.setItem(START_MORE_OPTIONS_STORAGE_KEY, 'true');
    renderHub();
    expect(screen.getByRole('button', { name: emptyCanvasActionMeta('sample').ariaLabel })).toBeTruthy();
    expect(warmups()).toBe(0);
    expect(hubPresentWhenFrameRequested).toContain(true);
    expect(idles).toHaveLength(0);
    flushFrames();
    expect(warmups()).toBe(0);
    expect(idles).toHaveLength(1);
    flushIdle();
    expect(warmups()).toBe(1);
    // Returning to the Hub later does not schedule another idle run.
    act(() => useEditorStore.setState({ hubOpen: false }));
    act(() => useEditorStore.setState({ hubOpen: true }));
    flushFrames();
    flushIdle();
    expect(warmups()).toBe(1);
  });

  it('skips the idle run when Save-Data is on', () => {
    setSaveData(true);
    renderHub();
    flushFrames();
    flushIdle();
    expect(warmups()).toBe(0);
  });

  it('skips the idle run on a 2G link', () => {
    setSaveData(false, '2g');
    renderHub();
    flushFrames();
    flushIdle();
    expect(warmups()).toBe(0);
  });

  it('skips the idle run when the page is hidden', () => {
    setHidden(true);
    renderHub();
    flushFrames();
    flushIdle();
    expect(warmups()).toBe(0);
  });

  it('skips the idle run when the page is hidden by the time the browser is idle', () => {
    renderHub();
    flushFrames();
    setHidden(true);
    flushIdle();
    expect(warmups()).toBe(0);
  });
});
