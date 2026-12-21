// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AskSetReviewSurface, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import { ASK_SET_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY } from './askSetReviewCopy';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus', () => ({
  GeneralImageConnectionStatus: () => <div data-testid="connection-setup" />,
}));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: { discover: vi.fn(async () => undefined) },
}));

afterEach(() => { cleanup(); });

function tile(ordinal: number): AskSetTileView {
  return {
    id: `t${ordinal}`, ordinal, name: `Photo ${ordinal}`, projectId: 'proj-1', projectRefId: `t${ordinal}`, tabId: null, status: 'ready',
    beforeUrl: 'blob:before', afterUrl: 'blob:after', checked: true, skipped: false, isReferenceSource: false, hasFace: false,
    isBlurry: false, matteConfidence: 'high', warmthScore: 0, brightnessScore: 0.3, note: 'White background', busyAction: null, canUndo: false,
  } as AskSetTileView;
}

function view(overrides: Partial<AskSetSessionView> = {}): AskSetSessionView {
  const tiles = [tile(1), tile(2), tile(3), tile(4)];
  return {
    open: true,
    intent: {
      originalText: 'make them consistent', summaryLabel: 'White background', scope: 'auto', subjectFilter: 'product',
      backgroundFill: { rgb: [255, 255, 255], hex: '#ffffff', label: 'White', transparent: false, frameSubject: false, margin: 0, shadow: 'keep' },
      toneMatch: 'none', referenceLook: null, directAdjustmentWords: null, engineStepWords: null,
    },
    scope: 'tabs', projectId: null, projectName: null, hasProject: false, hasSelection: false, hasMultipleTabs: true,
    fidelity: 'editable', preparing: false, preparedCount: tiles.length, keepingAll: false, keepProgress: null,
    firstPreviewMs: null, allPreviewsMs: null, tiles, inspection: null, ...overrides,
  } as AskSetSessionView;
}

function props(v: AskSetSessionView, onChangeScope = vi.fn()): AskSetReviewSurfaceProps {
  return { view: v, onKeepTile: vi.fn(), onKeepAll: vi.fn(), onToggleChecked: vi.fn(), onToggleSkipTile: vi.fn(),
    onUndoTile: vi.fn(), onInspectTile100: vi.fn(), onFixTileAtPoint: vi.fn(), onCloseInspection: vi.fn(),
    onChangeScope, onChangeFidelity: vi.fn(), onStop: vi.fn(), onClose: vi.fn() };
}

const scopeSelect = () => screen.queryByRole('combobox', { name: ASK_SET_COPY.targets });
const optionsButton = () => screen.queryByRole('button', { name: ASK_SET_REVIEW_COPY.reviewOptions });
const openOptions = () => { fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.reviewOptions })); };
const isDisabled = (select: HTMLElement) => select.getAttribute('aria-disabled') === 'true';
/** Opens the menu from the keyboard and reads each choice with whether it is refused. */
const options = (select: HTMLElement) => {
  act(() => { select.focus(); });
  fireEvent.keyDown(select, { key: 'Enter' });
  return screen.getAllByRole('option').map(o => [o.textContent, o.hasAttribute('data-disabled')]);
};

it('shows no scope menu for open photos alone, and the header still names them', () => {
  const { container } = render(<AskSetReviewSurface {...props(view())} />);
  expect(scopeSelect()).toBeNull();
  expect(optionsButton()).toBeNull();
  const header = container.querySelector('[data-ask-set-target="true"]')?.textContent ?? '';
  expect(header).toBe('4 open photos');
});

it('shows no scope menu for a project with no selection and one tab, and the header names the project', () => {
  const { container } = render(<AskSetReviewSurface {...props(view({
    scope: 'project', projectId: 'proj-1', projectName: 'Catalogue', hasProject: true, hasMultipleTabs: false }))} />);
  openOptions();
  expect(scopeSelect()).toBeNull();
  expect(container.querySelector('[data-ask-set-target="true"]')?.textContent).toContain('Catalogue');
});

it('shows the menu with both choices enabled for a project plus a selection', () => {
  render(<AskSetReviewSurface {...props(view({ scope: 'project', projectName: 'Catalogue', hasProject: true,
    hasSelection: true, hasMultipleTabs: false }))} />);
  openOptions();
  const select = scopeSelect()!;
  expect(options(select)).toEqual([[ASK_SET_COPY.project, false], [ASK_SET_COPY.selection, false], [ASK_SET_COPY.tabs, true]]);
});

it('shows the menu for a project plus several tabs', () => {
  render(<AskSetReviewSurface {...props(view({ scope: 'project', projectName: 'Catalogue', hasProject: true }))} />);
  openOptions();
  expect(scopeSelect()).not.toBeNull();
});

it('keeps the menu on a scope whose selection was cleared so the person can leave it, and reports the change', () => {
  const onChangeScope = vi.fn();
  render(<AskSetReviewSurface {...props(view({ scope: 'selection', projectName: 'Catalogue', hasProject: true,
    hasSelection: false, hasMultipleTabs: false }), onChangeScope)} />);
  openOptions();
  const select = scopeSelect()!;
  expect(options(select)).toEqual([[ASK_SET_COPY.project, false], [ASK_SET_COPY.selection, true], [ASK_SET_COPY.tabs, true]]);
  fireEvent.click(screen.getByRole('option', { name: ASK_SET_COPY.project }));
  expect(onChangeScope).toHaveBeenCalledExactlyOnceWith('project');
});

it('still disables the menu while preparing or keeping', () => {
  const base = { scope: 'project', projectName: 'Catalogue', hasProject: true } as const;
  const { rerender } = render(<AskSetReviewSurface {...props(view({ ...base, preparing: true }))} />);
  openOptions();
  expect(isDisabled(scopeSelect()!)).toBe(true);
  rerender(<AskSetReviewSurface {...props(view({ ...base, keepingAll: true }))} />);
  expect(isDisabled(scopeSelect()!)).toBe(true);
  rerender(<AskSetReviewSurface {...props(view({ ...base }))} />);
  expect(isDisabled(scopeSelect()!)).toBe(false);
});
