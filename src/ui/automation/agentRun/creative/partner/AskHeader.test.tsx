import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskHeader, AskHeaderOptions, type AskHeaderOptionsProps, type AskHeaderProps } from './AskHeader';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import { ASK_COPY } from './askCopy';

afterEach(() => { cleanup(); useAgentWorkspaceStore.setState({ sharedRowAvailable: false, askDockExpanded: true }); });

/**
 * R94. jsdom has no layout and evaluates no media query, so what the header can
 * be held to here is where its compaction rules come from — the one shared
 * `ASK_SHORT_CHROME` threshold rather than a private copy of a number, which is
 * exactly the drift that left 1440 × 660 with a scrolling header band and an
 * unpressable Show Editor Panels. The geometry itself is proven at real
 * viewports in `tests/e2e/cp-ui.editor-canary.spec.ts`.
 */
function props(overrides: Partial<AskHeaderProps> = {}): AskHeaderProps {
  return {
    onInput: vi.fn(), onShowEditorPanels: vi.fn(), titleId: 'ask-title', view: creativeAssignmentViewFixtureV1(),
    ...overrides,
  };
}

function optionsProps(overrides: Partial<AskHeaderOptionsProps> = {}): AskHeaderOptionsProps {
  return { activeBody: 'conversation', bodyId: 'ask-body', onBodyChange: vi.fn(), onInput: vi.fn(), view: creativeAssignmentViewFixtureV1(), ...overrides };
}

function header(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-ask-header="true"]');
  expect(element, 'header').not.toBeNull();
  return element!;
}

function secondary(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-ask-header-secondary="true"]');
  expect(element, 'secondary row').not.toBeNull();
  return element!;
}

describe('AskHeader escapes', () => {
  /** The optional close callback must stay separate from the panel toggle. */
  it('renders one escape when no close is supplied, and a distinct one when it is', () => {
    const rendered = render(<AskHeader {...props()} />);

    expect(screen.getAllByRole('button', { name: ASK_COPY.showEditorPanels })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: ASK_COPY.close })).toBeNull();

    const onClose = vi.fn();
    const onShowEditorPanels = vi.fn();
    rendered.rerender(<AskHeader {...props({ onClose, onShowEditorPanels })} />);
    screen.getByRole('button', { name: ASK_COPY.close }).click();
    expect(onClose).toHaveBeenCalledOnce();
    expect(onShowEditorPanels).not.toHaveBeenCalled();
  });
});

describe('AskHeader before a first request', () => {
  it('shows a supplied photo name even before the first request, with scope kept for assistive technology', () => {
    const onShowEditorPanels = vi.fn();
    render(<AskHeader {...props({ simplifiedEmpty: true, sourceLabel: 'Portrait.png', onShowEditorPanels })} />);

    expect(screen.getByRole('heading', { name: ASK_COPY.title }).className).not.toContain('sr-only');
    expect(screen.getByText(ASK_COPY.wholePhoto).className).toContain('sr-only');
    expect(screen.getByLabelText(ASK_COPY.source).className).not.toContain('sr-only');
    expect(screen.queryByRole('navigation', { name: ASK_COPY.bodyNavigation })).toBeNull();
    expect(document.querySelector('[data-ask-header-secondary="true"]')).toBeNull();
    expect(header().querySelectorAll('button')).toHaveLength(1);
    const escape = screen.getByRole('button', { name: ASK_COPY.showEditorPanels });
    // An icon with the same accessible name: no visible words, and the 44 px floor of every Ask control.
    expect(escape.textContent).toBe('');
    expect(escape.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(escape.className).toContain('min-h-11');
    expect(escape.className).toContain('min-w-11');
    escape.click();
    expect(onShowEditorPanels).toHaveBeenCalledOnce();
  });
});

describe('AskHeader task workspace', () => {
  it('uses one compact task row while retaining Ask context for assistive technology', () => {
    const onClose = vi.fn();
    render(<AskHeader {...props({ taskWorkspaceActive: true, onRequestPeek: vi.fn(), onClose, sourceLabel: 'Portrait.png' })} />);

    expect(screen.queryByRole('navigation', { name: ASK_COPY.bodyNavigation })).toBeNull();
    expect(screen.queryByText('Choose How Ask Helps')).toBeNull();
    expect(screen.getByRole('button', { name: ASK_COPY.showEditorPanels })).toBeTruthy();
    expect(screen.getByRole('button', { name: ASK_COPY.viewPhoto })).toBeTruthy();
    expect(screen.getByRole('button', { name: ASK_COPY.close })).toBeTruthy();
    expect(header().getAttribute('data-ask-header-task')).toBe('true');
    expect(header().className).toContain('min-h-11');
    expect(header().className).toContain('py-0');
    expect(screen.getByRole('heading', { name: ASK_COPY.title }).className).toContain('sr-only');
    expect(screen.getByText(ASK_COPY.wholePhoto).className).toContain('sr-only');
    expect(screen.getByLabelText(ASK_COPY.source).className).toContain('sr-only');

    screen.getByRole('button', { name: ASK_COPY.close }).click();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('leaves the full Ask identity intact outside a task workspace, with the switcher and involvement out of the header', () => {
    render(<AskHeader {...props({ sourceLabel: 'Portrait.png' })} />);

    expect(header().getAttribute('data-ask-header-task')).toBeNull();
    expect(screen.getByRole('heading', { name: ASK_COPY.title }).className).not.toContain('sr-only');
    expect(screen.getByText(ASK_COPY.wholePhoto).className).not.toContain('sr-only');
    // UX10 A1: after a first request too, they live in More Options below the box.
    expect(screen.queryByRole('navigation', { name: ASK_COPY.bodyNavigation })).toBeNull();
    expect(document.querySelector('[data-ask-header-secondary="true"]')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});

describe('AskHeader short-viewport compaction', () => {
  it('takes every compaction rule from the shared threshold', () => {
    render(<><AskHeader {...props({ sourceLabel: 'Portrait.png' })} /><AskHeaderOptions {...optionsProps()} /></>);

    expect(header().className).toContain(ASK_SHORT_CHROME.stackGap);
    expect(header().className).toContain(ASK_SHORT_CHROME.padY);
    expect(secondary().className).toContain(ASK_SHORT_CHROME.stackGap);
    expect(screen.getByLabelText(ASK_COPY.source).className).toContain(ASK_SHORT_CHROME.truncateSource);

    // The priority order CP1 §3 states, each band with its own wrapping basis.
    expect(screen.getByRole('navigation', { name: ASK_COPY.bodyNavigation }).className)
      .toContain(ASK_SHORT_CHROME.switcherBasis);
    // The manual-panels escape sits in the identity row, never with the options.
    expect(secondary().contains(screen.getByRole('button', { name: ASK_COPY.showEditorPanels }))).toBe(false);
    expect(secondary().lastElementChild?.className).toContain(ASK_SHORT_CHROME.involvementBasis);
  });

  it('withdraws the involvement meaning line only while involvement is a real choice', () => {
    const view = creativeAssignmentViewFixtureV1();
    const rendered = render(<AskHeaderOptions {...optionsProps({ view })} />);
    expect(new Set(view.involvement.qualified).size).toBeGreaterThan(1);
    expect(secondary().lastElementChild?.className).toContain(ASK_SHORT_CHROME.hideMeaningLine);

    // One qualified mode means the paragraph IS the mode name: hiding it would
    // hide the state itself, so the rule does not apply.
    const single = { ...view, involvement: { ...view.involvement, qualified: ['collaborate'] as const } };
    rendered.rerender(<AskHeaderOptions {...optionsProps({ view: single })} />);
    expect(secondary().lastElementChild?.className).not.toContain(ASK_SHORT_CHROME.hideMeaningLine);
  });
});


describe('Ask selected area label', () => {
  it('names the selected target and restores the ordinary label when it is absent', () => {
    const selectedArea = { getView: () => ({ target: 'selected-area' as const, status: 'available' as const, clipsDraft: false, regionId: null }), accept: vi.fn() };
    const rendered = render(<AskHeader {...props({ selectedArea })} />);
    expect(screen.getByText(ASK_COPY.selectedArea)).toBeTruthy();
    expect(screen.queryByText(ASK_COPY.wholePhoto)).toBeNull();
    rendered.rerender(<AskHeader {...props()} />);
    expect(screen.queryByText(ASK_COPY.selectedArea)).toBeNull();
    expect(screen.getByText(ASK_COPY.wholePhoto)).toBeTruthy();
  });
});


describe('Ask shared-row dock control', () => {
  it('names the current toggle and announces its pressed state only in the shared row', () => {
    useAgentWorkspaceStore.setState({ sharedRowAvailable: true, askDockExpanded: true });
    render(<AskHeader {...props()} />);
    expect(screen.getByRole('button', { name: ASK_COPY.hidePanels }).getAttribute('aria-pressed')).toBe('true');
    act(() => useAgentWorkspaceStore.setState({ askDockExpanded: false }));
    expect(screen.getByRole('button', { name: ASK_COPY.showPanels }).getAttribute('aria-pressed')).toBe('false');
    act(() => useAgentWorkspaceStore.setState({ sharedRowAvailable: false }));
    expect(screen.getByRole('button', { name: ASK_COPY.showEditorPanels }).hasAttribute('aria-pressed')).toBe(false);
  });
});

it('reserves the same identity band before and after the first request', () => {
  const input = props({ simplifiedEmpty: true, sourceLabel: 'Portrait.png' });
  const mounted = render(<AskHeader {...input} />);
  const identity = screen.getByRole('heading', { name: ASK_COPY.title }).parentElement!;
  expect(identity.className).toContain('min-h-[52px]');
  mounted.rerender(<AskHeader {...input} simplifiedEmpty={false} />);
  expect(screen.getByRole('heading', { name: ASK_COPY.title }).parentElement).toBe(identity);
  expect(screen.getByLabelText(ASK_COPY.source).className).toContain('truncate');
  expect(screen.getByText(ASK_COPY.wholePhoto).className).toContain('leading-4');
});
