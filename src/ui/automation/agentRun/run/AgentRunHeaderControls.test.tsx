// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AgentRunHeaderDisclosure,
  AgentRunHeaderRail,
  AgentRunHeaderStatus,
} from '@/ui/automation/agentRun/run/AgentRunHeaderControls';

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
