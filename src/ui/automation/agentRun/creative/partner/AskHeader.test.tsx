import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskHeader, AskHeaderOptions, type AskHeaderOptionsProps, type AskHeaderProps } from './AskHeader';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import { ASK_COPY } from './askCopy';
import { ASK_SET_HEADER_COPY } from './askSetCopy';
import { ASK_AREA_COPY } from './area/askAreaCopy';
import { resetAskAreaState, setAskMarkedArea } from './area/askAreaState';
import { createBlankDocument } from '@/model/Document';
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

  it('renders the engine chip first in the icon group, before the panels icon', () => {
    render(<AskHeader {...props({ engineChip: <button type="button" data-testid="engine-chip">Engine</button> })} />);
    const group = screen.getByRole('button', { name: ASK_COPY.showEditorPanels }).parentElement!;
    expect(group.firstElementChild).toBe(screen.getByTestId('engine-chip'));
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
    // An icon with the same accessible name: no visible words, a 28 px ghost button, and the 44 px floor on coarse pointers.
    expect(escape.textContent).toBe('');
    expect(escape.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(escape.className).toContain('h-7');
    expect(escape.className).toContain('w-7');
    expect(escape.className).toContain('[@media(pointer:coarse)]:h-11');
    expect(escape.className).toContain('[@media(pointer:coarse)]:w-11');
    expect(header().className).toContain('h-11');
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
    // The photo's name is the Meta line beside the title; the scope sentence stays for assistive technology.
    expect(screen.getByLabelText(ASK_COPY.source).className).not.toContain('sr-only');
    expect(screen.getByText(ASK_COPY.wholePhoto).className).toContain('sr-only');
    // UX10 A1: after a first request too, they live in More Options below the box.
    expect(screen.queryByRole('navigation', { name: ASK_COPY.bodyNavigation })).toBeNull();
    expect(document.querySelector('[data-ask-header-secondary="true"]')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});

describe('AskHeader options', () => {
  it('draws no "This Photo" line when the host supplies no name, in the same 44 px row', () => {
    render(<AskHeader {...props({ simplifiedEmpty: true })} />);
    expect(screen.getByText(ASK_COPY.wholePhoto).className).toBe('sr-only');
    expect(header().className).toContain('h-11');
  });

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

it('keeps the title and the name on one Meta line before and after the first request', () => {
  const input = props({ simplifiedEmpty: true, sourceLabel: 'Portrait.png' });
  const mounted = render(<AskHeader {...input} />);
  const title = screen.getByRole('heading', { name: ASK_COPY.title });
  expect(title.className).toContain('text-[15px]');
  mounted.rerender(<AskHeader {...input} simplifiedEmpty={false} />);
  expect(screen.getByRole('heading', { name: ASK_COPY.title })).toBe(title);
  expect(screen.getByLabelText(ASK_COPY.source).className).toContain('truncate');
  expect(screen.getByLabelText(ASK_COPY.source).className).toContain('text-[12px]');
  expect(header().className).toContain('h-11');
});

describe('Ask area has one name', () => {
  afterEach(() => { resetAskAreaState(); useEditorStore.setState({ document: null }); });
  it('calls a selection, a reviewed area and a marked area by the chip\'s name', () => {
    expect(ASK_COPY.selectedArea.toLowerCase()).toBe(ASK_AREA_COPY.thisArea.toLowerCase());
    expect(ASK_COPY.reviewedArea).toBe(ASK_COPY.selectedArea);
  });
  it('names a point- or brush-marked area in the header instead of the whole photo', () => {
    const doc = createBlankDocument(4, 2, 'Photo');
    act(() => useEditorStore.setState({ document: doc }));
    render(<AskHeader {...props()} />);
    expect(screen.getByText(ASK_COPY.wholePhoto)).toBeTruthy();
    const mask = new Float32Array(8); mask.fill(1, 0, 4);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 4, height: 2 }, mask));
    // The tag on the photo names the mark; the header keeps the words for assistive technology only.
    expect(screen.getByText(ASK_COPY.selectedArea).className).toBe('sr-only');
    expect(screen.queryByText(ASK_COPY.wholePhoto)).toBeNull();
  });
});

describe('AskHeader identity', () => {
  it('leads with the Ask mark and keeps the heading name exactly "Ask"', () => {
    render(<AskHeader {...props()} />);
    const mark = header().querySelector('svg[data-ask-mark="true"]');
    expect(mark, 'mark').not.toBeNull();
    expect(mark!.getAttribute('aria-hidden')).toBe('true');
    expect(mark!.getAttribute('width')).toBe('16');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(ASK_COPY.title);
  });

  it('shows a set as its short count-first line with the set-aware sentence on hover', () => {
    const line = ASK_SET_HEADER_COPY.project('Spring catalogue', 8);
    render(<AskHeader {...props({ projectScopeLabel: line })} />);
    expect(line).toBe('8 photos · Spring catalogue');
    const scope = within(header()).getByText(line);
    expect(scope.className).toContain('truncate');
    expect(scope.getAttribute('title')).toBe(ASK_SET_HEADER_COPY.title(line));
    expect(scope.getAttribute('title')).toContain('your photos');
    expect(within(header()).queryByText(ASK_COPY.noPhoto)).toBeNull();
  });

  it('keeps the single-photo scope without a set tooltip', () => {
    render(<AskHeader {...props()} />);
    const scope = header().querySelector('p')!;
    expect(scope.getAttribute('title')).toBeNull();
  });
});

it('keeps the short set line clean when the project name is blank or ends a sentence', () => {
  expect(ASK_SET_HEADER_COPY.project('  ', 8)).toBe('8 photos');
  expect(ASK_SET_HEADER_COPY.selection('', 2)).toBe('2 selected photos');
  expect(ASK_SET_HEADER_COPY.title(ASK_SET_HEADER_COPY.project('Shoot No.', 3))).toBe('3 photos · Shoot No. Ask for an edit across your photos.');
});
