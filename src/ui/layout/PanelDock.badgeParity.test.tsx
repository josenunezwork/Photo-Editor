// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/ui/panels/ColorPanel', () => ({ ColorPanel: () => <div /> }));
vi.mock('@/ui/panels/HistoryPanel', () => ({ HistoryPanel: () => <div /> }));
vi.mock('@/ui/panels/LayersPanel', () => ({ LayersPanel: () => <div /> }));
vi.mock('@/ui/panels/NavigatorPanel', () => ({ NavigatorPanel: () => <div /> }));
vi.mock('@/ui/panels/PropertiesPanel', () => ({ PropertiesPanel: () => <div /> }));
vi.mock('@/ui/panels/ScopesPanel', () => ({ ScopesPanel: () => <div /> }));
vi.mock('@/ui/panels/AutomationPanel', () => ({ AutomationPanel: () => <div /> }));
vi.mock('@/ui/panels/ProjectPanel', () => ({ ProjectPanel: () => <div /> }));

import { PanelDock } from './PanelDock';
import { channelBadgeLabel } from '@/lib/shell/channelsMeta';
import { historyMemoryUsageMeta } from '@/lib/history/historySummary';
import { navigatorViewSummary } from '@/lib/shell/navigator';
import { panelDockBadgeMeta, type PanelDockBadgeInput, type PanelDockPanelId } from '@/lib/shell/panelDock';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { createDocument } from '@/model/Document';
import { createLayerStyle, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

// Radix's `type="auto"` scrollbar measures overflow with a ResizeObserver on
// mount (the default `hover` type deferred that until a pointer entered, which
// never happens here). jsdom ships no ResizeObserver.
class ResizeObserverMock {
  disconnect() {}

  observe() {}

  unobserve() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

// IMP54: the dock used to subscribe to whole `document` / `history` / `viewport` /
// `canvasSize` objects and derive every badge scalar during render. It now subscribes to
// the scalars directly, so a dock render costs a store publish only when a rendered badge
// actually changes. That narrowing is only allowed to be free — every badge string must be
// byte-identical. The expectations below are recomputed from the ORIGINAL derivations
// against live store state and fed through the same `panelDockBadgeMeta`, so this test
// pins the narrowing and not the badge copy: a copy change moves both sides together.
const BADGE_PANEL_TITLES: ReadonlyArray<[PanelDockPanelId, string]> = [
  ['layers', 'Layers'],
  ['history', 'History'],
  ['color', 'Color'],
  ['properties', 'Inspector'],
  ['scopes', 'Scopes'],
  ['navigator', 'Navigator'],
  ['channels', 'Channels'],
];

function historyCommand(label: string, memoryBytes: number) {
  return { label, do: () => {}, undo: () => {}, memoryBytes };
}

/** The original in-render derivation, kept verbatim as the parity oracle. */
function expectedBadgeInput(): PanelDockBadgeInput {
  const state = useEditorStore.getState();
  const document = state.document;
  const history = state.history;
  const activeLayer =
    document?.layers.find((layer) => layer.id === document.activeLayerId) ?? null;
  const visibleLayerCount = document?.layers.filter((layer) => layer.visible).length ?? 0;

  return {
    activeLayerKind: activeLayer?.text ? 'text' : (activeLayer?.type ?? null),
    activeLayerName: activeLayer?.name ?? null,
    channelSummaryLabel: channelBadgeLabel(state.channelView, state.channelTarget),
    effectCount: activeLayer?.effects.length ?? 0,
    hasDocument: document !== null,
    hiddenLayerCount: document ? document.layers.length - visibleLayerCount : 0,
    historyMemoryPercentLabel: historyMemoryUsageMeta(
      history,
      state.historyThumbnailCache.memoryBytes,
    ).percentLabel,
    historyRedoCount: history.redoStack.length,
    historyUndoCount: history.undoStack.length,
    layerCount: document?.layers.length ?? 0,
    navigatorCoverageLabel: document
      ? navigatorViewSummary(
          document.width,
          document.height,
          state.canvasSize.width,
          state.canvasSize.height,
          state.viewport,
        ).coverageLabel
      : null,
    recentColorCount: state.recentColors.length,
    savedColorCount: state.savedColors.length,
    styleCount: activeLayer?.styles.length ?? 0,
    visibleLayerCount,
  };
}

function renderedBadge(title: string) {
  const toggle = Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-expanded]'))
    .find((candidate) => candidate.querySelector('span.truncate')?.textContent === title);

  if (!toggle) {
    throw new Error('No panel header toggle titled ' + title);
  }

  return {
    ariaLabel: toggle.getAttribute('aria-label') ?? '',
    label: toggle.querySelector('span[aria-hidden="true"]')?.textContent ?? '',
  };
}

function expectBadgeParity() {
  const input = expectedBadgeInput();

  for (const [panel, title] of BADGE_PANEL_TITLES) {
    const expected = panelDockBadgeMeta(panel, input);
    const actual = renderedBadge(title);
    expect(actual.label, title + ' badge label').toBe(expected.label);
    // The badge's aria label is folded into the toggle's own accessible name.
    expect(actual.ariaLabel, title + ' badge aria label').toContain(expected.ariaLabel);
  }
}

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, activeLayerId: null });
});

describe('Pro panel dock badge parity after the IMP54 subscription narrowing', () => {
  it('renders the empty-document badges the whole-object subscriptions produced', () => {
    useEditorStore.setState({ document: null, activeLayerId: null, experienceMode: 'pro' });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);

    expectBadgeParity();
  });

  it('renders identical badges for a document with hidden layers, effects, styles, history and colours', () => {
    const background = createRasterLayer({ name: 'Background', width: 320, height: 240 });
    const hidden = createRasterLayer({ name: 'Hidden', width: 320, height: 240, visible: false });
    const active = createRasterLayer({ name: 'Active', width: 320, height: 240 });
    active.effects = [createAdjustmentNode('levels'), createAdjustmentNode('curves')];
    active.styles = [createLayerStyle('drop-shadow')];
    const seeded = createDocument({
      name: 'Badge parity',
      width: 320,
      height: 240,
      layers: [background, hidden, active],
      activeLayerId: active.id,
    });

    useEditorStore.setState({
      activeLayerId: active.id,
      canvasSize: { width: 800, height: 600, dpr: 1 },
      document: seeded,
      experienceMode: 'pro',
      history: {
        ...useEditorStore.getState().history,
        undoStack: [historyCommand('Levels', 4096), historyCommand('Curves', 8192)],
        redoStack: [historyCommand('Brush', 2048)],
      },
      recentColors: ['#ff0000', '#00ff00'],
      savedColors: ['#ff0000'],
      viewport: { zoom: 1.5, panX: -40, panY: -20 },
    });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);

    // Guards the oracle itself: a badge input this test could not distinguish from the
    // empty-document case would make the parity assertions vacuous.
    const input = expectedBadgeInput();
    expect(input.layerCount).toBe(3);
    expect(input.visibleLayerCount).toBe(2);
    expect(input.hiddenLayerCount).toBe(1);
    expect(input.activeLayerName).toBe('Active');
    expect(input.effectCount).toBe(2);
    expect(input.styleCount).toBe(1);
    expect(input.historyUndoCount).toBe(2);
    expect(input.historyRedoCount).toBe(1);
    expect(input.navigatorCoverageLabel).not.toBe('No coverage');
    expectBadgeParity();
  });

  it('tracks a viewport-only change in the Navigator coverage badge', () => {
    useEditorStore.setState({
      canvasSize: { width: 800, height: 600, dpr: 1 },
      document: createDocument({ name: 'Coverage', width: 4000, height: 3000 }),
      experienceMode: 'pro',
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    render(<TooltipProvider><PanelDock /></TooltipProvider>);
    const zoomedIn = renderedBadge('Navigator').label;

    act(() => {
      useEditorStore.setState({ viewport: { zoom: 0.1, panX: 0, panY: 0 } });
    });

    expect(renderedBadge('Navigator').label).not.toBe(zoomedIn);
    expectBadgeParity();
  });
});
