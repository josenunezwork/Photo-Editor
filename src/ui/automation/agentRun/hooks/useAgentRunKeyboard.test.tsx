// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createPortal } from 'react-dom';

import {
  useAgentRunKeyboard,
  type AgentRunKeyboardHandlersV1,
  type AgentRunKeyboardStateV1,
} from './useAgentRunKeyboard';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const OPEN_STATE: AgentRunKeyboardStateV1 = Object.freeze({
  canPreparePreview: true,
  canStopRun: true,
  dismissableSheetOpen: true,
  feedbackAvailable: true,
  preparePrimary: true,
  proposalPending: true,
  stage: 'paused',
});

function handlerSpies(): AgentRunKeyboardHandlersV1 & {
  readonly calls: () => readonly string[];
} {
  const calls: string[] = [];
  return {
    calls: () => calls,
    onApproveProposal: () => calls.push('approve'),
    onDismissSheet: () => calls.push('dismiss'),
    onOpenFeedback: () => calls.push('feedback'),
    onPreparePreview: () => calls.push('prepare'),
    onRequestRevision: () => calls.push('revise'),
    onStopRun: () => calls.push('stop'),
  };
}

function Harness({
  handlers,
  state = OPEN_STATE,
}: {
  readonly handlers: AgentRunKeyboardHandlersV1;
  readonly state?: AgentRunKeyboardStateV1;
}) {
  const keyboard = useAgentRunKeyboard(state, handlers);
  return (
    <section
      aria-label="Interactive Agent Run"
      data-automation-workspace-host="true"
      onKeyDown={keyboard.onKeyDown}
    >
      <button data-testid="surface" type="button">
        Approve
      </button>
      <input data-testid="goal" />
      <textarea data-testid="feedback" />
      <select data-testid="picker">
        <option>one</option>
      </select>
      <div contentEditable data-testid="rich" suppressContentEditableWarning>
        <span data-testid="rich-inner">rich</span>
      </div>
      <span data-testid="sheet-state">
        {keyboard.shortcutsOpen ? 'open' : 'closed'}
      </span>
      {createPortal(
        <div data-testid="portal-dialog" role="dialog">
          <button data-testid="portal-button" type="button">
            Close
          </button>
        </div>,
        document.body,
      )}
    </section>
  );
}

/** Alt chords are keyed on `code`; macOS rewrites `key` to a composed glyph. */
const REVISE_CHORD = { altKey: true, code: 'KeyR', key: '®' };
const APPROVE_CHORD = { code: 'Enter', key: 'Enter', metaKey: true };

beforeEach(() => {
  vi.stubGlobal('navigator', { ...navigator, platform: 'MacIntel' });
});

describe('useAgentRunKeyboard', () => {
  it('runs each bound action from the surface', () => {
    const handlers = handlerSpies();
    render(<Harness handlers={handlers} />);
    const surface = screen.getByTestId('surface');
    fireEvent.keyDown(surface, APPROVE_CHORD);
    fireEvent.keyDown(surface, REVISE_CHORD);
    fireEvent.keyDown(surface, { altKey: true, code: 'KeyF', key: 'ƒ' });
    fireEvent.keyDown(surface, { altKey: true, code: 'KeyP', key: 'π' });
    fireEvent.keyDown(surface, { altKey: true, code: 'KeyS', key: 'ß' });
    fireEvent.keyDown(surface, { code: 'Escape', key: 'Escape' });
    expect(handlers.calls()).toEqual([
      'approve',
      'revise',
      'feedback',
      'prepare',
      'stop',
      'dismiss',
    ]);
  });

  // IMP35 (ux lens #2): the chord performs the current primary action.
  it('routes Cmd+Enter to prepare when no proposal is pending and prepare is the next step', () => {
    const handlers = handlerSpies();
    render(
      <Harness
        handlers={handlers}
        state={{
          ...OPEN_STATE,
          proposalPending: false,
          feedbackAvailable: false,
          stage: 'idle',
        }}
      />,
    );
    fireEvent.keyDown(screen.getByTestId('surface'), APPROVE_CHORD);
    expect(handlers.calls()).toEqual(['prepare']);
  });

  it('keeps Cmd+Enter dead once a preview exists and nothing is pending', () => {
    const handlers = handlerSpies();
    render(
      <Harness
        handlers={handlers}
        state={{
          ...OPEN_STATE,
          preparePrimary: false,
          proposalPending: false,
          feedbackAvailable: false,
          stage: 'awaiting-consent',
        }}
      />,
    );
    fireEvent.keyDown(screen.getByTestId('surface'), APPROVE_CHORD);
    expect(handlers.calls()).toEqual([]);
  });

  it('opens the cheat sheet without touching any run handler', () => {
    const handlers = handlerSpies();
    render(<Harness handlers={handlers} />);
    expect(screen.getByTestId('sheet-state').textContent).toBe('closed');
    fireEvent.keyDown(screen.getByTestId('surface'), {
      altKey: true,
      code: 'KeyK',
      key: '˚',
    });
    expect(screen.getByTestId('sheet-state').textContent).toBe('open');
    expect(handlers.calls()).toEqual([]);
  });

  it('fires nothing while an input, textarea, or select has focus', () => {
    const handlers = handlerSpies();
    render(<Harness handlers={handlers} />);
    for (const id of ['goal', 'feedback', 'picker']) {
      fireEvent.keyDown(screen.getByTestId(id), APPROVE_CHORD);
      fireEvent.keyDown(screen.getByTestId(id), REVISE_CHORD);
    }
    expect(handlers.calls()).toEqual([]);
  });

  it('fires nothing inside a contenteditable host or its descendants', () => {
    const handlers = handlerSpies();
    render(<Harness handlers={handlers} />);
    fireEvent.keyDown(screen.getByTestId('rich'), REVISE_CHORD);
    fireEvent.keyDown(screen.getByTestId('rich-inner'), REVISE_CHORD);
    expect(handlers.calls()).toEqual([]);
  });

  it('fires nothing for a portaled dialog target that bubbles through the React tree', () => {
    const handlers = handlerSpies();
    render(<Harness handlers={handlers} />);
    // React portals bubble to the React parent, so this event really does reach
    // the surface handler; the resolver is what refuses it.
    fireEvent.keyDown(screen.getByTestId('portal-button'), APPROVE_CHORD);
    fireEvent.keyDown(screen.getByTestId('portal-dialog'), {
      code: 'Escape',
      key: 'Escape',
    });
    expect(handlers.calls()).toEqual([]);
  });

  it('fires nothing while an IME composition is in progress', () => {
    const handlers = handlerSpies();
    render(<Harness handlers={handlers} />);
    fireEvent.keyDown(screen.getByTestId('surface'), {
      ...REVISE_CHORD,
      isComposing: true,
    });
    expect(handlers.calls()).toEqual([]);
  });

  it('fires nothing on an auto-repeated keystroke', () => {
    const handlers = handlerSpies();
    render(<Harness handlers={handlers} />);
    fireEvent.keyDown(screen.getByTestId('surface'), {
      ...APPROVE_CHORD,
      repeat: true,
    });
    expect(handlers.calls()).toEqual([]);
  });

  it('fires nothing when every gate is closed', () => {
    const handlers = handlerSpies();
    render(
      <Harness
        handlers={handlers}
        state={{
          canPreparePreview: false,
          canStopRun: false,
          dismissableSheetOpen: false,
          feedbackAvailable: false,
          preparePrimary: false,
          proposalPending: false,
          stage: 'idle',
        }}
      />,
    );
    const surface = screen.getByTestId('surface');
    fireEvent.keyDown(surface, APPROVE_CHORD);
    fireEvent.keyDown(surface, REVISE_CHORD);
    fireEvent.keyDown(surface, { altKey: true, code: 'KeyS', key: 'ß' });
    fireEvent.keyDown(surface, { altKey: true, code: 'KeyP', key: 'π' });
    fireEvent.keyDown(surface, { code: 'Escape', key: 'Escape' });
    expect(handlers.calls()).toEqual([]);
  });

  it('prevents the default only for a keystroke it actually claims', () => {
    const handlers = handlerSpies();
    render(<Harness handlers={handlers} />);
    const surface = screen.getByTestId('surface');
    expect(fireEvent.keyDown(surface, REVISE_CHORD)).toBe(false);
    // Unclaimed: the browser keeps its normal behaviour.
    expect(fireEvent.keyDown(surface, { code: 'KeyZ', key: 'z' })).toBe(true);
    expect(
      fireEvent.keyDown(screen.getByTestId('goal'), REVISE_CHORD),
    ).toBe(true);
  });

  it("publishes the cheat sheet's groups in the order of a run", () => {
    const handlers = handlerSpies();
    function GroupProbe({ state }: { readonly state: AgentRunKeyboardStateV1 }) {
      const keyboard = useAgentRunKeyboard(state, handlers);
      return (
        <span data-testid="phases">
          {keyboard.shortcutGroups.map((group) => group.phase).join(',')}
        </span>
      );
    }
    render(<GroupProbe state={OPEN_STATE} />);
    expect(screen.getByTestId('phases').textContent).toBe(
      'prepare,in-flight,decision,sheet,anywhere',
    );
  });

  it('marks each documented shortcut with whether this state can run it', () => {
    const handlers = handlerSpies();
    function AvailabilityProbe({
      state,
    }: {
      readonly state: AgentRunKeyboardStateV1;
    }) {
      const keyboard = useAgentRunKeyboard(state, handlers);
      return (
        <span data-testid="available">
          {keyboard.shortcutGroups
            .flatMap((group) => group.rows)
            .filter((row) => row.available)
            .map((row) => row.action)
            .join(',')}
        </span>
      );
    }
    const view = render(<AvailabilityProbe state={OPEN_STATE} />);
    expect(screen.getByTestId('available').textContent).toBe(
      'prepare-preview,stop-run,approve-proposal,request-revision,open-feedback,dismiss,open-shortcuts',
    );
    // An idle surface can still open the sheet, and nothing else.
    view.rerender(
      <AvailabilityProbe
        state={{
          canPreparePreview: false,
          canStopRun: false,
          dismissableSheetOpen: false,
          feedbackAvailable: false,
          preparePrimary: false,
          proposalPending: false,
          stage: 'idle',
        }}
      />,
    );
    expect(screen.getByTestId('available').textContent).toBe('open-shortcuts');
  });

  it('agrees with the resolver about a gate the surface flag alone would open', () => {
    // `canPreparePreview` is true but the run is mid-flight, so the shortcut
    // refuses; the sheet must not advertise it as usable.
    const handlers = handlerSpies();
    const state: AgentRunKeyboardStateV1 = {
      ...OPEN_STATE,
      stage: 'executing',
    };
    function Probe() {
      const keyboard = useAgentRunKeyboard(state, handlers);
      return (
        <section onKeyDown={keyboard.onKeyDown}>
          <button data-testid="surface" type="button">
            Approve
          </button>
          <span data-testid="prepare">
            {String(
              keyboard.shortcutGroups
                .flatMap((group) => group.rows)
                .find((row) => row.action === 'prepare-preview')?.available,
            )}
          </span>
        </section>
      );
    }
    render(<Probe />);
    expect(screen.getByTestId('prepare').textContent).toBe('false');
    fireEvent.keyDown(screen.getByTestId('surface'), {
      altKey: true,
      code: 'KeyP',
      key: 'π',
    });
    expect(handlers.calls()).toEqual([]);
  });

  it('reports the mac platform from the shared editor helper', () => {
    const handlers = handlerSpies();
    function PlatformProbe() {
      const keyboard = useAgentRunKeyboard(OPEN_STATE, handlers);
      return <span data-testid="platform">{keyboard.platform}</span>;
    }
    render(<PlatformProbe />);
    expect(screen.getByTestId('platform').textContent).toBe('mac');
  });

  it('matches the Control chord instead of Meta off mac', () => {
    vi.stubGlobal('navigator', { ...navigator, platform: 'Win32' });
    const handlers = handlerSpies();
    render(<Harness handlers={handlers} />);
    const surface = screen.getByTestId('surface');
    fireEvent.keyDown(surface, { code: 'Enter', key: 'Enter', metaKey: true });
    expect(handlers.calls()).toEqual([]);
    fireEvent.keyDown(surface, { code: 'Enter', ctrlKey: true, key: 'Enter' });
    expect(handlers.calls()).toEqual(['approve']);
  });
});

/** A harness that also attaches the release half and can toggle the gate. */
function HoldHarness({
  handlers,
  runCheckpointComparisonAvailable = true,
}: {
  readonly handlers: AgentRunKeyboardHandlersV1;
  readonly runCheckpointComparisonAvailable?: boolean;
}) {
  const keyboard = useAgentRunKeyboard(
    { ...OPEN_STATE, runCheckpointComparisonAvailable },
    handlers,
  );
  return (
    <section
      aria-label="Interactive Agent Run"
      data-automation-workspace-host="true"
      onKeyDown={keyboard.onKeyDown}
      onKeyUp={keyboard.onKeyUp}
    >
      <button data-testid="surface" type="button">Approve</button>
      <input data-testid="goal" />
    </section>
  );
}

describe('CR4 — holding Backslash inside Agent Run', () => {
  const HOLD = { code: 'Backslash', key: '\\' };

  function holdSpies() {
    const calls: string[] = [];
    return {
      ...handlerSpies(),
      calls: () => calls,
      onCompareRunCheckpoint: () => calls.push('compare'),
      onReleaseRunCheckpoint: () => calls.push('release'),
    };
  }

  it('shows on keydown and restores on keyup', () => {
    const handlers = holdSpies();
    render(<HoldHarness handlers={handlers} />);
    const surface = screen.getByTestId('surface');
    fireEvent.keyDown(surface, HOLD);
    fireEvent.keyUp(surface, HOLD);
    expect(handlers.calls()).toEqual(['compare', 'release']);
  });

  it('shows once for a held key', () => {
    const handlers = holdSpies();
    render(<HoldHarness handlers={handlers} />);
    const surface = screen.getByTestId('surface');
    fireEvent.keyDown(surface, HOLD);
    fireEvent.keyDown(surface, { ...HOLD, repeat: true });
    fireEvent.keyDown(surface, { ...HOLD, repeat: true });
    expect(handlers.calls()).toEqual(['compare']);
  });

  it('does not show while no checkpoint can be shown', () => {
    const handlers = holdSpies();
    render(<HoldHarness handlers={handlers} runCheckpointComparisonAvailable={false} />);
    fireEvent.keyDown(screen.getByTestId('surface'), HOLD);
    expect(handlers.calls()).toEqual([]);
  });

  it('never starts a hold from a text field', () => {
    const handlers = holdSpies();
    render(<HoldHarness handlers={handlers} />);
    fireEvent.keyDown(screen.getByTestId('goal'), HOLD);
    fireEvent.keyUp(screen.getByTestId('goal'), HOLD);
    expect(handlers.calls()).toEqual([]);
  });

  it('restores when the window loses focus mid-hold, because the keyup never comes', () => {
    const handlers = holdSpies();
    render(<HoldHarness handlers={handlers} />);
    fireEvent.keyDown(screen.getByTestId('surface'), HOLD);
    fireEvent.blur(window);
    expect(handlers.calls()).toEqual(['compare', 'release']);
    // The safety net is idempotent: a late keyup must not double-release.
    fireEvent.keyUp(screen.getByTestId('surface'), HOLD);
    expect(handlers.calls()).toEqual(['compare', 'release']);
  });

  it('restores when the tab is hidden mid-hold, and on unmount', () => {
    const hidden = holdSpies();
    const view = render(<HoldHarness handlers={hidden} />);
    fireEvent.keyDown(screen.getByTestId('surface'), HOLD);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    fireEvent(document, new Event('visibilitychange'));
    expect(hidden.calls()).toEqual(['compare', 'release']);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    view.unmount();

    const unmounted = holdSpies();
    const second = render(<HoldHarness handlers={unmounted} />);
    fireEvent.keyDown(screen.getByTestId('surface'), HOLD);
    second.unmount();
    expect(unmounted.calls()).toEqual(['compare', 'release']);
  });
});
