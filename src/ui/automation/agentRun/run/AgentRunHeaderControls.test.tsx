// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AgentRunHeaderDisclosure,
  AgentRunHeaderRail,
  AgentRunHeaderStatus,
  AgentRunModeTab,
  AgentRunModeTabList,
} from '@/ui/automation/agentRun/run/AgentRunHeaderControls';
import { AgentRunModeSwitcher } from '@/ui/automation/agentRun/run/AgentRunModeSwitcher';
import { AGENT_RUN_MODE_LEASE_AUTHORITY_COPY } from '@/ui/automation/agentRun/workspace/copy';
import type { AgentExecutionOwner } from '@/ui/automation/agentRun/workspace/types';

import { codeOnly } from '@/test/sourceText';

/*
 * IMP31 item 13 — the agent pre-run header's four control idioms.
 *
 * The defect these components fix was not a broken control; every one of the
 * four worked. It was that they were styled in four unrelated languages, and
 * nothing in the suite could see that. So the assertions here are deliberately
 * about presentation: the type scale, the hit target, and — the rule that was
 * actually violated in the shipped surface — which element a state hue is
 * allowed to land on.
 */
// Read from the project root rather than `import.meta.url`: this file runs in
// the jsdom environment, where `import.meta.url` is an http: URL.
const source = readFileSync(
  resolve(
    process.cwd(),
    'src/ui/automation/agentRun/run/AgentRunHeaderControls.tsx',
  ),
  'utf8',
);

/**
 * The module's code, comments blanked ({@link codeOnly}).
 *
 * The same exclusion `scripts/check-ui-contract.ts` makes: the module's own
 * doc comment quotes the off-scale classes it exists to have removed, and a
 * rule nobody may write about is a rule nobody explains. A comment emits no
 * CSS, so dropping it costs the scan nothing — while a trailing `// text-11px`
 * beside a live class, which the old line filter kept, cost it a false hit.
 */
const styled = codeOnly(source);

afterEach(() => {
  cleanup();
});

describe('agent header control language', () => {
  it('keeps every size on the four-step type scale', () => {
    const sizes = new Set(
      [...styled.matchAll(/text-\[(\d+)px\]/gu)].map((match) => match[1]),
    );
    // `text-[10px]` was the off-scale size the two disclosure buttons and the
    // status readout all used for their second line.
    expect([...sizes].sort()).toEqual(['11', '12']);
  });

  it('keeps every spacing step on the 4 px scale', () => {
    const steps = new Set(
      [...styled.matchAll(/(?:^|[\s"])(?:gap|px|py|mt|p)-(\d+(?:\.\d+)?)/gu)].map(
        (match) => match[1],
      ),
    );
    for (const step of steps) {
      expect(Number(step) % 1, `${step} is a half step`).toBe(0);
    }
  });

  it('never renders a state token as label text', () => {
    // The measured rule from the IMP30 contract: `--accent` and `--danger`
    // clear 3:1 (borders, glyphs, fills) and fail 4.5:1 (text), so a state hue
    // may ride on the dot but never on the words beside it.
    expect(styled).not.toMatch(/text-(?:accent|danger|success|warn)\b/u);
  });
});

describe('AgentRunHeaderStatus', () => {
  it('carries state on the dot and spells the state out in words', () => {
    const { rerender } = render(
      <AgentRunHeaderStatus ariaLabel="Gemini companion connected" tone="ready">
        Gemini Ready
      </AgentRunHeaderStatus>,
    );

    const ready = screen.getByRole('status');
    expect(ready.getAttribute('aria-label')).toBe('Gemini companion connected');
    expect(ready.textContent).toBe('Gemini Ready');
    expect(ready.className).toContain('text-secondary');
    expect(ready.querySelector('span')?.className).toContain('bg-success');

    rerender(
      <AgentRunHeaderStatus
        ariaLabel="Gemini companion unavailable"
        tone="attention"
      >
        Gemini Offline
      </AgentRunHeaderStatus>,
    );
    const offline = screen.getByRole('status');
    expect(offline.querySelector('span')?.className).toContain('bg-warn');
    // The label colour is identical in both states: only the dot and the words
    // change, which is what makes the readout legible without hue perception.
    expect(offline.className).toBe(ready.className);

    rerender(
      <AgentRunHeaderStatus ariaLabel="Checking Gemini companion" tone="checking">
        Checking…
      </AgentRunHeaderStatus>,
    );
    expect(
      screen.getByRole('status').querySelector('span')?.className,
    ).toContain('bg-muted');
  });

  it('is an indicator, not a control', () => {
    render(
      <AgentRunHeaderStatus ariaLabel="Local planner runs on this device" tone="ready">
        On-device
      </AgentRunHeaderStatus>,
    );

    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('status').tagName).toBe('SPAN');
  });
});

describe('AgentRunHeaderDisclosure', () => {
  it('announces itself as a dialog opener and keeps its label a single text node', () => {
    render(
      <AgentRunHeaderDisclosure
        ariaLabel="Explore 22 Capabilities: 18 ready in Agent Run and 6 guided starters"
        detail="18 ready · 6 guided starters"
        expanded={false}
        label="Explore 22 Capabilities"
        onClick={() => undefined}
      />,
    );

    const button = screen.getByRole('button', {
      name: 'Explore 22 Capabilities: 18 ready in Agent Run and 6 guided starters',
    });
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.className).toContain('min-h-11');
    // The workspace test queries this exact string by text.
    expect(screen.getByText('Explore 22 Capabilities').className).toContain(
      'text-[12px]',
    );
    expect(screen.getByText('18 ready · 6 guided starters').className).toContain(
      'text-[11px]',
    );
  });

  it('reports the open dialog through aria-expanded', () => {
    render(
      <AgentRunHeaderDisclosure
        ariaLabel="Agent Operation Policy: 2 of 9 classes tightened"
        detail="2 of 9 tightened"
        expanded
        label="Agent Operation Policy"
        onClick={() => undefined}
      />,
    );

    expect(
      screen.getByRole('button').getAttribute('aria-expanded'),
    ).toBe('true');
  });

  it('identifies an inline disclosure without promising a dialog', () => {
    render(
      <AgentRunHeaderDisclosure
        ariaLabel="Explore Local Planner: 15 edits and 5 plans"
        controls="agent-run-goal-help-disclosure"
        detail="15 single edits · 5 reviewed plans"
        expanded={false}
        label="Explore Local Planner"
        onClick={() => undefined}
        popup={false}
      />,
    );

    const button = screen.getByRole('button', {
      name: 'Explore Local Planner: 15 edits and 5 plans',
    });
    expect(button.hasAttribute('aria-haspopup')).toBe(false);
    expect(button.getAttribute('aria-controls')).toBe(
      'agent-run-goal-help-disclosure',
    );
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('AgentRunModeTab', () => {
  const tabs = (selected: 'gemini' | 'procedure', disabled = false) => (
    <AgentRunModeTabList ariaLabel="Agent automation mode">
      <AgentRunModeTab
        controls="agent-run-gemini-workspace"
        disabled={false}
        id="agent-run-gemini-tab"
        onClick={() => undefined}
        onKeyDown={() => undefined}
        selected={selected === 'gemini'}
      >
        {/* J1: the visible label names the mode, not the vendor; the element
            id `agent-run-gemini-tab` is wire/test identity and stays. */}
        Interactive Run
      </AgentRunModeTab>
      <AgentRunModeTab
        controls="agent-run-procedure-workspace"
        describedBy={disabled ? 'agent-run-mode-lease-reason' : undefined}
        disabled={disabled}
        id="agent-run-procedure-tab"
        onClick={() => undefined}
        onKeyDown={() => undefined}
        selected={selected === 'procedure'}
      >
        Reviewed Procedure
      </AgentRunModeTab>
    </AgentRunModeTabList>
  );

  it('rovings tabindex with the selection and keeps both targets at 44 px', () => {
    render(tabs('gemini'));

    const [gemini, procedure] = screen.getAllByRole('tab');
    expect(gemini?.getAttribute('aria-selected')).toBe('true');
    expect(gemini?.tabIndex).toBe(0);
    expect(procedure?.getAttribute('aria-selected')).toBe('false');
    expect(procedure?.tabIndex).toBe(-1);
    expect(gemini?.className).toContain('min-h-11');
    expect(procedure?.className).toContain('min-h-11');
  });

  it('marks the selection with a fill and a weight, not with a hue', () => {
    render(tabs('procedure'));

    const [gemini] = screen.getAllByRole('tab');
    expect(gemini?.className).toContain('aria-selected:bg-active');
    expect(gemini?.className).toContain('aria-selected:font-medium');
    expect(gemini?.className).toContain('aria-selected:text-primary');
  });

  it('explains a leased-out mode instead of only dimming it', () => {
    render(tabs('gemini', true));

    const procedure = screen.getByRole('tab', { name: 'Reviewed Procedure' });
    expect((procedure as HTMLButtonElement).disabled).toBe(true);
    expect(procedure.getAttribute('aria-describedby')).toBe(
      'agent-run-mode-lease-reason',
    );
  });

  it('names the mode control for assistive technology', () => {
    render(tabs('gemini'));

    expect(
      screen.getByRole('tablist', { name: 'Agent automation mode' }),
    ).toBeTruthy();
  });
});

describe('AgentRunHeaderRail', () => {
  it('puts the indicator on its own row above the controls', () => {
    render(
      <AgentRunHeaderRail
        status={
          <AgentRunHeaderStatus ariaLabel="Local planner runs on this device" tone="ready">
            On-device
          </AgentRunHeaderStatus>
        }
      >
        <AgentRunHeaderDisclosure
          ariaLabel="Explore Local Planner: 9 supported bounded edits and 4 starters"
          detail="4 bounded edits · on-device"
          expanded={false}
          label="Explore Local Planner"
          onClick={() => undefined}
        />
      </AgentRunHeaderRail>,
    );

    const status = screen.getByRole('status');
    const button = screen.getByRole('button');
    expect(status.parentElement).not.toBe(button.parentElement);
    expect(
      status.compareDocumentPosition(button) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // A rail that cannot shrink cannot wrap, and the agent column clips
    // overflow-x: the controls must be free to fall into a stack.
    expect(button.parentElement?.className).toContain('flex-wrap');
    expect(status.parentElement?.className).not.toContain('shrink-0');
  });
});

/*
 * F6-3 — the switcher had no test of its own, and the guard above ("explains a
 * leased-out mode instead of only dimming it") could not catch the defect: it
 * asserts the `aria-describedby` ATTRIBUTE, which jsdom reports on a disabled
 * control whether or not the element it names is readable by anyone. The
 * sentence it named was `sr-only` inside `role="tablist"`, attached solely to a
 * tab that is natively `disabled` with `tabIndex={-1}` — so no sighted operator
 * saw it, and no focus ever reached it to have it read out.
 *
 * These cases assert the two things the attribute cannot: that the sentence is
 * ON SCREEN exactly while a lease is held, and that it is not a non-tab child of
 * the tablist.
 */
describe('AgentRunModeSwitcher lease reason', () => {
  const switcher = (executionOwner: AgentExecutionOwner) => (
    <AgentRunModeSwitcher
      authorityProfile="interactive-s"
      executionOwner={executionOwner}
      geminiTabRef={() => undefined}
      onKeyDown={() => undefined}
      onSelectGemini={() => undefined}
      onSelectProcedure={() => undefined}
      procedureTabRef={() => undefined}
      workspaceMode="gemini"
    />
  );

  it('shows the reason on screen, outside the tablist, while a lease is held', () => {
    render(switcher('gemini'));

    const reason = screen.getByText(AGENT_RUN_MODE_LEASE_AUTHORITY_COPY);
    expect(reason.className).not.toContain('sr-only');
    const tablist = screen.getByRole('tablist', { name: 'Agent automation mode' });
    expect(tablist.contains(reason)).toBe(false);
    // Every child the tablist owns is a tab, which is what the role promises.
    expect(
      Array.from(tablist.children).every(child => child.getAttribute('role') === 'tab'),
    ).toBe(true);
    // The sentence sits directly beneath the control it explains.
    expect(
      tablist.compareDocumentPosition(reason) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // The relationship that shipped is unchanged: the leased-out tab still names it.
    const procedure = screen.getByRole('tab', { name: 'Reviewed Procedure' });
    expect((procedure as HTMLButtonElement).disabled).toBe(true);
    expect(procedure.getAttribute('aria-describedby')).toBe(reason.id);
  });

  it('says nothing when no mode holds the lease', () => {
    render(switcher(null));

    expect(screen.queryByText(AGENT_RUN_MODE_LEASE_AUTHORITY_COPY)).toBeNull();
    for (const tab of screen.getAllByRole('tab')) {
      expect((tab as HTMLButtonElement).disabled).toBe(false);
      expect(tab.getAttribute('aria-describedby')).toBeNull();
    }
  });
});
