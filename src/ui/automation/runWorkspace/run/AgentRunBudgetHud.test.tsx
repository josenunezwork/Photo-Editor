// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { AgentRunBudgetHud, burndownBarWidth } from './AgentRunBudgetHud';
import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';
import {
  AGENT_RUN_BURNDOWN_BP_MAX,
  AGENT_RUN_BURNDOWN_KIND_NOTES,
} from '@/lib/automation/agent/run/agentRunBurndown';
import {
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  type AgentRunBudgetV1,
} from '@/lib/automation/agent/agentRunProtocol';
import type { AgentRunTelemetryLiveViewV1 } from '@/lib/automation/agent/run/agentRunTelemetry';

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'matchMedia');
});

function liveView(
  used: Partial<{ mutations: number; turns: number; visuals: number }> = {},
): AgentRunTelemetryLiveViewV1 {
  return {
    version: 'agent-run-telemetry-summary-v1',
    elapsedMs: 65_000,
    provider: {
      requestCount: 1,
      totalLatencyMs: 800,
      maxLatencyMs: 800,
      lastLatencyMs: 800,
      recentLatenciesMs: [800],
    },
    turns: { used: used.turns ?? 1, cap: MAX_AGENT_TURNS },
    mutationAuthority: { used: used.mutations ?? 1, cap: MAX_AGENT_MUTATIONS },
    provenMutations: used.mutations ?? 1,
    visualObservations: {
      used: used.visuals ?? 1,
      cap: MAX_AGENT_VISUAL_OBSERVATIONS,
    },
    providerRequestInFlightMs: null,
  };
}

/** Installs a reduced-motion media query with the given match result. */
function stubReducedMotion(matches: boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? matches : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
    writable: true,
  });
}

function renderHud(
  telemetry: AgentRunTelemetryLiveViewV1 | null,
  budget: AgentRunBudgetV1 = AGENT_RUN_OPERATIONAL_BUDGET,
) {
  return render(
    <AgentRunBudgetHud
      budget={budget}
      readElapsedMs={() => telemetry?.elapsedMs ?? 0}
      telemetry={telemetry}
    />,
  );
}

function fillRect(axisId: string): Element {
  const rect = document.querySelector(`[data-agent-burndown-fill="${axisId}"]`);
  if (rect === null) throw new Error(`no fill rect for ${axisId}`);
  return rect;
}

describe('AgentRunBudgetHud mounting', () => {
  it('renders nothing when there is no live run', () => {
    const { container } = renderHud(null);
    expect(container.firstChild).toBeNull();
    expect(screen.queryByTestId('agent-run-budget-meter')).toBeNull();
  });

  it("keeps the meter row's test id and accessible name", () => {
    renderHud(liveView());
    const meter = screen.getByTestId('agent-run-budget-meter');
    expect(meter.getAttribute('role')).toBe('group');
    expect(screen.getByRole('group', { name: 'Run budget meter' })).toBe(meter);
  });

  it('preserves every count the previous meter row displayed', () => {
    renderHud(liveView());
    const meter = screen.getByTestId('agent-run-budget-meter');
    expect(meter.textContent).toContain('Turn 1/20');
    expect(meter.textContent).toContain('Edits 1/4');
    expect(meter.textContent).toContain('Observations 1/12');
    expect(meter.textContent).toContain('Elapsed 1:05');
  });

  it('shows no cost, price, or token figure', () => {
    renderHud(liveView({ mutations: 4, turns: 8, visuals: 5 }));
    expect(screen.getByTestId('agent-run-budget-meter').textContent).not.toMatch(
      /cost|price|token|quota|\$/i,
    );
  });
});

describe('AgentRunBudgetHud budget-kind grouping', () => {
  it('groups the axes under the ADR 0025 kind each one meters', () => {
    renderHud(liveView());
    const capacity = document.querySelector('[data-agent-burndown-kind="cost"]');
    const authority = document.querySelector(
      '[data-agent-burndown-kind="authority"]',
    );
    expect(capacity?.textContent).toContain('Capacity');
    expect(capacity?.textContent).toContain('Turn 1/20');
    expect(capacity?.textContent).toContain('Observations 1/12');
    expect(capacity?.textContent).not.toContain('Edits');
    expect(authority?.textContent).toContain('Authority');
    expect(authority?.textContent).toContain('Edits 1/4');
    expect(authority?.textContent).not.toContain('Turn ');
  });

  it('says what each kind of spend actually costs, so a count is not an alarm', () => {
    renderHud(liveView());
    expect(
      document.querySelector('[data-agent-burndown-kind="cost"]')?.textContent,
    ).toContain(AGENT_RUN_BURNDOWN_KIND_NOTES.cost);
    expect(
      document.querySelector('[data-agent-burndown-kind="authority"]')
        ?.textContent,
    ).toContain(AGENT_RUN_BURNDOWN_KIND_NOTES.authority);
  });

  it('never elides an axis line or its note', () => {
    renderHud(liveView({ turns: 20 }));
    const meter = screen.getByTestId('agent-run-budget-meter');
    for (const node of meter.querySelectorAll('*')) {
      expect(node.getAttribute('class') ?? '').not.toContain('truncate');
    }
  });
});

describe('AgentRunBudgetHud meter semantics', () => {
  it('exposes one progressbar per axis with truthful value attributes', () => {
    renderHud(liveView({ mutations: 2, turns: 3, visuals: 1 }));
    const meters = screen.getAllByRole('progressbar');
    expect(meters).toHaveLength(3);

    const turns = screen.getByRole('progressbar', { name: 'Turn budget' });
    expect(turns.getAttribute('aria-valuenow')).toBe('3');
    expect(turns.getAttribute('aria-valuemin')).toBe('0');
    expect(turns.getAttribute('aria-valuemax')).toBe(String(AGENT_RUN_OPERATIONAL_BUDGET.maxTurns));
    expect(turns.getAttribute('aria-valuetext')).toBe('3 of 20 turns used — Ample');

    expect(
      screen
        .getByRole('progressbar', { name: 'Edits budget' })
        .getAttribute('aria-valuetext'),
    ).toBe('2 of 4 edits used — Tightening');
    expect(
      screen
        .getByRole('progressbar', { name: 'Observations budget' })
        .getAttribute('aria-valuetext'),
    ).toBe('1 of 12 observations used — Ample');
  });

  it('speaks a zero-cap axis truthfully instead of inventing a denominator', () => {
    renderHud(liveView({ mutations: 0 }), {
      maxTurns: MAX_AGENT_TURNS,
      maxMutations: 0,
      maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
    });
    const edits = screen.getByRole('progressbar', { name: 'Edits budget' });
    expect(edits.getAttribute('aria-valuetext')).toBe(
      '0 of 0 edits used — Exhausted',
    );
    expect(edits.getAttribute('aria-valuemax')).toBe('0');
    expect(screen.getByTestId('agent-run-budget-meter').textContent).toContain(
      'Edits 0/0 Exhausted',
    );
  });

  it('hides the decorative bar from assistive technology', () => {
    renderHud(liveView());
    for (const meter of screen.getAllByRole('progressbar')) {
      const svg = meter.querySelector('svg');
      expect(svg?.getAttribute('aria-hidden')).toBe('true');
    }
  });
});

describe('AgentRunBudgetHud pressure is never colour alone', () => {
  it('adds no pressure word while an axis is ample', () => {
    renderHud(liveView({ turns: 1 }));
    const meter = screen.getByTestId('agent-run-budget-meter');
    expect(meter.textContent).toContain('Turn 1/20');
    expect(meter.textContent).not.toContain('Ample');
    expect(meter.getAttribute('data-agent-burndown-pressure')).toBe('ample');
  });

  it('spells out every tinted level beside the counts', () => {
    for (const [turns, word] of [
      [10, 'Tightening'],
      [15, 'Critical'],
      [20, 'Exhausted'],
    ] as const) {
      renderHud(liveView({ turns }));
      expect(screen.getByTestId('agent-run-budget-meter').textContent).toContain(
        `Turn ${turns}/20 ${word}`,
      );
      cleanup();
    }
  });

  it('tags the row and each axis with its pressure level', () => {
    renderHud(liveView({ mutations: 4, turns: 1, visuals: 1 }));
    expect(
      screen
        .getByTestId('agent-run-budget-meter')
        .getAttribute('data-agent-burndown-pressure'),
    ).toBe('exhausted');
    expect(
      screen
        .getByRole('progressbar', { name: 'Turn budget' })
        .getAttribute('data-agent-burndown-pressure'),
    ).toBe('ample');
    expect(
      screen
        .getByRole('progressbar', { name: 'Edits budget' })
        .getAttribute('data-agent-burndown-pressure'),
    ).toBe('exhausted');
  });

  it('uses a danger token, not a raw colour, once an axis is critical', () => {
    renderHud(liveView({ turns: 15 }));
    expect(fillRect('turns').getAttribute('class')).toContain('fill-danger');
    expect(fillRect('visual-observations').getAttribute('class')).toContain(
      'fill-accent-muted',
    );
  });
});

describe('AgentRunBudgetHud bar geometry', () => {
  it('scales the fill to an integer share of the track', () => {
    expect(burndownBarWidth(0)).toBe(0);
    expect(burndownBarWidth(AGENT_RUN_BURNDOWN_BP_MAX)).toBe(34);
    expect(burndownBarWidth(5_000)).toBe(17);
    for (let bp = 0; bp <= AGENT_RUN_BURNDOWN_BP_MAX; bp += 137) {
      const width = burndownBarWidth(bp);
      expect(Number.isInteger(width)).toBe(true);
      expect(width).toBeGreaterThanOrEqual(0);
      expect(width).toBeLessThanOrEqual(34);
    }
  });

  it('is deterministic for a repeated fraction', () => {
    expect(burndownBarWidth(3_333)).toBe(burndownBarWidth(3_333));
  });

  it('omits the fill rect entirely at zero usage', () => {
    renderHud(liveView({ mutations: 0, turns: 0, visuals: 0 }));
    expect(document.querySelector('[data-agent-burndown-fill="turns"]')).toBeNull();
  });

  it('draws a wider fill for a fuller axis', () => {
    renderHud(liveView({ mutations: 1, turns: 6, visuals: 1 }));
    const turns = Number(fillRect('turns').getAttribute('width'));
    const visuals = Number(fillRect('visual-observations').getAttribute('width'));
    expect(turns).toBeGreaterThan(visuals);
  });
});

describe('AgentRunBudgetHud motion preference', () => {
  it('applies a short transition when motion is not reduced', () => {
    stubReducedMotion(false);
    renderHud(liveView({ turns: 3 }));
    expect(fillRect('turns').getAttribute('class')).toContain(
      'transition-[width]',
    );
  });

  it('applies no transition class under prefers-reduced-motion: reduce', () => {
    stubReducedMotion(true);
    renderHud(liveView({ turns: 3 }));
    const className = fillRect('turns').getAttribute('class') ?? '';
    expect(className).not.toContain('transition');
    expect(className).not.toContain('duration');
  });

  it('subscribes to and unsubscribes from the media query', () => {
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({ addEventListener, matches: false, removeEventListener }),
      writable: true,
    });
    const { unmount } = renderHud(liveView());
    expect(addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    unmount();
    expect(removeEventListener).toHaveBeenCalledWith(
      'change',
      expect.any(Function),
    );
  });

  it('renders without motion detection when matchMedia is unavailable', () => {
    expect(window.matchMedia).toBeUndefined();
    renderHud(liveView({ turns: 3 }));
    expect(fillRect('turns').getAttribute('class')).toContain(
      'transition-[width]',
    );
  });
});

describe('AgentRunBudgetHud announcements', () => {
  /**
   * These three tests used to assert the HUD's own `aria-live` region, which
   * announced `critical` and `exhausted` from `burndown.pressure`.
   *
   * That region is gone (audit F3): budget pressure is now announced once, by
   * the run's narration channel, from the SAME `burndown.pressure`. Two polite
   * regions narrating one fact is the defect, not the feature.
   *
   * The assertion is inverted rather than deleted, because "the HUD must not
   * announce" is now a real requirement with a real failure mode — someone
   * reading the old tests could reasonably reinstate the region believing an
   * announcement was lost. It was not: narration announces a strict superset,
   * mapping `tightening` to `elevated`, a level this region stayed silent for.
   */
  it('has no live region of its own, so budget pressure is announced exactly once', () => {
    for (const turns of [1, 10, 15, 20]) {
      const { container } = renderHud(liveView({ turns }));
      expect(container.querySelector('[aria-live]')).toBeNull();
      cleanup();
    }
  });

  it('still renders the pressure visually at every level', () => {
    // The region's removal must not take the visible signal with it: a sighted
    // user reads pressure here, and only the announcement moved.
    // `ample` deliberately renders no label — the HUD names a pressure only
    // when there is one, so silence at full budget is the design, not a gap.
    expect(renderHud(liveView({ turns: 1 })).container.textContent).not.toContain(
      'Ample',
    );
    cleanup();

    for (const [turns, label] of [
      [10, 'Tightening'],
      [15, 'Critical'],
      [20, 'Exhausted'],
    ] as const) {
      const { container } = renderHud(liveView({ turns }));
      expect(container.textContent).toContain(label);
      cleanup();
    }
  });
});
