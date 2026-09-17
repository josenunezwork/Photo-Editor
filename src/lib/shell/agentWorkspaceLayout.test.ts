// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_WORKSPACE_DEFAULT_WIDTH,
  AGENT_WORKSPACE_MAX_WIDTH,
  AGENT_WORKSPACE_MIN_WIDTH,
  AGENT_WORKSPACE_REGION_IDS,
  AGENT_WORKSPACE_SHORT_MAX_HEIGHT,
  agentWorkspaceRegionLabel,
  agentWorkspaceUsesSheet,
  clampAgentWorkspaceWidth,
  closeAgentWorkspace,
  isAgentWorkspaceRegionId,
  isNarrowAgentWorkspace,
  isShortAgentWorkspace,
  loadAgentWorkspaceLedgerOpen,
  loadAgentWorkspaceWidth,
  openAgentWorkspace,
  persistAgentWorkspaceLedgerOpen,
  persistAgentWorkspaceWidth,
  useAgentWorkspaceStore,
} from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';

beforeEach(() => {
  localStorage.clear();
  useAgentWorkspaceStore.setState({
    askLegacyNavigation: null,
    ledgerHost: null,
    ledgerOpen: false,
    open: false,
    surface: 'legacy',
    editorPanelsVisible: false,
    parkable: false,
    parkRun: null,
    width: AGENT_WORKSPACE_DEFAULT_WIDTH,
  });
});

afterEach(() => {
  localStorage.clear();
});

describe('agent workspace column sizing', () => {
  it('holds the contracted 380 / 460 / 640 range', () => {
    expect(AGENT_WORKSPACE_MIN_WIDTH).toBe(380);
    expect(AGENT_WORKSPACE_DEFAULT_WIDTH).toBe(460);
    expect(AGENT_WORKSPACE_MAX_WIDTH).toBe(640);
  });

  it('clamps to the range and rounds, falling back to the default for non-numbers', () => {
    expect(clampAgentWorkspaceWidth(120)).toBe(380);
    expect(clampAgentWorkspaceWidth(1200)).toBe(640);
    expect(clampAgentWorkspaceWidth(517.4)).toBe(517);
    expect(clampAgentWorkspaceWidth(Number.NaN)).toBe(460);
  });

  it('round-trips a clamped width through storage', () => {
    persistAgentWorkspaceWidth(9000);
    expect(localStorage.getItem('gimpshop:agentWorkspaceWidth')).toBe('640');
    expect(loadAgentWorkspaceWidth()).toBe(640);
  });

  it('returns the default when nothing is stored', () => {
    expect(loadAgentWorkspaceWidth()).toBe(460);
  });

  it('treats the canvas as too small to be a stage at or below 899 px', () => {
    expect(isNarrowAgentWorkspace(899)).toBe(true);
    expect(isNarrowAgentWorkspace(900)).toBe(false);
    expect(isNarrowAgentWorkspace(Number.NaN)).toBe(false);
  });

  /**
   * R72, amended by R94 (2026-09-07). The height half of the same question. It is
   * no longer the number the chrome compacts at — that is
   * `ASK_SHORT_CHROME_MAX_HEIGHT` (800) — but it must stay at or below it: a sheet
   * threshold ABOVE the compaction threshold would hand the chrome the full layout
   * height at a size it had already stopped compacting for. The relationship is
   * asserted from the other side in `AskWorkspaceFrame.test.tsx`.
   */
  it('treats the column as too short to hold header, decision and composer at or below 640 px', () => {
    expect(AGENT_WORKSPACE_SHORT_MAX_HEIGHT).toBe(640);
    expect(isShortAgentWorkspace(640)).toBe(true);
    expect(isShortAgentWorkspace(641)).toBe(false);
    expect(isShortAgentWorkspace(Number.NaN)).toBe(false);
  });

  it('presents as a sheet when either axis fails, and as a column only when both hold', () => {
    // The R72 viewport itself: wide enough for the column, too short for it.
    expect(agentWorkspaceUsesSheet(1440, 500)).toBe(true);
    // Narrow and tall stays the sheet it already was.
    expect(agentWorkspaceUsesSheet(899, 1000)).toBe(true);
    // A short desktop just above the threshold keeps its column and its canvas.
    expect(agentWorkspaceUsesSheet(1440, 700)).toBe(false);
    expect(agentWorkspaceUsesSheet(900, 900)).toBe(false);
  });
});

describe('agent workspace ledger drawer', () => {
  it('stays closed until explicitly opened, and persists that', () => {
    expect(loadAgentWorkspaceLedgerOpen()).toBe(false);
    persistAgentWorkspaceLedgerOpen(true);
    expect(loadAgentWorkspaceLedgerOpen()).toBe(true);
  });

  it('toggles and persists through the store', () => {
    useAgentWorkspaceStore.getState().toggleLedger();
    expect(useAgentWorkspaceStore.getState().ledgerOpen).toBe(true);
    expect(localStorage.getItem('gimpshop:agentWorkspaceLedgerOpen')).toBe('true');

    useAgentWorkspaceStore.getState().toggleLedger();
    expect(useAgentWorkspaceStore.getState().ledgerOpen).toBe(false);
    expect(localStorage.getItem('gimpshop:agentWorkspaceLedgerOpen')).toBe('false');
  });
});

describe('agent workspace park channel', () => {
  it('starts with no parked-run channel: nothing to call and nothing offered', () => {
    expect(useAgentWorkspaceStore.getState().parkRun).toBeNull();
    expect(useAgentWorkspaceStore.getState().parkable).toBe(false);
  });

  it('publishes and clears the park callback and its availability independently', async () => {
    const parkRun = async () => 'parked' as const;
    useAgentWorkspaceStore.getState().setParkRun(parkRun);
    useAgentWorkspaceStore.getState().setParkable(true);
    expect(useAgentWorkspaceStore.getState().parkRun).toBe(parkRun);
    expect(useAgentWorkspaceStore.getState().parkable).toBe(true);
    await expect(useAgentWorkspaceStore.getState().parkRun?.()).resolves.toBe('parked');

    // The workspace's unmount cleanup path: both fall back to inert.
    useAgentWorkspaceStore.getState().setParkRun(null);
    useAgentWorkspaceStore.getState().setParkable(false);
    expect(useAgentWorkspaceStore.getState().parkRun).toBeNull();
    expect(useAgentWorkspaceStore.getState().parkable).toBe(false);
  });
});

describe('agent workspace regions', () => {
  it('names exactly the three stacked regions', () => {
    expect([...AGENT_WORKSPACE_REGION_IDS]).toEqual(['intake', 'stream', 'decision']);
    expect(agentWorkspaceRegionLabel('intake')).toBe('Agent Run');
    expect(agentWorkspaceRegionLabel('stream')).toBe('Watch');
    expect(agentWorkspaceRegionLabel('decision')).toBe('Decide');
  });

  it('recognizes only its own region ids', () => {
    expect(isAgentWorkspaceRegionId('stream')).toBe(true);
    expect(isAgentWorkspaceRegionId('ledger')).toBe(false);
    expect(isAgentWorkspaceRegionId(3)).toBe(false);
  });
});

describe('opening the agent workspace', () => {
  it('restores the manual dock without closing Ask or replacing its presentation channels', () => {
    const parkRun = async () => 'parked' as const;
    useEditorStore.setState({ experienceMode: 'essentials', showPanels: false });
    const store = useAgentWorkspaceStore.getState();
    store.openWorkspace();
    store.setSurface('ask');
    store.setParkRun(parkRun);
    store.showEditorPanels();

    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask', editorPanelsVisible: true, parkRun });
    expect(useEditorStore.getState()).toMatchObject({ experienceMode: 'essentials', showPanels: false });
    const focus = useAgentWorkspaceStore.getState().focusRequest;
    useAgentWorkspaceStore.getState().returnToWorkspace();
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask', editorPanelsVisible: false, parkRun, focusRequest: focus + 1 });
  });

  it('does not collapse the legacy workspace or open a closed workspace through manual-panel presentation', () => {
    useAgentWorkspaceStore.getState().showEditorPanels();
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, editorPanelsVisible: false });
    openAgentWorkspace();
    useAgentWorkspaceStore.getState().showEditorPanels();
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'legacy', editorPanelsVisible: false });
  });

  it('opens without rewriting the experience mode or the panel dock', () => {
    useEditorStore.setState({ experienceMode: 'essentials', showPanels: false });

    openAgentWorkspace();

    // The IMP30 entry-point fix, held as an invariant: the agent workspace is
    // its own surface. Opening it must not move an Essentials user to Pro, and
    // must not reveal a panel dock they had hidden.
    expect(useAgentWorkspaceStore.getState().open).toBe(true);
    expect(useEditorStore.getState().experienceMode).toBe('essentials');
    expect(useEditorStore.getState().showPanels).toBe(false);
  });

  it('bumps the focus request on every open so a second click re-focuses the goal', () => {
    const first = useAgentWorkspaceStore.getState().focusRequest;
    openAgentWorkspace();
    const second = useAgentWorkspaceStore.getState().focusRequest;
    openAgentWorkspace();

    expect(second).toBe(first + 1);
    expect(useAgentWorkspaceStore.getState().focusRequest).toBe(first + 2);
    expect(useAgentWorkspaceStore.getState().open).toBe(true);
  });

  it('selects the legacy recipient only after the mounted Ask host safely exits', () => {
    const exit = vi.fn(() => false);
    useAgentWorkspaceStore.setState({ surface: 'ask', open: true, askLegacyNavigation: exit });
    const focus = useAgentWorkspaceStore.getState().focusRequest;
    // OAS M4 — the one door answers whether it opened, so Ask's own exit can
    // say why it did not. Every other caller ignores the value.
    expect(openAgentWorkspace()).toBe(false);
    expect(exit).toHaveBeenCalledOnce();
    expect(useAgentWorkspaceStore.getState().surface).toBe('ask');
    expect(useAgentWorkspaceStore.getState().focusRequest).toBe(focus);
    exit.mockReturnValue(true);
    expect(openAgentWorkspace()).toBe(true);
    expect(useAgentWorkspaceStore.getState().surface).toBe('legacy');
    expect(useAgentWorkspaceStore.getState().open).toBe(true);
  });

  it('has one door, and no posture behind it', () => {
    /*
     * OAS M4 (ADR 0088, decision 5 of the milestone). There were two doors —
     * this one, which reset `agentRunPosture` to `'reviewed'`, and
     * `openAutopilotWorkspace()`, which set it to `'autopilot'` — and the
     * posture chose between two whole surfaces, so WHICH DOOR a person used
     * decided what they could do. "Focus Automation Panel" silently took one
     * of them away by calling this function, without saying so.
     *
     * The field is gone from the store, so this asserts its absence as a
     * property of the state rather than of any one caller's discipline.
     */
    openAgentWorkspace();
    const state = useAgentWorkspaceStore.getState();
    const keys = Object.keys(state as object);
    expect(keys).not.toContain('agentRunPosture');
    expect(keys).not.toContain('setAgentRunPosture');
    expect(state.open).toBe(true);
    expect(state.surface).toBe('legacy');
  });

  it('closes back to whatever dock was already there', () => {
    useEditorStore.setState({ experienceMode: 'pro', showPanels: true });
    openAgentWorkspace();

    closeAgentWorkspace();

    expect(useAgentWorkspaceStore.getState().open).toBe(false);
    expect(useEditorStore.getState().experienceMode).toBe('pro');
    expect(useEditorStore.getState().showPanels).toBe(true);
  });
});
