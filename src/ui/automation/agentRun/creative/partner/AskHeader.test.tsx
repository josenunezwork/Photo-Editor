import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskHeader, AskHeaderOptions, type AskHeaderOptionsProps, type AskHeaderProps } from './AskHeader';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import { ASK_COPY } from './askCopy';
import { ASK_SET_HEADER_COPY } from './askSetCopy';
import { ASK_AREA_COPY } from './area/askAreaCopy';
import { resetAskAreaState } from './area/askAreaState';
import { useEditorStore } from '@/state/editorStore';

afterEach(() => { cleanup(); useAgentWorkspaceStore.setState({ sharedRowAvailable: false, askDockExpanded: true }); });

/**
 * jsdom has no layout and evaluates no media queries. This test checks that the
 * header uses the shared `ASK_SHORT_CHROME` threshold, since a separate threshold
 * can leave Show Editor Panels under overlapping chrome.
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
  it('reads just "Ask": a supplied photo name and the scope are kept for assistive technology only', () => {
    const onShowEditorPanels = vi.fn();
    render(<AskHeader {...props({ simplifiedEmpty: true, sourceLabel: 'Portrait.png', onShowEditorPanels })} />);

    expect(screen.getByRole('heading', { name: ASK_COPY.title }).className).not.toContain('sr-only');
    expect(screen.getByText(ASK_COPY.wholePhoto).className).toContain('sr-only');
    expect(screen.getByLabelText(ASK_COPY.source).className).toBe('sr-only');
    expect(screen.queryByRole('navigation', { name: ASK_COPY.bodyNavigation })).toBeNull();
    expect(document.querySelector('[data-ask-header-secondary="true"]')).toBeNull();
    expect(header().querySelectorAll('button')).toHaveLength(1);
    const escape = screen.getByRole('button', { name: ASK_COPY.showEditorPanels });
    // An icon with the same accessible name and no visible words.
    expect(escape.textContent).toBe('');
    expect(escape.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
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
    // No scope label beside the title: the photo's name and the scope sentence stay for assistive technology.
    expect(screen.getByLabelText(ASK_COPY.source).className).toBe('sr-only');
    expect(screen.getByText(ASK_COPY.wholePhoto).className).toContain('sr-only');
    // UX10 A1: after a first request too, they live in More Options below the box.
    expect(screen.queryByRole('navigation', { name: ASK_COPY.bodyNavigation })).toBeNull();
    expect(document.querySelector('[data-ask-header-secondary="true"]')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});

describe('AskHeader options', () => {

  it('puts the supplied options control between the panels toggle and Close', () => {
    render(<AskHeader {...props({ onClose: vi.fn(), options: <button type="button" data-testid="options">Options</button> })} />);
    const order = [...header().querySelectorAll('button')].map(button => button.getAttribute('data-testid') ?? button.getAttribute('aria-label'));
    expect(order).toEqual([ASK_COPY.showEditorPanels, 'options', ASK_COPY.close]);
  });

  it('draws the view switcher as one segmented group inside a named nav, and involvement beneath it', () => {
    const onBodyChange = vi.fn();
    render(<AskHeaderOptions {...optionsProps({ onBodyChange })} />);
    const nav = screen.getByRole('navigation', { name: ASK_COPY.bodyNavigation });
    const conversation = within(nav).getByRole('radio', { name: ASK_COPY.conversation });
    expect(conversation.getAttribute('aria-checked')).toBe('true');
    expect(within(nav).getAllByRole('radio')).toHaveLength(3);
    within(nav).getByRole('radio', { name: ASK_COPY.context }).click();
    expect(onBodyChange).toHaveBeenCalledExactlyOnceWith('context');
    expect(secondary().lastElementChild?.contains(screen.getByRole('combobox', { name: ASK_COPY.involvement }))).toBe(true);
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

describe('Ask area has one name', () => {
  afterEach(() => { resetAskAreaState(); useEditorStore.setState({ document: null }); });
  it('calls a selection, a reviewed area and a marked area by the chip\'s name', () => {
    expect(ASK_COPY.selectedArea.toLowerCase()).toBe(ASK_AREA_COPY.thisArea.toLowerCase());
    expect(ASK_COPY.reviewedArea).toBe(ASK_COPY.selectedArea);
  });
});

it('keeps the short set line clean when the project name is blank or ends a sentence', () => {
  expect(ASK_SET_HEADER_COPY.project('  ', 8)).toBe('8 photos');
  expect(ASK_SET_HEADER_COPY.selection('', 2)).toBe('2 selected photos');
  expect(ASK_SET_HEADER_COPY.title(ASK_SET_HEADER_COPY.project('Shoot No.', 3))).toBe('3 photos · Shoot No. Ask for an edit across your photos.');
});
