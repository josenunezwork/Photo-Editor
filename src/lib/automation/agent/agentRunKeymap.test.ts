// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { SHORTCUTS, TOOL_SHORTCUTS, shortcutPlatform } from '@/lib/keymap';

import {
  AGENT_RUN_KEYMAP_VERSION,
  AGENT_RUN_KEY_BINDINGS_V1,
  AGENT_RUN_KEY_PHASE_ORDER_V1,
  agentRunKeyLabel,
  agentRunKeyPhaseV1,
  agentRunKeySpokenLabel,
  agentRunKeyTargetKind,
  agentRunShortcutGroupsV1,
  agentRunShortcutRowsV1,
  resolveAgentRunKeyAction,
  type AgentRunKeyActionV1,
  type AgentRunKeyContextV1,
  type AgentRunKeyEventV1,
  type AgentRunKeyPlatformV1,
  type AgentRunKeyStageV1,
} from './agentRunKeymap';

const OPEN_CONTEXT: AgentRunKeyContextV1 = Object.freeze({
  canPreparePreview: true,
  canStopRun: true,
  dismissableSheetOpen: true,
  feedbackAvailable: true,
  proposalPending: true,
  stage: 'paused',
  targetKind: 'surface',
});

function context(overrides: Partial<AgentRunKeyContextV1> = {}): AgentRunKeyContextV1 {
  return { ...OPEN_CONTEXT, ...overrides };
}

function event(overrides: Partial<AgentRunKeyEventV1> & { code: string }): AgentRunKeyEventV1 {
  return {
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    repeat: false,
    shiftKey: false,
    ...overrides,
  };
}

/** The chord each action is bound to, expressed for the given platform. */
function chord(
  action: AgentRunKeyActionV1,
  platform: AgentRunKeyPlatformV1,
): AgentRunKeyEventV1 {
  const binding = AGENT_RUN_KEY_BINDINGS_V1.find((entry) => entry.action === action);
  if (!binding) throw new Error('No binding for ' + action);
  return event({
    altKey: binding.alt,
    code: binding.code,
    ctrlKey: binding.mod && platform === 'other',
    metaKey: binding.mod && platform === 'mac',
    shiftKey: binding.shift,
  });
}

function element(html: string): Element {
  const host = document.createElement('div');
  host.innerHTML = html;
  const found = host.firstElementChild;
  if (!found) throw new Error('No element parsed from ' + html);
  return found;
}

describe('agentRunKeymap table', () => {
  it('pins its version', () => {
    expect(AGENT_RUN_KEYMAP_VERSION).toBe('agent-run-keymap-v1');
  });

  it('binds each action exactly once and freezes the table', () => {
    const actions = AGENT_RUN_KEY_BINDINGS_V1.map((binding) => binding.action);
    expect(new Set(actions).size).toBe(actions.length);
    expect(actions).toEqual([
      'approve-proposal',
      'request-revision',
      'open-feedback',
      'prepare-preview',
      'stop-run',
      'open-shortcuts',
      'dismiss',
    ]);
    expect(Object.isFrozen(AGENT_RUN_KEY_BINDINGS_V1)).toBe(true);
    for (const binding of AGENT_RUN_KEY_BINDINGS_V1) {
      expect(Object.isFrozen(binding)).toBe(true);
      expect(binding.description.length).toBeGreaterThan(0);
    }
  });

  it('gives every binding a distinct chord', () => {
    const chords = AGENT_RUN_KEY_BINDINGS_V1.map(
      (binding) => `${binding.code}:${String(binding.mod)}:${String(binding.alt)}:${String(binding.shift)}`,
    );
    expect(new Set(chords).size).toBe(chords.length);
  });

  it('does not shadow an editor shortcut the global keymap advertises', () => {
    // The dock already fences the global editor keymap off, but a shadowed
    // chord would still surprise the operator. Compare display labels on the
    // platform the shortcut table was rendered for.
    const editorChords = new Set<string>([
      ...Object.values(SHORTCUTS),
      ...Object.values(TOOL_SHORTCUTS),
    ]);
    for (const binding of AGENT_RUN_KEY_BINDINGS_V1) {
      expect(editorChords.has(agentRunKeyLabel(binding, 'other'))).toBe(false);
    }
    // The editor's own cheat-sheet key is left alone on purpose.
    expect(SHORTCUTS.keyboardShortcuts).toBe('?');
    expect(
      AGENT_RUN_KEY_BINDINGS_V1.some(
        (binding) => (binding.code as string) === 'Slash',
      ),
    ).toBe(false);
  });
});

describe('agentRunKeyLabel', () => {
  it('renders the primary modifier per platform without reading navigator', () => {
    const approve = AGENT_RUN_KEY_BINDINGS_V1.find(
      (binding) => binding.action === 'approve-proposal',
    );
    if (!approve) throw new Error('missing approve binding');
    expect(agentRunKeyLabel(approve, 'mac')).toBe('⌘↩');
    expect(agentRunKeyLabel(approve, 'other')).toBe('Ctrl+Enter');
  });

  it('renders the alt modifier per platform', () => {
    const revise = AGENT_RUN_KEY_BINDINGS_V1.find(
      (binding) => binding.action === 'request-revision',
    );
    if (!revise) throw new Error('missing revise binding');
    expect(agentRunKeyLabel(revise, 'mac')).toBe('⌥R');
    expect(agentRunKeyLabel(revise, 'other')).toBe('Alt+R');
  });

  it('renders a shift chord per platform', () => {
    const synthetic = { ...AGENT_RUN_KEY_BINDINGS_V1[0], mod: true, shift: true } as const;
    expect(agentRunKeyLabel(synthetic, 'mac')).toBe('⌘⇧↩');
    expect(agentRunKeyLabel(synthetic, 'other')).toBe('Ctrl+Shift+Enter');
  });

  it('accepts the platform the shared editor helper reports', () => {
    const platform: AgentRunKeyPlatformV1 = shortcutPlatform('MacIntel');
    expect(platform).toBe('mac');
    expect(shortcutPlatform('Win32')).toBe('other');
  });
});

describe('agentRunShortcutRowsV1', () => {
  it('derives one row per binding, in table order, frozen', () => {
    const rows = agentRunShortcutRowsV1('other');
    expect(rows).toHaveLength(AGENT_RUN_KEY_BINDINGS_V1.length);
    expect(rows.map((row) => row.action)).toEqual(
      AGENT_RUN_KEY_BINDINGS_V1.map((binding) => binding.action),
    );
    expect(Object.isFrozen(rows)).toBe(true);
    for (const row of rows) expect(Object.isFrozen(row)).toBe(true);
  });

  it('is deterministic for a given platform and platform-sensitive across them', () => {
    expect(agentRunShortcutRowsV1('mac')).toEqual(agentRunShortcutRowsV1('mac'));
    expect(agentRunShortcutRowsV1('mac')).not.toEqual(agentRunShortcutRowsV1('other'));
  });
});

describe('agentRunKeySpokenLabel', () => {
  it('says every modifier by name on each platform', () => {
    const approve = AGENT_RUN_KEY_BINDINGS_V1.find(
      (binding) => binding.action === 'approve-proposal',
    );
    const revise = AGENT_RUN_KEY_BINDINGS_V1.find(
      (binding) => binding.action === 'request-revision',
    );
    if (!approve || !revise) throw new Error('binding table changed');
    expect(agentRunKeySpokenLabel(approve, 'mac')).toBe('Command Return');
    expect(agentRunKeySpokenLabel(approve, 'other')).toBe('Control Return');
    expect(agentRunKeySpokenLabel(revise, 'mac')).toBe('Option R');
    expect(agentRunKeySpokenLabel(revise, 'other')).toBe('Alt R');
  });

  it('never leaves a glyph in the spoken form', () => {
    for (const platform of ['mac', 'other'] as const) {
      for (const binding of AGENT_RUN_KEY_BINDINGS_V1) {
        expect(agentRunKeySpokenLabel(binding, platform)).toMatch(/^[A-Za-z ]+$/);
      }
    }
  });
});

describe('agentRunShortcutGroupsV1', () => {
  const IDLE = Object.freeze({
    canPreparePreview: false,
    canStopRun: false,
    dismissableSheetOpen: false,
    feedbackAvailable: false,
    proposalPending: false,
    stage: 'idle' as AgentRunKeyStageV1,
  });

  it('gives every binding exactly one phase, in run order', () => {
    const groups = agentRunShortcutGroupsV1('other');
    expect(groups.map((group) => group.phase)).toEqual([
      'prepare',
      'in-flight',
      'decision',
      'sheet',
      'anywhere',
    ]);
    expect(groups.map((group) => group.phase)).toEqual([
      ...AGENT_RUN_KEY_PHASE_ORDER_V1,
    ]);
    const actions = groups.flatMap((group) => group.rows.map((row) => row.action));
    expect([...actions].sort()).toEqual(
      AGENT_RUN_KEY_BINDINGS_V1.map((binding) => binding.action).sort(),
    );
    for (const binding of AGENT_RUN_KEY_BINDINGS_V1) {
      expect(AGENT_RUN_KEY_PHASE_ORDER_V1).toContain(agentRunKeyPhaseV1(binding.gate));
    }
  });

  it('claims nothing about availability without a run snapshot', () => {
    for (const group of agentRunShortcutGroupsV1('mac')) {
      for (const row of group.rows) expect(row.available).toBeNull();
    }
  });

  it('marks availability from the same gates the resolver enforces', () => {
    const idle = agentRunShortcutGroupsV1('other', IDLE).flatMap((group) => group.rows);
    expect(idle.filter((row) => row.available).map((row) => row.action)).toEqual([
      'open-shortcuts',
    ]);
    const paused = agentRunShortcutGroupsV1('other', {
      ...IDLE,
      feedbackAvailable: true,
      proposalPending: true,
      stage: 'paused',
    }).flatMap((group) => group.rows);
    expect(paused.filter((row) => row.available).map((row) => row.action)).toEqual([
      'approve-proposal',
      'request-revision',
      'open-feedback',
      'open-shortcuts',
    ]);
    for (const row of paused) {
      expect(row.available).toBe(
        resolveAgentRunKeyAction(
          chord(row.action, 'other'),
          context({
            canPreparePreview: false,
            canStopRun: false,
            dismissableSheetOpen: false,
            feedbackAvailable: true,
            proposalPending: true,
            stage: 'paused',
          }),
          'other',
        ) === row.action,
      );
    }
  });

  it('refuses to advertise a shortcut its stage blocks', () => {
    // The surface flag says a preview may be prepared, but a run is mid-flight.
    const rows = agentRunShortcutGroupsV1('other', {
      ...IDLE,
      canPreparePreview: true,
      stage: 'executing',
    }).flatMap((group) => group.rows);
    expect(rows.find((row) => row.action === 'prepare-preview')?.available).toBe(false);
  });

  it('is deterministic and frozen', () => {
    expect(agentRunShortcutGroupsV1('mac', IDLE)).toEqual(
      agentRunShortcutGroupsV1('mac', IDLE),
    );
    const groups = agentRunShortcutGroupsV1('mac', IDLE);
    expect(Object.isFrozen(groups)).toBe(true);
    for (const group of groups) {
      expect(Object.isFrozen(group)).toBe(true);
      expect(Object.isFrozen(group.rows)).toBe(true);
      for (const row of group.rows) expect(Object.isFrozen(row)).toBe(true);
    }
  });
});

describe('agentRunKeyTargetKind', () => {
  it('classifies each text-entry target kind', () => {
    expect(agentRunKeyTargetKind(element('<input />'))).toBe('text-entry');
    expect(agentRunKeyTargetKind(element('<textarea></textarea>'))).toBe('text-entry');
    expect(agentRunKeyTargetKind(element('<select></select>'))).toBe('text-entry');
    expect(agentRunKeyTargetKind(element('<div contenteditable="true"></div>'))).toBe(
      'text-entry',
    );
  });

  it('classifies an element nested inside a text-entry host', () => {
    const host = element('<div contenteditable="true"><span>inner</span></div>');
    const inner = host.querySelector('span');
    if (!inner) throw new Error('missing nested element');
    expect(agentRunKeyTargetKind(inner)).toBe('text-entry');
  });

  it('classifies dialog-owned targets as modal', () => {
    const dialog = element('<div role="dialog"><button>Close</button></div>');
    const inner = dialog.querySelector('button');
    if (!inner) throw new Error('missing nested button');
    expect(agentRunKeyTargetKind(dialog)).toBe('modal');
    expect(agentRunKeyTargetKind(inner)).toBe('modal');
    expect(agentRunKeyTargetKind(element('<div role="alertdialog"></div>'))).toBe('modal');
    expect(agentRunKeyTargetKind(element('<div aria-modal="true"></div>'))).toBe('modal');
  });

  it('classifies an ordinary surface element as surface', () => {
    expect(agentRunKeyTargetKind(element('<button>Approve</button>'))).toBe('surface');
  });

  it('fails closed for an absent or unclassifiable target', () => {
    expect(agentRunKeyTargetKind(null)).toBe('modal');
    expect(agentRunKeyTargetKind(undefined)).toBe('modal');
    expect(agentRunKeyTargetKind({})).toBe('modal');
  });
});

describe('resolveAgentRunKeyAction happy paths', () => {
  const actions: readonly AgentRunKeyActionV1[] = [
    'approve-proposal',
    'request-revision',
    'open-feedback',
    'prepare-preview',
    'stop-run',
    'open-shortcuts',
    'dismiss',
  ];

  it('resolves every action on mac', () => {
    for (const action of actions) {
      expect(resolveAgentRunKeyAction(chord(action, 'mac'), context(), 'mac')).toBe(action);
    }
  });

  it('resolves every action off mac', () => {
    for (const action of actions) {
      expect(resolveAgentRunKeyAction(chord(action, 'other'), context(), 'other')).toBe(
        action,
      );
    }
  });

  it('is deterministic for identical inputs', () => {
    const chordEvent = chord('approve-proposal', 'mac');
    const snapshot = context();
    expect(resolveAgentRunKeyAction(chordEvent, snapshot, 'mac')).toBe(
      resolveAgentRunKeyAction(chordEvent, snapshot, 'mac'),
    );
  });
});

describe('resolveAgentRunKeyAction boundaries', () => {
  it('refuses every binding while a text-entry target has focus', () => {
    for (const binding of AGENT_RUN_KEY_BINDINGS_V1) {
      expect(
        resolveAgentRunKeyAction(
          chord(binding.action, 'mac'),
          context({ targetKind: 'text-entry' }),
          'mac',
        ),
      ).toBeNull();
    }
  });

  it('refuses every binding while a modal owns focus', () => {
    for (const binding of AGENT_RUN_KEY_BINDINGS_V1) {
      expect(
        resolveAgentRunKeyAction(
          chord(binding.action, 'mac'),
          context({ targetKind: 'modal' }),
          'mac',
        ),
      ).toBeNull();
    }
  });

  it('refuses each concrete text-entry target kind end to end', () => {
    const targets = [
      element('<input />'),
      element('<textarea></textarea>'),
      element('<select></select>'),
      element('<div contenteditable="true"></div>'),
      element('<div contenteditable="true"><span></span></div>').querySelector('span'),
    ];
    for (const target of targets) {
      expect(
        resolveAgentRunKeyAction(
          chord('approve-proposal', 'mac'),
          context({ targetKind: agentRunKeyTargetKind(target) }),
          'mac',
        ),
      ).toBeNull();
    }
  });

  it('refuses while an IME composition is in progress', () => {
    expect(
      resolveAgentRunKeyAction(
        { ...chord('open-shortcuts', 'mac'), isComposing: true },
        context(),
        'mac',
      ),
    ).toBeNull();
  });

  it('refuses an auto-repeated keystroke', () => {
    expect(
      resolveAgentRunKeyAction(
        { ...chord('approve-proposal', 'mac'), repeat: true },
        context(),
        'mac',
      ),
    ).toBeNull();
  });

  it('refuses an unknown run stage', () => {
    expect(
      resolveAgentRunKeyAction(
        chord('open-shortcuts', 'mac'),
        context({ stage: 'teleported' as unknown as AgentRunKeyStageV1 }),
        'mac',
      ),
    ).toBeNull();
  });

  it('refuses an unbound code', () => {
    expect(resolveAgentRunKeyAction(event({ code: 'KeyZ' }), context(), 'mac')).toBeNull();
  });
});

describe('resolveAgentRunKeyAction modifier exactness', () => {
  it('refuses an extra shift on an otherwise-matching chord', () => {
    expect(
      resolveAgentRunKeyAction(
        { ...chord('request-revision', 'mac'), shiftKey: true },
        context(),
        'mac',
      ),
    ).toBeNull();
  });

  it('refuses a missing modifier', () => {
    expect(
      resolveAgentRunKeyAction({ ...chord('request-revision', 'mac'), altKey: false }, context(), 'mac'),
    ).toBeNull();
    expect(
      resolveAgentRunKeyAction({ ...chord('approve-proposal', 'mac'), metaKey: false }, context(), 'mac'),
    ).toBeNull();
  });

  it('refuses the non-primary command modifier on each platform', () => {
    expect(
      resolveAgentRunKeyAction(
        { ...chord('approve-proposal', 'mac'), ctrlKey: true },
        context(),
        'mac',
      ),
    ).toBeNull();
    expect(
      resolveAgentRunKeyAction(
        { ...chord('approve-proposal', 'other'), metaKey: true },
        context(),
        'other',
      ),
    ).toBeNull();
  });

  it('refuses a mac chord evaluated off mac and the reverse', () => {
    expect(
      resolveAgentRunKeyAction(chord('approve-proposal', 'mac'), context(), 'other'),
    ).toBeNull();
    expect(
      resolveAgentRunKeyAction(chord('approve-proposal', 'other'), context(), 'mac'),
    ).toBeNull();
  });

  it('refuses a bare Escape variant carrying a modifier', () => {
    expect(
      resolveAgentRunKeyAction({ ...chord('dismiss', 'mac'), altKey: true }, context(), 'mac'),
    ).toBeNull();
  });
});

describe('resolveAgentRunKeyAction gates', () => {
  it('refuses the review verbs with no pending proposal', () => {
    const closed = context({ proposalPending: false });
    for (const action of ['approve-proposal', 'request-revision', 'open-feedback'] as const) {
      expect(resolveAgentRunKeyAction(chord(action, 'mac'), closed, 'mac')).toBeNull();
    }
  });

  it('refuses feedback focus when the field is not mounted', () => {
    expect(
      resolveAgentRunKeyAction(
        chord('open-feedback', 'mac'),
        context({ feedbackAvailable: false }),
        'mac',
      ),
    ).toBeNull();
  });

  it('refuses stop when no run is in flight, so it can never reach Clear', () => {
    expect(
      resolveAgentRunKeyAction(chord('stop-run', 'mac'), context({ canStopRun: false }), 'mac'),
    ).toBeNull();
  });

  it('refuses dismiss when no dismissable sheet is open', () => {
    expect(
      resolveAgentRunKeyAction(
        chord('dismiss', 'mac'),
        context({ dismissableSheetOpen: false }),
        'mac',
      ),
    ).toBeNull();
  });

  it('refuses prepare when the surface reports it cannot prepare', () => {
    expect(
      resolveAgentRunKeyAction(
        chord('prepare-preview', 'mac'),
        context({ canPreparePreview: false }),
        'mac',
      ),
    ).toBeNull();
  });

  it('refuses prepare in each blocking stage even when the caller says it can', () => {
    for (const stage of ['preparing-preview', 'requesting', 'executing'] as const) {
      expect(
        resolveAgentRunKeyAction(chord('prepare-preview', 'mac'), context({ stage }), 'mac'),
      ).toBeNull();
    }
  });

  it('allows prepare in every non-blocking stage', () => {
    for (const stage of [
      'idle',
      'awaiting-consent',
      'paused',
      'finished',
      'stopped',
    ] as const) {
      expect(
        resolveAgentRunKeyAction(chord('prepare-preview', 'mac'), context({ stage }), 'mac'),
      ).toBe('prepare-preview');
    }
  });

  it('keeps the cheat sheet live in every stage and with nothing pending', () => {
    for (const stage of [
      'idle',
      'preparing-preview',
      'awaiting-consent',
      'requesting',
      'executing',
      'paused',
      'finished',
      'stopped',
    ] as const) {
      expect(
        resolveAgentRunKeyAction(
          chord('open-shortcuts', 'mac'),
          context({
            canPreparePreview: false,
            canStopRun: false,
            dismissableSheetOpen: false,
            feedbackAvailable: false,
            proposalPending: false,
            stage,
          }),
          'mac',
        ),
      ).toBe('open-shortcuts');
    }
  });
});
