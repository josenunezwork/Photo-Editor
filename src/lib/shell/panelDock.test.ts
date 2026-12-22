import { afterEach, describe, expect, it } from 'vitest';

import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';

import {
  clampPanelDockWidth,
  DEFAULT_ACTIVE_ESSENTIAL_PANEL,
  DEFAULT_PANEL_DOCK_LAYOUT,
  defaultProPanelDockStackHeight,
  dispatchAutomationPanelCommand,
  ESSENTIAL_PANEL_DOCK_PANEL_IDS,
  essentialPanelDockPanelLabel,
  hasSavedProPanelDockSplit,
  isAutomationPanelCommandEventDetail,
  isAutomationPanelVisibilityEventDetail,
  isEssentialPanelDockPanelId,
  isNarrowPanelDockWorkspace,
  loadAutomationPanelCollapsed,
  loadPanelDockLayoutPrefs,
  loadPanelDockWidth,
  PANEL_DOCK_DEFAULT_WIDTH,
  PANEL_DOCK_MAX_WIDTH,
  PANEL_DOCK_MIN_WIDTH,
  PANEL_DOCK_NARROW_MAX_WIDTH,
  PANEL_DOCK_PANEL_IDS,
  type PanelDockBadgeInput,
  type PanelDockPanelId,
  panelDockRestoreLabel,
  panelDockRestoreTooltip,
  persistPanelDockLayoutPrefs,
  persistPanelDockWidth,
  PRO_PANEL_DOCK_ADJUSTMENT_INSPECTOR_PX,
  PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT,
  PRO_PANEL_DOCK_INSPECTOR_FLOOR_PX,
  PRO_PANEL_DOCK_INSPECTOR_HEADERS_PX,
  PRO_PANEL_DOCK_LOWER_PANEL_IDS,
  type ProPanelDockLowerPanelId,
  resetPanelDockAuxiliaryPrefs,
  visiblePanelDockPanelIds,
  wholeLayerListHeight,
  PRO_PANEL_DOCK_MAX_SPLIT_PERCENT,
} from './panelDock';
import {
  clampProPanelDockSplitPercent,
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  inspectorDisclosurePrefsWith,
  loadInspectorDisclosurePrefs,
  loadProPanelDockSplitPercent,
  panelDockBadgeMeta,
  panelDockBadgeShowsLabel,
  panelDockPanelToReveal,
  persistAutomationPanelCollapsed,
  persistInspectorDisclosurePrefs,
  persistProPanelDockSplitPercent,
  PRO_PANEL_DOCK_MIN_SPLIT_PERCENT,
  PRO_PANEL_DOCK_STACK_GAPS_PX,
  PRO_PANEL_DOCK_USABLE_PX,
  proPanelDockColorHeight,
  proPanelDockHistoryHeight,
  proPanelDockRoom,
  proPanelDockStackHeight,
  proPanelDockUserStackMinimum,
} from './panelDockView';

afterEach(() => {
  useAgentWorkspaceStore.setState({
    focusRequest: 0,
    liveRunGuard: false,
    open: false,
  });
});

function createStorageMock(getItem: (key: string) => string | null, setItem: (key: string, value: string) => void): Storage {
  return {
    clear: () => undefined,
    getItem,
    key: () => null,
    length: 0,
    removeItem: () => undefined,
    setItem,
  };
}

function withStorageMock(storage: Storage, run: () => void): void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: storage,
  });

  try {
    run();
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, 'localStorage', previous);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }
}

describe('panel dock restore copy', () => {
  it('labels the hidden-panel restore action clearly', () => {
    expect(panelDockRestoreLabel()).toBe('Show panels');
    expect(panelDockRestoreTooltip()).toBe('Show Layers, Adjust, History, Color, Automation, Scopes, and Navigator panels');
    expect(panelDockRestoreTooltip('essentials')).toBe('Show the Essentials panels: Layers, Adjust, History and Color');
  });
});

describe('mode-visible panel ids', () => {
  it('keeps Essentials focused on core panels and Pro on the complete dock', () => {
    expect(visiblePanelDockPanelIds('essentials')).toBe(ESSENTIAL_PANEL_DOCK_PANEL_IDS);
    expect(visiblePanelDockPanelIds('essentials')).toEqual(['layers', 'properties', 'history', 'color']);
    expect(visiblePanelDockPanelIds('pro')).toBe(PANEL_DOCK_PANEL_IDS);
    expect(visiblePanelDockPanelIds('pro')).toEqual([
      'layers',
      'properties',
      'history',
      'color',
      'scopes',
      'navigator',
      'channels',
      'project',
    ]);
  });

  it('recognizes only the four Essentials panel ids', () => {
    for (const panel of ESSENTIAL_PANEL_DOCK_PANEL_IDS) {
      expect(isEssentialPanelDockPanelId(panel)).toBe(true);
    }

    expect(isEssentialPanelDockPanelId('scopes')).toBe(false);
    expect(isEssentialPanelDockPanelId('navigator')).toBe(false);
    expect(isEssentialPanelDockPanelId(null)).toBe(false);
  });
});

describe('Essentials panel context', () => {
  it('provides compact, stable labels for the focused dock selector', () => {
    expect(ESSENTIAL_PANEL_DOCK_PANEL_IDS.map(essentialPanelDockPanelLabel)).toEqual([
      'Layers',
      'Adjust',
      'History',
      'Color',
    ]);
  });

});

describe('clampPanelDockWidth', () => {
  it('keeps panel dock widths inside the usable workspace range', () => {
    expect(clampPanelDockWidth(PANEL_DOCK_MIN_WIDTH - 100)).toBe(PANEL_DOCK_MIN_WIDTH);
    expect(clampPanelDockWidth(PANEL_DOCK_MAX_WIDTH + 100)).toBe(PANEL_DOCK_MAX_WIDTH);
    expect(clampPanelDockWidth(319.6)).toBe(320);
    expect(clampPanelDockWidth(Number.NaN)).toBe(PANEL_DOCK_DEFAULT_WIDTH);
  });
});

describe('adaptive panel dock geometry', () => {
  it('uses a canvas-first drawer at and below the narrow workspace boundary', () => {
    expect(isNarrowPanelDockWorkspace(PANEL_DOCK_NARROW_MAX_WIDTH - 1)).toBe(true);
    expect(isNarrowPanelDockWorkspace(PANEL_DOCK_NARROW_MAX_WIDTH)).toBe(true);
    expect(isNarrowPanelDockWorkspace(PANEL_DOCK_NARROW_MAX_WIDTH + 1)).toBe(false);
    expect(isNarrowPanelDockWorkspace(Number.NaN)).toBe(false);
  });

  it('keeps the Pro dock split useful for both independent groups', () => {
    expect(clampProPanelDockSplitPercent(PRO_PANEL_DOCK_MIN_SPLIT_PERCENT - 20)).toBe(PRO_PANEL_DOCK_MIN_SPLIT_PERCENT);
    expect(clampProPanelDockSplitPercent(PRO_PANEL_DOCK_MAX_SPLIT_PERCENT + 20)).toBe(PRO_PANEL_DOCK_MAX_SPLIT_PERCENT);
    expect(clampProPanelDockSplitPercent(49.6)).toBe(50);
    expect(clampProPanelDockSplitPercent(Number.NaN)).toBe(PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT);
  });

  it('reserves whole layer rows while retaining the first Inspector controls', () => {
    for (const [dock, rows] of [[612, 4], [792, 7]]) {
      const stack = defaultProPanelDockStackHeight(dock, 24, 232, 53, 7);
      expect((stack - 232) / 53).toBe(rows);
      expect(dock - 24 - stack).toBeGreaterThanOrEqual(PRO_PANEL_DOCK_INSPECTOR_FLOOR_PX);
    }
  });

  // 287 and 315 are the measured stack chrome with History and Color collapsed below Layers,
  // without and with blend guidance in the selected-layer strip.
  it('counts the History and Color headers before promising layer rows', () => {
    for (const [dock, chrome, rows] of [[612, 287, 3], [612, 315, 3], [792, 287, 6], [792, 315, 6]]) {
      const stack = defaultProPanelDockStackHeight(dock, 24, chrome, 53, 7);
      expect((stack - chrome) / 53).toBe(rows);
      expect(dock - 24 - stack).toBeGreaterThanOrEqual(PRO_PANEL_DOCK_INSPECTOR_FLOOR_PX);
      expect(Math.round(stack / (dock - 24) * 100)).toBeLessThanOrEqual(PRO_PANEL_DOCK_MAX_SPLIT_PERCENT);
    }
  });

  it('keeps all six Inspector group headers in view once six rows leave room for them', () => {
    const stack = defaultProPanelDockStackHeight(992, 24, 315, 53, 6);
    expect((stack - 315) / 53).toBe(6);
    expect(992 - 24 - stack).toBeGreaterThanOrEqual(PRO_PANEL_DOCK_INSPECTOR_HEADERS_PX);
  });

  describe('proPanelDockStackHeight', () => {
    const base = { handle: 24, chrome: 217, row: 53, layerCount: 12, floor: 290, adjustmentSelected: false, userSplit: false };
    const rows = (stack: number | null, chrome = base.chrome) => Math.floor((stack! - chrome) / base.row);

    it.each([[612, 5], [792, 8]])('keeps %i px docks row-first with no adjustment', (height, count) => {
      const stack = proPanelDockStackHeight({ ...base, height });
      expect(rows(stack)).toBe(count);
      expect(height - 24 - stack!).toBeGreaterThanOrEqual(PRO_PANEL_DOCK_INSPECTOR_FLOOR_PX);
    });

    it.each([[612, 2], [792, 4]])('shares a %i px dock with the primary adjustment editor', (height, count) => {
      const stack = proPanelDockStackHeight({ ...base, height, adjustmentSelected: true });
      expect(rows(stack)).toBe(count);
      expect(height - 24 - stack!).toBeGreaterThanOrEqual(height === 612 ? 260 : 330);
    });

    it('does not reserve empty rows in the seven-layer sample', () => {
      expect(rows(proPanelDockStackHeight({ ...base, height: 792, layerCount: 7 }))).toBe(7);
    });

    it('returns rows once the Inspector has its whole offer', () => {
      const stack = proPanelDockStackHeight({ ...base, height: 1100, adjustmentSelected: true });
      expect(rows(stack)).toBe(8);
      expect(1100 - 24 - stack!).toBeGreaterThanOrEqual(PRO_PANEL_DOCK_ADJUSTMENT_INSPECTOR_PX);
    });

    it('retains the stack minimum and its short-window fallback', () => {
      expect(proPanelDockStackHeight({ ...base, height: 612, layerCount: 1, chrome: 180, adjustmentSelected: true })).toBe(290);
      expect(proPanelDockStackHeight({ ...base, height: 452, adjustmentSelected: true }))
        .toBe(proPanelDockStackHeight({ ...base, height: 452 }));
    });

    it('rounds fractional chrome up so the last promised row stays whole', () => {
      for (const adjustmentSelected of [false, true]) {
        const stack = proPanelDockStackHeight({ ...base, height: 792, chrome: 217.25, adjustmentSelected })!;
        expect(Number.isInteger(stack)).toBe(true);
        expect(rows(stack, 217.25)).toBe(adjustmentSelected ? 4 : 7);
      }
    });

    it.each([612, 792])('reserves Color entries before layer rows in a %i px dock', height => {
      const color = proPanelDockColorHeight(height);
      const floor = 216 + 37 + color;
      const stack = proPanelDockStackHeight({ ...base, height, floor, colorOpen: true })!;
      expect(color).toBe(height === 612 ? 232 : 296);
      expect(stack).toBeGreaterThanOrEqual(floor);
      expect(stack / (height - 24) * 100).toBeLessThan(PRO_PANEL_DOCK_MAX_SPLIT_PERCENT + 0.5);
      expect(stack - color - 37).toBeGreaterThanOrEqual(216);
      expect(stack).toBeGreaterThan(proPanelDockStackHeight({ ...base, height })! - 53);
      expect(proPanelDockStackHeight({ ...base, height, floor, colorOpen: true, userSplit: true })).toBeNull();
    });

    // Measured at 1280x720 (612 px dock) and 1440x900 (792 px): 235 px of stack chrome with the
    // History and Color headers, 40 px layer and History rows, and a 15 px History counters line.
    describe('with History open below Layers', () => {
      const open = { handle: 24, chrome: 235, row: 40, floor: 0, adjustmentSelected: false, userSplit: false, historyRow: 40, historyFooter: 15 };
      const history = proPanelDockHistoryHeight(40, 15);
      it('reserves History three whole rows and its counters line below its header', () => {
        // Three rows, the list's 4 px padding, 8 px gap, the counters line, 8 px below it. Nothing
        // above the rows: in a long timeline that space would show a sliver of the row before.
        expect(history - 37).toBe(3 * 40 + 4 + 8 + 15 + 8);
        // Fractional rows and a wrapped counters line round up, so no row comes up a hair short.
        expect(proPanelDockHistoryHeight(40.4, 30.2) - 37).toBe(3 * 41 + 4 + 8 + 31 + 8);
      });
      it.each([[612, 2], [612, 8], [792, 2], [792, 8]])('a %i px dock with %i layers keeps three rows each and the Inspector header', (height, layerCount) => {
        const stack = proPanelDockStackHeight({ ...open, height, layerCount })!;
        const layerList = stack - open.chrome - (history - 37);
        expect(Math.floor(layerList / 40)).toBeGreaterThanOrEqual(Math.min(3, layerCount));
        expect(height - 24 - stack).toBeGreaterThanOrEqual(37);
      });
      it('keeps History its whole reserve at the divider\'s top extreme', () => {
        expect(proPanelDockUserStackMinimum({ layers: true, history: true, color: false, historyReserve: history })).toBe(216 + history + 37 + PRO_PANEL_DOCK_STACK_GAPS_PX);
        expect(proPanelDockUserStackMinimum({ layers: true, history: false, color: true, historyReserve: null })).toBe(216 + 37 + 84 + PRO_PANEL_DOCK_STACK_GAPS_PX);
        expect(proPanelDockUserStackMinimum({ layers: false, history: true, color: false, historyReserve: null })).toBe(37 + 84 + 37 + PRO_PANEL_DOCK_STACK_GAPS_PX);
      });
      it.each([612, 792])('leaves the divider a real range both ways from the default in a %i px dock', height => {
        const stack = proPanelDockStackHeight({ ...open, height, layerCount: 2 })!;
        const percent = clampProPanelDockSplitPercent(stack / (height - 24) * 100);
        expect(stack).toBeGreaterThan(proPanelDockUserStackMinimum({ layers: true, history: true, color: false, historyReserve: history }));
        expect(percent).toBeLessThan(PRO_PANEL_DOCK_MAX_SPLIT_PERCENT);
      });
    });

    it('leaves a divider the person placed alone in every state', () => {
      for (const height of [612, 792]) {
        for (const adjustmentSelected of [false, true]) {
          expect(proPanelDockStackHeight({ ...base, height, adjustmentSelected, userSplit: true })).toBeNull();
        }
      }
    });
  });

  it('loads and persists the sanitized Pro dock split', () => {
    withStorageMock(createStorageMock(() => '57', () => undefined), () => {
      expect(loadProPanelDockSplitPercent()).toBe(57);
    });
    withStorageMock(createStorageMock(() => '999', () => undefined), () => {
      expect(loadProPanelDockSplitPercent()).toBe(PRO_PANEL_DOCK_MAX_SPLIT_PERCENT);
    });

    const writes: string[] = [];
    withStorageMock(createStorageMock(() => null, (_key, value) => writes.push(value)), () => {
      persistProPanelDockSplitPercent(5);
    });
    expect(writes).toEqual([PRO_PANEL_DOCK_MIN_SPLIT_PERCENT.toString()]);
  });
});

describe('adaptive Inspector disclosure preferences', () => {
  it('surfaces Looks by default while keeping other large secondary surfaces collapsed', () => {
    expect(DEFAULT_INSPECTOR_DISCLOSURE_PREFS).toEqual({
      'blend-if': false,
      histogram: false,
      'layer-effects': false,
      'layer-handoff': false,
      looks: true,
      position: false,
      'source-provenance': false,
      'text-handoff': false,
      'text-styles': false,
    });
  });

  it('loads partial saved state with safe defaults, preserves explicit looks: false, and persists a complete record', () => {
    withStorageMock(createStorageMock(() => JSON.stringify({ looks: false, histogram: true, position: 'yes' }), () => undefined), () => {
      expect(loadInspectorDisclosurePrefs()).toEqual({
        ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
        histogram: true,
        looks: false,
      });
    });

    const writes: string[] = [];
    withStorageMock(createStorageMock(() => null, (_key, value) => writes.push(value)), () => {
      persistInspectorDisclosurePrefs({ ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS, position: true });
    });
    expect(JSON.parse(writes[0] ?? '{}')).toEqual({ ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS, position: true });
  });

  it('updates one section without allocating for an unchanged value', () => {
    const next = inspectorDisclosurePrefsWith(DEFAULT_INSPECTOR_DISCLOSURE_PREFS, 'text-styles', true);
    expect(next).not.toBe(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
    expect(next['text-styles']).toBe(true);
    expect(inspectorDisclosurePrefsWith(next, 'text-styles', true)).toBe(next);
  });

  it('clears both auxiliary preference keys during workspace reset integration', () => {
    const removed: string[] = [];
    const storage = createStorageMock(() => null, () => undefined);
    storage.removeItem = (key) => removed.push(key);

    withStorageMock(storage, () => resetPanelDockAuxiliaryPrefs());

    expect(removed).toEqual([
      'gimpshop:proPanelDockSplit',
      'gimpshop:inspectorDisclosure',
      'gimpshop:automationPanelCollapsed',
    ]);
  });
});

describe('Automation panel preferences', () => {
  it('routes focus to the dedicated Agent workspace before any dock event', () => {
    useAgentWorkspaceStore.setState({ focusRequest: 7, open: false });

    dispatchAutomationPanelCommand('focus');

    expect(useAgentWorkspaceStore.getState()).toMatchObject({
      focusRequest: 8,
      open: true,
    });
  });

  it('defaults collapsed and round-trips explicit visibility', () => {
    withStorageMock(createStorageMock(() => null, () => undefined), () => {
      expect(loadAutomationPanelCollapsed()).toBe(true);
    });
    withStorageMock(createStorageMock(() => 'false', () => undefined), () => {
      expect(loadAutomationPanelCollapsed()).toBe(false);
    });

    const writes: Array<{ key: string; value: string }> = [];
    withStorageMock(createStorageMock(
      () => null,
      (key, value) => writes.push({ key, value }),
    ), () => persistAutomationPanelCollapsed(false));

    expect(writes).toEqual([{ key: 'gimpshop:automationPanelCollapsed', value: 'false' }]);
  });

  it('validates cross-surface Automation panel events', () => {
    expect(isAutomationPanelCommandEventDetail({ command: 'focus' })).toBe(true);
    expect(isAutomationPanelCommandEventDetail({ command: 'remove' })).toBe(false);
    expect(isAutomationPanelVisibilityEventDetail({ collapsed: false })).toBe(true);
    expect(isAutomationPanelVisibilityEventDetail({ collapsed: 'no' })).toBe(false);
  });
});

describe('panel dock width storage', () => {
  it('loads a clamped saved panel width and falls back safely', () => {
    withStorageMock(createStorageMock(() => '360', () => undefined), () => {
      expect(loadPanelDockWidth()).toBe(360);
    });
    withStorageMock(createStorageMock(() => '900', () => undefined), () => {
      expect(loadPanelDockWidth()).toBe(PANEL_DOCK_MAX_WIDTH);
    });
    withStorageMock(createStorageMock(() => 'not a number', () => undefined), () => {
      expect(loadPanelDockWidth()).toBe(PANEL_DOCK_DEFAULT_WIDTH);
    });
  });

  it('persists the clamped panel width when storage is available', () => {
    const writes: string[] = [];

    withStorageMock(
      createStorageMock(
        () => null,
        (_key: string, value: string) => {
          writes.push(value);
        },
      ),
      () => persistPanelDockWidth(999),
    );

    expect(writes).toEqual([PANEL_DOCK_MAX_WIDTH.toString()]);
  });
});

describe('panel dock layout storage', () => {
  it('starts a fresh Pro layout with Layers and Inspector open while keeping History and Color reachable', () => {
    expect(DEFAULT_PANEL_DOCK_LAYOUT.collapsedPanels).toMatchObject({
      color: true,
      history: true,
      layers: false,
      properties: false,
    });
  });

  it('loads saved panel visibility and collapse state with defaults for missing panels', () => {
    const stored = {
      collapsedPanels: {
        color: true,
        layers: true,
        navigator: false,
      },
      showPanels: false,
    };

    withStorageMock(createStorageMock(() => JSON.stringify(stored), () => undefined), () => {
      expect(loadPanelDockLayoutPrefs()).toEqual({
        activeEssentialPanel: DEFAULT_ACTIVE_ESSENTIAL_PANEL,
        collapsedPanels: {
          ...DEFAULT_PANEL_DOCK_LAYOUT.collapsedPanels,
          color: true,
          layers: true,
          navigator: false,
        },
        showPanels: false,
      });
    });
  });

  it('falls back to the default layout for malformed saved layout data', () => {
    withStorageMock(createStorageMock(() => '{bad json', () => undefined), () => {
      expect(loadPanelDockLayoutPrefs()).toEqual(DEFAULT_PANEL_DOCK_LAYOUT);
    });
    withStorageMock(createStorageMock(() => JSON.stringify({ collapsedPanels: { layers: 'yes' }, showPanels: 'no' }), () => undefined), () => {
      expect(loadPanelDockLayoutPrefs()).toEqual(DEFAULT_PANEL_DOCK_LAYOUT);
    });
  });

  it('loads a valid active Essentials panel independently from Pro collapse state', () => {
    const stored = {
      activeEssentialPanel: 'color',
      collapsedPanels: {
        color: true,
        history: false,
        layers: false,
        navigator: false,
        channels: false,
        properties: false,
        scopes: false,
        project: true,
      },
      showPanels: true,
    };

    withStorageMock(createStorageMock(() => JSON.stringify(stored), () => undefined), () => {
      expect(loadPanelDockLayoutPrefs()).toEqual(stored);
    });
  });

  it('opens the same panel, now read as "Adjust", from a layout saved before the rename', () => {
    // The stored layout keys panels by id; the reader-facing name changed from "Inspector" to "Adjust" only.
    const savedBeforeRename = {
      activeEssentialPanel: 'properties',
      collapsedPanels: { channels: true, color: true, history: true, layers: true, navigator: true, project: true, properties: false, scopes: true },
      showPanels: true,
    };

    withStorageMock(createStorageMock((key) => key === 'gimpshop:panelDockLayout' ? JSON.stringify(savedBeforeRename) : null, () => undefined), () => {
      const loaded = loadPanelDockLayoutPrefs();
      expect(loaded).toEqual(savedBeforeRename);
      expect(essentialPanelDockPanelLabel(loaded.activeEssentialPanel)).toBe('Adjust');
    });
  });

  it('migrates a legacy single-focused core panel and defaults ambiguous or invalid values safely', () => {
    const legacyFocused = {
      collapsedPanels: {
        color: true,
        history: false,
        layers: true,
        properties: true,
      },
      showPanels: true,
    };

    withStorageMock(createStorageMock(() => JSON.stringify(legacyFocused), () => undefined), () => {
      expect(loadPanelDockLayoutPrefs().activeEssentialPanel).toBe('history');
    });
    withStorageMock(createStorageMock(() => JSON.stringify({
      ...legacyFocused,
      collapsedPanels: { ...legacyFocused.collapsedPanels, layers: false },
    }), () => undefined), () => {
      expect(loadPanelDockLayoutPrefs().activeEssentialPanel).toBe(DEFAULT_ACTIVE_ESSENTIAL_PANEL);
    });
    withStorageMock(createStorageMock(() => JSON.stringify({
      ...legacyFocused,
      activeEssentialPanel: 'scopes',
    }), () => undefined), () => {
      expect(loadPanelDockLayoutPrefs().activeEssentialPanel).toBe(DEFAULT_ACTIVE_ESSENTIAL_PANEL);
    });
  });

  it('persists sanitized panel layout preferences', () => {
    const writes: string[] = [];

    withStorageMock(
      createStorageMock(
        () => null,
        (_key: string, value: string) => {
          writes.push(value);
        },
      ),
      () => persistPanelDockLayoutPrefs({
        activeEssentialPanel: 'properties',
        collapsedPanels: {
          color: true,
          history: false,
          layers: true,
          navigator: false,
          channels: false,
          properties: true,
          scopes: false,
          project: true,
        },
        showPanels: false,
      }),
    );

    expect(JSON.parse(writes[0] ?? '{}')).toEqual({
      activeEssentialPanel: 'properties',
      collapsedPanels: {
        color: true,
        history: false,
        layers: true,
        navigator: false,
        channels: false,
        properties: true,
        scopes: false,
        project: true,
      },
      showPanels: false,
    });
  });
});

describe('panelDockBadgeShowsLabel', () => {
  const input: PanelDockBadgeInput = {
    activeLayerKind: null,
    activeLayerName: null,
    effectCount: 0,
    hasDocument: false,
    historyRedoCount: 0,
    historyUndoCount: 0,
    hiddenLayerCount: 0,
    layerCount: 0,
    recentColorCount: 0,
    savedColorCount: 0,
    styleCount: 0,
    visibleLayerCount: 0,
  };
  const shows = (panel: PanelDockPanelId, overrides: Partial<PanelDockBadgeInput> = {}) =>
    panelDockBadgeShowsLabel(panelDockBadgeMeta(panel, { ...input, ...overrides }));

  it('hides a badge with nothing to say', () => {
    expect(shows('layers')).toBe(false);
    expect(shows('layers', { hasDocument: true })).toBe(false);
    expect(shows('properties', { hasDocument: true })).toBe(false);
    expect(shows('history', { hasDocument: true })).toBe(false);
    expect(shows('color', { hasDocument: true })).toBe(false);
  });

  it('shows a count above zero', () => {
    expect(shows('layers', { hasDocument: true, layerCount: 7, visibleLayerCount: 7 })).toBe(true);
    expect(shows('properties', { activeLayerKind: 'text', activeLayerName: 'Headline', effectCount: 1, hasDocument: true })).toBe(true);
    // A layer kind alone says nothing: the Adjust badge is the adjustment count.
    expect(shows('properties', { activeLayerKind: 'text', activeLayerName: 'Headline', hasDocument: true })).toBe(false);
    expect(shows('history', { historyUndoCount: 1 })).toBe(true);
    expect(shows('history', { historyRedoCount: 1 })).toBe(true);
    expect(shows('color', { savedColorCount: 1 })).toBe(true);
    expect(shows('color', { recentColorCount: 1 }), 'the label counts the palette, so it would read “0 in palette”').toBe(false);
  });
});

describe('panelDockBadgeMeta', () => {
  const baseInput: PanelDockBadgeInput = {
    activeLayerKind: 'raster',
    activeLayerName: 'Retouch',
    effectCount: 2,
    hasDocument: true,
    historyMemoryPercentLabel: '38%',
    historyRedoCount: 1,
    historyUndoCount: 3,
    hiddenLayerCount: 1,
    layerCount: 5,
    navigatorCoverageLabel: '42%',
    recentColorCount: 4,
    savedColorCount: 8,
    styleCount: 1,
    visibleLayerCount: 4,
  };

  it('summarizes layer count and no-document state', () => {
    expect(panelDockBadgeMeta('layers', baseInput)).toEqual({
      ariaLabel: '5 layers in the document; 4 visible layers, 1 hidden layer',
      label: '5',
      tone: 'active',
      tooltip: '5 layers in the document; 4 visible layers, 1 hidden layer',
    });
    expect(panelDockBadgeMeta('layers', { ...baseInput, hasDocument: false, hiddenLayerCount: 0, layerCount: 0, visibleLayerCount: 0 })).toEqual({
      ariaLabel: 'No document open',
      label: '0',
      tone: 'muted',
      tooltip: 'No document open',
    });
  });

  it('summarizes the active layer effect stack', () => {
    expect(panelDockBadgeMeta('properties', baseInput)).toEqual({
      ariaLabel: 'Raster layer Retouch, 2 adjustments and 1 layer style',
      label: '2',
      tone: 'active',
      tooltip: 'Retouch · 2 adjustments and 1 layer style',
    });
    expect(panelDockBadgeMeta('properties', { ...baseInput, activeLayerKind: 'text', styleCount: 0 })).toEqual({
      ariaLabel: 'Text layer Retouch, 2 adjustments',
      label: '2',
      tone: 'active',
      tooltip: 'Retouch · 2 adjustments',
    });
    // The badge is the adjustment count, never the layer kind; at zero it is muted so the header hides it.
    expect(panelDockBadgeMeta('properties', { ...baseInput, activeLayerKind: 'adjustment', styleCount: 0 })).toMatchObject({
      label: '2',
      tone: 'active',
    });
    expect(panelDockBadgeMeta('properties', { ...baseInput, effectCount: 0, styleCount: 0 })).toEqual({
      ariaLabel: 'Raster layer Retouch, 0 adjustments',
      label: '0',
      tone: 'muted',
      tooltip: 'Retouch · 0 adjustments',
    });
    expect(panelDockBadgeShowsLabel({ tone: panelDockBadgeMeta('properties', { ...baseInput, effectCount: 0 }).tone })).toBe(false);
    expect(panelDockBadgeMeta('properties', { ...baseInput, activeLayerKind: null, activeLayerName: null, effectCount: 0, styleCount: 0 })).toEqual({
      ariaLabel: 'No active layer',
      label: '—',
      tone: 'muted',
      tooltip: 'No active layer selected',
    });
  });

  it('summarizes history and color panel counts', () => {
    expect(panelDockBadgeMeta('history', baseInput)).toEqual({
      ariaLabel: '3 undo steps and 1 redo step, history memory 38%',
      label: '3 steps',
      tone: 'active',
      tooltip: '3 undo · 1 redo',
    });
    expect(panelDockBadgeMeta('history', { ...baseInput, historyMemoryPercentLabel: null })).toEqual({
      ariaLabel: '3 undo steps and 1 redo step',
      label: '3 steps',
      tone: 'active',
      tooltip: '3 undo · 1 redo',
    });
    expect(panelDockBadgeMeta('color', baseInput)).toEqual({
      ariaLabel: '8 palette colors and 4 recent colors',
      label: '8 in palette',
      tone: 'active',
      tooltip: '8 palette colors and 4 recent colors',
    });
  });

  it('marks a channel restriction left on, and prints nothing while every channel is in play', () => {
    expect(panelDockBadgeMeta('channels', { ...baseInput, channelSummaryLabel: 'RGB', channelDetailLabel: null })).toEqual({
      ariaLabel: 'Showing every channel', label: 'RGB', tone: 'muted', tooltip: 'Showing every channel',
    });
    expect(panelDockBadgeMeta('channels', { ...baseInput, channelSummaryLabel: 'Red', channelDetailLabel: 'Painting into Red only' })).toEqual({
      ariaLabel: 'Painting into Red only', label: 'Red', tone: 'notice', tooltip: 'Painting into Red only',
    });
  });

  it('summarizes the scopes panel availability', () => {
    expect(panelDockBadgeMeta('scopes', baseInput)).toEqual({
      ariaLabel: 'Waveform, parade and vectorscope',
      label: '—',
      tone: 'muted',
      tooltip: 'Waveform, parade and vectorscope',
    });
    expect(panelDockBadgeMeta('scopes', { ...baseInput, hasDocument: false })).toEqual({
      ariaLabel: 'No document open',
      label: '—',
      tone: 'muted',
      tooltip: 'Open or create a document to read waveform, RGB parade, and vectorscope',
    });
  });

  it('summarizes the navigator panel availability', () => {
    expect(panelDockBadgeMeta('navigator', baseInput)).toEqual({
      ariaLabel: 'Navigate the document from a minimap, visible coverage 42%',
      label: '42%',
      tone: 'neutral',
      tooltip: 'Minimap of the composite; visible coverage 42%; click or drag to recenter the view',
    });
    expect(panelDockBadgeMeta('navigator', { ...baseInput, navigatorCoverageLabel: 'No coverage' })).toEqual({
      ariaLabel: 'Navigate the document from a minimap',
      label: '—',
      tone: 'muted',
      tooltip: 'Minimap of the composite; click or drag to recenter the view',
    });
    expect(panelDockBadgeMeta('navigator', { ...baseInput, hasDocument: false })).toEqual({
      ariaLabel: 'No document open',
      label: '—',
      tone: 'muted',
      tooltip: 'Minimap of the composite; click or drag to recenter the view',
    });
  });
});


describe('whole-row default dock sizing', () => {
  it('rounds down fractional row space without claiming the remainder', () => {
    expect(wholeLayerListHeight(170, 52.5)).toBe(157.5);
    expect(wholeLayerListHeight(157.5, 52.5)).toBe(157.5);
    expect(wholeLayerListHeight(52, 52.5)).toBe(0);
    expect(wholeLayerListHeight(-1, 52.5)).toBe(0);
    expect(wholeLayerListHeight(100, 0)).toBe(0);
    expect(wholeLayerListHeight(Infinity, 53)).toBe(0);
  });

  it('snaps default dock heights to whole rows while reserving Inspector space', () => {
    for (let height = 600; height <= 1000; height += 0.5) {
      const stack = defaultProPanelDockStackHeight(height, 24, 232, 52.5);
      expect((stack - 232) % 52.5).toBe(0);
      expect(stack).toBeGreaterThan(232);
      expect(height - 24 - stack).toBeGreaterThanOrEqual(PRO_PANEL_DOCK_INSPECTOR_FLOOR_PX);
      expect(Math.round(stack / (height - 24) * 100)).toBeLessThanOrEqual(PRO_PANEL_DOCK_MAX_SPLIT_PERCENT);
    }
    expect(defaultProPanelDockStackHeight(400, 24, 208, 52.5)).toBeCloseTo(169.2);
    expect(defaultProPanelDockStackHeight(452, 24, 208, 53)).toBeCloseTo(192.6);
  });

  it('distinguishes a saved default-valued drag from an unsaved default', () => {
    for (const value of ['45', '63', '57']) {
      withStorageMock(createStorageMock(() => value, () => undefined), () => expect(hasSavedProPanelDockSplit()).toBe(true));
    }
    for (const value of [null, '', 'invalid']) {
      withStorageMock(createStorageMock(() => value, () => undefined), () => expect(hasSavedProPanelDockSplit()).toBe(false));
    }
  });
});

it('does not reserve empty layer rows for a short document', () => {
  expect(defaultProPanelDockStackHeight(1000, 24, 208, 53, 1)).toBe(261);
  expect(defaultProPanelDockStackHeight(1000, 24, 208, 53, 30)).toBe(632);
});

describe('panelDockPanelToReveal', () => {
  const ALL_COLLAPSED = {
    layers: true, properties: true, history: true, color: true,
    scopes: true, navigator: true, channels: true, project: true,
  };

  it('names the one Pro panel that just opened', () => {
    expect(panelDockPanelToReveal(ALL_COLLAPSED, { ...ALL_COLLAPSED, channels: false }, 'pro')).toBe('channels');
    expect(panelDockPanelToReveal(
      { ...ALL_COLLAPSED, layers: false },
      { ...ALL_COLLAPSED, navigator: false },
      'pro',
    )).toBe('navigator');
  });

  it('reveals nothing when nothing, or several panels, opened', () => {
    expect(panelDockPanelToReveal(ALL_COLLAPSED, ALL_COLLAPSED, 'pro')).toBeNull();
    expect(panelDockPanelToReveal(ALL_COLLAPSED, { ...ALL_COLLAPSED, scopes: false, channels: false }, 'pro')).toBeNull();
    expect(panelDockPanelToReveal({ ...ALL_COLLAPSED, scopes: false }, ALL_COLLAPSED, 'pro')).toBeNull();
  });

  it('never reveals in Essentials, whose dock is tabs', () => {
    expect(panelDockPanelToReveal(ALL_COLLAPSED, { ...ALL_COLLAPSED, history: false }, 'essentials')).toBeNull();
  });
});

describe('proPanelDockRoom', () => {
  // 1440 x 900 with Layers and Inspector open: the lower group keeps six headers and a control row.
  const lower = (open: readonly ProPanelDockLowerPanelId[], natural: Partial<Record<ProPanelDockLowerPanelId, number>> = {}) =>
    PRO_PANEL_DOCK_LOWER_PANEL_IDS.map(id => ({ id, open: open.includes(id), natural: natural[id] }));
  const shown = (room: ReturnType<typeof proPanelDockRoom>, open: readonly ProPanelDockLowerPanelId[]) => {
    // Height from the group top through the last open panel, collapsed headers between included.
    const kept = open.filter(id => !room!.collapse.includes(id));
    const last = Math.max(...kept.map(id => PRO_PANEL_DOCK_LOWER_PANEL_IDS.indexOf(id)));
    return PRO_PANEL_DOCK_LOWER_PANEL_IDS.slice(0, last + 1)
      .reduce((sum, id) => sum + (kept.includes(id) ? room!.heights[id]! : 37), 0);
  };

  it('leaves the dock alone when nothing was just opened', () => {
    expect(proPanelDockRoom({ groupHeight: 300, stackSlack: 200, panels: lower(['properties', 'channels']), focus: null })).toBeNull();
    expect(proPanelDockRoom({ groupHeight: 300, stackSlack: 200, panels: lower(['properties']), focus: 'channels' })).toBeNull();
  });

  it('gives a panel opened into a full dock its usable height, from the Inspector space first', () => {
    // The Inspector shows 160 px of content, 59 px above its floor; the stack holds 50 px.
    const open = ['properties', 'channels'] as const;
    const room = proPanelDockRoom({ groupHeight: 400, stackSlack: 50, panels: lower(open, { properties: 160 }), focus: 'channels' })!;
    expect(room.heights.channels).toBe(PRO_PANEL_DOCK_USABLE_PX.channels);
    expect(room.collapse).toEqual([]);
    expect(room.fits).toBe(true);
    // The Inspector held the most slack, so it gave first; the stack gave only the rest.
    expect(room.heights.properties).toBe(101);
    expect(room.stackGive).toBe(160 + 3 * 37 + PRO_PANEL_DOCK_USABLE_PX.channels - 400 - (160 - 101));
    expect(shown(room, open)).toBe(400 + room.stackGive);
  });

  it('takes from the Layers stack when it holds the most slack', () => {
    const open = ['properties', 'channels'] as const;
    const room = proPanelDockRoom({ groupHeight: 300, stackSlack: 160, panels: lower(open), focus: 'channels' })!;
    expect(room.heights.channels).toBe(PRO_PANEL_DOCK_USABLE_PX.channels);
    expect(room.stackGive).toBeGreaterThan(0);
    expect(room.stackGive).toBeLessThanOrEqual(160);
    expect(room.fits).toBe(true);
    expect(shown(room, open)).toBe(300 + room.stackGive);
  });

  it('fits three panels without pushing the one just opened out', () => {
    const open = ['properties', 'scopes', 'channels'] as const;
    const room = proPanelDockRoom({ groupHeight: 300, stackSlack: 160, panels: lower(open), focus: 'scopes' })!;
    expect(room.heights.scopes).toBe(PRO_PANEL_DOCK_USABLE_PX.scopes);
    expect(room.collapse).toEqual(['channels']);
    expect(room.heights.channels).toBeUndefined();
    expect(room.heights.properties).toBeGreaterThanOrEqual(101);
    expect(room.fits).toBe(true);
    expect(shown(room, open)).toBe(300 + room.stackGive);
  });

  it('collapses the lowest other panel, never the one just opened or the Inspector', () => {
    const open = ['properties', 'scopes', 'navigator', 'channels'] as const;
    const room = proPanelDockRoom({ groupHeight: 300, stackSlack: 0, panels: lower(open), focus: 'channels' })!;
    expect(room.collapse).toEqual(['navigator', 'scopes']);
    expect(room.heights.channels).toBe(PRO_PANEL_DOCK_USABLE_PX.channels);
    expect(room.heights.properties).toBeDefined();
    expect(room.stackGive).toBe(0);
    // A dock too short for the opened panel alone gives it the whole group, so its own body scrolls.
    const tiny = proPanelDockRoom({ groupHeight: 150, stackSlack: 0, panels: lower(['properties', 'channels']), focus: 'channels' })!;
    expect(tiny.collapse).toEqual([]);
    expect(tiny.heights.channels).toBe(150);
    expect(tiny.fits).toBe(false);
  });

  it('takes History rows only while the opened panel alone is taller than the group', () => {
    const at = (groupHeight: number, historySlack: number) =>
      proPanelDockRoom({ groupHeight, stackSlack: 0, historySlack, panels: lower(['properties', 'navigator']), focus: 'navigator' })!;
    // 1280 x 720 with Layers and History open: the group is 137 px and the whole map needs 197.
    expect(at(137, 80)).toMatchObject({ historyGive: 60, stackGive: 60, fits: false });
    expect(at(137, 80).heights.navigator).toBe(PRO_PANEL_DOCK_USABLE_PX.navigator);
    expect(at(137, 20).heights.navigator).toBe(157);
    expect(at(300, 80).historyGive).toBe(0);
  });

  it('opens a second panel from Window > Panels by collapsing the first, at 1440 x 900 and 1280 x 720', () => {
    // Channels was open and sized; the person then chose Scopes, which sits above it.
    const open = ['properties', 'scopes', 'channels'] as const;
    for (const [groupHeight, stackSlack] of [[400, 0], [300, 160]] as const) {
      const room = proPanelDockRoom({ groupHeight, stackSlack, panels: lower(open), focus: 'scopes' })!;
      expect(room.collapse).toEqual(['channels']);
      expect(room.heights.scopes).toBe(PRO_PANEL_DOCK_USABLE_PX.scopes);
      expect(room.fits).toBe(true);
      expect(shown(room, open)).toBe(groupHeight + room.stackGive);
    }
    // A 720-px window under a divider the person placed: Scopes still opens at its usable height.
    const placed = proPanelDockRoom({ groupHeight: 300, stackSlack: 0, panels: lower(open), focus: 'scopes' })!;
    expect(placed.collapse).toEqual(['channels']);
    expect(placed.heights.scopes).toBe(PRO_PANEL_DOCK_USABLE_PX.scopes);
  });

  it('never leaves an open panel other than the Inspector squeezed to the Inspector floor', () => {
    // Scopes open, then Navigator opened below it: Scopes is collapsed or keeps its usable height.
    const open = ['properties', 'scopes', 'navigator'] as const;
    let checked = 0;
    for (let groupHeight = 250; groupHeight <= 760; groupHeight += 10) {
      for (const stackSlack of [0, 80, 160]) {
        const room = proPanelDockRoom({ groupHeight, stackSlack, panels: lower(open), focus: 'navigator' })!;
        expect(room.heights.navigator).toBeGreaterThanOrEqual(PRO_PANEL_DOCK_USABLE_PX.navigator);
        if (!room.collapse.includes('scopes')) expect(room.heights.scopes).toBeGreaterThanOrEqual(PRO_PANEL_DOCK_USABLE_PX.scopes);
        expect(room.heights.properties).toBeGreaterThanOrEqual(101);
        checked += 1;
      }
    }
    expect(checked).toBe(156);
  });

  it('gives spare height to the Inspector and nothing from the stack when the dock has room', () => {
    const room = proPanelDockRoom({ groupHeight: 700, stackSlack: 160, panels: lower(['properties', 'channels']), focus: 'channels' })!;
    expect(room.stackGive).toBe(0);
    expect(room.heights.channels).toBe(PRO_PANEL_DOCK_USABLE_PX.channels);
    expect(room.heights.properties).toBe(700 - 3 * 37 - PRO_PANEL_DOCK_USABLE_PX.channels);
    // A panel whose content is shorter than its usable height asks only for its content.
    const small = proPanelDockRoom({ groupHeight: 700, stackSlack: 0, panels: lower(['channels'], { channels: 120 }), focus: 'channels' })!;
    expect(small.heights.channels).toBe(700 - 37 * 4);
  });
});
