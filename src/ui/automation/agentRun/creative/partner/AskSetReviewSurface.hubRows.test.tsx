// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskSetReviewSurface, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import {
  ASK_SET_GRID_COMPACT_ROW_HEIGHT,
  ASK_SET_GRID_ESTIMATED_HEIGHT,
  ASK_SET_GRID_GAP,
  buildAskSetGridLayout,
} from './askSetGridWindow';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus', () => ({
  GeneralImageConnectionStatus: () => <div data-testid="connection-setup" />,
}));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: { discover: vi.fn(async () => undefined) },
}));
vi.mock('./AskSetCompareView', () => ({ default: () => <div data-testid="mock-compare-view">Compare</div> }));

function makeTile(index: number, overrides: Partial<AskSetTileView> = {}): AskSetTileView {
  const ordinal = index + 1;
  return {
    id: `t-${ordinal}`,
    ordinal,
    name: `Photo ${ordinal}.jpg`,
    projectId: 'proj-1',
    projectRefId: `ref-${ordinal}`,
    tabId: null,
    status: 'ready',
    beforeUrl: `blob:before-${ordinal}`,
    afterUrl: `blob:after-${ordinal}`,
    checked: true,
    skipped: false,
    isReferenceSource: false,
    hasFace: false,
    isBlurry: false,
    matteConfidence: 'high',
    warmthScore: 0,
    brightnessScore: 0,
    note: '',
    busyAction: null,
    canUndo: false,
    ...overrides,
  };
}

function makeView(tiles: readonly AskSetTileView[], overrides: Partial<AskSetSessionView> = {}): AskSetSessionView {
  return {
    open: true,
    intent: {
      originalText: 'brighten slightly',
      summaryLabel: 'Brighten slightly',
      scope: 'auto',
      subjectFilter: 'all',
      backgroundFill: null,
      toneMatch: 'full',
      referenceLook: null,
      directAdjustmentWords: null,
      engineStepWords: null,
    },
    scope: 'project',
    projectId: 'proj-1',
    projectName: 'Catalogue',
    hasProject: true,
    hasSelection: false,
    selectionCount: 0,
    selectedLibraryCount: 0,
    openPhotoCount: 0,
    fidelity: 'editable',
    preparing: false,
    preparedCount: tiles.length,
    keepingAll: false,
    keepProgress: null,
    engineRunning: false,
    engineStarted: false,
    firstPreviewMs: 42,
    allPreviewsMs: 120,
    tiles,
    error: null,
    inspection: null,
    ...overrides,
  } as unknown as AskSetSessionView;
}

function makeProps(
  view: AskSetSessionView,
  overrides: Partial<AskSetReviewSurfaceProps> = {},
): AskSetReviewSurfaceProps {
  return {
    view,
    inline: false,
    onToggleChecked: vi.fn(),
    onKeepTile: vi.fn(),
    onKeepAll: vi.fn(),
    onToggleSkipTile: vi.fn(),
    onUndoTile: vi.fn(),
    onInspectTile100: vi.fn(),
    onCloseInspection: vi.fn(),
    onChangeScope: vi.fn(),
    onChangeFidelity: vi.fn(),
    onStop: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function tileArticle(ordinal: number): HTMLElement {
  return document.querySelector<HTMLElement>(`[data-ask-set-tile="${ordinal}"]`)!;
}

describe('the hub one-column review (inline) draws plain photos as 56 px rows', () => {
  it('a ready draft is a 56 px row: After thumbnail, #N and name, the tick at the right, no visible Keep', () => {
    const props = makeProps(makeView([makeTile(0, { note: 'Background removed' })]), { inline: true });
    render(<AskSetReviewSurface {...props} />);
    const row = tileArticle(1);
    expect(row.dataset.askSetRow).toBe('compact');
    expect(row.className).toContain('h-14');
    const thumb = row.querySelector<HTMLButtonElement>('[data-ask-set-inspect="1"]')!;
    expect(thumb.className).toContain('h-[42px]');
    expect(thumb.className).toContain('w-14');
    expect(thumb.querySelector('img')!.getAttribute('src')).toBe('blob:after-1');
    // Only the After picture: no Before picture or Before/After tags on a row.
    expect(row.querySelectorAll('img')).toHaveLength(1);
    expect(row.textContent).not.toContain(COPY.beforeTag);
    expect(row.textContent).not.toContain(COPY.afterTag);
    expect(row.textContent).toContain('#1');
    expect(row.textContent).toContain('Photo 1.jpg');
    // The tick is the row's last visible control.
    const checkbox = screen.getByRole('checkbox', { name: COPY.includeCheckboxLabel(1, 'Photo 1.jpg') });
    const visibleControls = Array.from(row.querySelectorAll<HTMLElement>('button, input')).filter(el => !el.hidden);
    expect(visibleControls.at(-1)).toBe(checkbox);
    // The tick has no visible word (ticking keeps nothing); its name stays for screen readers.
    expect(checkbox.closest('label')!.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(checkbox.closest('label')!.textContent).toBe(COPY.includeCheckboxLabel(1, 'Photo 1.jpg'));
    // No visible per-row Keep; the note rides in the name's tip.
    const keep = row.querySelector<HTMLButtonElement>('[data-ask-set-keep="1"]')!;
    expect(keep.hidden).toBe(true);
    expect(row.querySelector('[data-ask-set-note]')).toBeNull();
    expect(row.querySelector('[title*="Background removed"]')).not.toBeNull();
  });

  it('clicking the thumbnail opens 100% and the tick still ticks', () => {
    const props = makeProps(makeView([makeTile(0)]), { inline: true });
    render(<AskSetReviewSurface {...props} />);
    fireEvent.click(tileArticle(1).querySelector('[data-ask-set-inspect="1"]')!);
    expect(props.onInspectTile100).toHaveBeenCalledWith('t-1');
    fireEvent.click(screen.getByRole('checkbox', { name: COPY.includeCheckboxLabel(1, 'Photo 1.jpg') }));
    expect(props.onToggleChecked).toHaveBeenCalledWith('t-1', false);
  });

  it('K on a focused row still keeps that photo through the same Keep handler', () => {
    const props = makeProps(makeView([makeTile(0), makeTile(1)]), { inline: true });
    render(<AskSetReviewSurface {...props} />);
    const checkbox = screen.getByRole('checkbox', { name: COPY.includeCheckboxLabel(2, 'Photo 2.jpg') });
    checkbox.focus();
    fireEvent.keyDown(checkbox, { key: 'k' });
    expect(props.onKeepTile).toHaveBeenCalledTimes(1);
    expect(props.onKeepTile).toHaveBeenCalledWith('t-2');
  });

  it('a kept photo is a row with its Undo at the right edge', () => {
    const props = makeProps(makeView([makeTile(0, { status: 'kept', checked: false, canUndo: true })]), { inline: true });
    render(<AskSetReviewSurface {...props} />);
    const row = tileArticle(1);
    expect(row.dataset.askSetRow).toBe('compact');
    expect(row.textContent).toContain(COPY.keptBadge);
    fireEvent.click(row.querySelector('[data-ask-set-undo="1"]')!);
    expect(props.onUndoTile).toHaveBeenCalledWith('t-1');
  });

  it('rows that need the person and image engine results keep the full tile and their own visible Keep', () => {
    const tiles = [
      makeTile(0, { engineDraft: true }),
      makeTile(1, { matteConfidence: 'low', subjectReview: 'check-edges' }),
      makeTile(2, { smallerVersionAvailable: true }),
      makeTile(3, { skipped: true, checked: false }),
      makeTile(4, { status: 'error', afterUrl: null }),
    ];
    render(<AskSetReviewSurface {...makeProps(makeView(tiles), { inline: true })} />);
    for (const ordinal of [1, 2, 3, 4, 5]) expect(tileArticle(ordinal).dataset.askSetRow).toBeUndefined();
    const engineKeep = tileArticle(1).querySelector<HTMLButtonElement>('[data-ask-set-keep="1"]')!;
    expect(engineKeep.hidden).toBe(false);
    expect(tileArticle(3).querySelector<HTMLButtonElement>('[data-ask-set-keep="3"]')!.hidden).toBe(false);
  });

  it('a failed Keep or Undo keeps the full tile so its note stays visible', () => {
    const tiles = [
      makeTile(0, { note: COPY.noteSaveFailed }),
      makeTile(1, { status: 'kept', checked: false, canUndo: true, note: COPY.noteUndoFailed }),
      makeTile(2, { status: 'kept', checked: false, canUndo: true, note: COPY.noteUndoRefused }),
    ];
    render(<AskSetReviewSurface {...makeProps(makeView(tiles), { inline: true })} />);
    for (const ordinal of [1, 2, 3]) {
      expect(tileArticle(ordinal).dataset.askSetRow).toBeUndefined();
      expect(tileArticle(ordinal).querySelector(`[data-ask-set-note="${ordinal}"]`)).not.toBeNull();
    }
    expect(tileArticle(1).textContent).toContain(COPY.noteSaveFailed);
  });

  it('the full review beside the canvas keeps full tiles', () => {
    render(<AskSetReviewSurface {...makeProps(makeView([makeTile(0)]))} />);
    expect(tileArticle(1).dataset.askSetRow).toBeUndefined();
    expect(tileArticle(1).querySelector<HTMLButtonElement>('[data-ask-set-keep="1"]')!.hidden).toBe(false);
  });
});

describe('windowing estimates compact rows at their own height', () => {
  it('an unmeasured row of compact tiles is 56 px; a mixed or full row keeps the full estimate', () => {
    const ids = ['a', 'b', 'c'];
    const layout = buildAskSetGridLayout(ids, 1, ASK_SET_GRID_ESTIMATED_HEIGHT, ASK_SET_GRID_GAP, undefined, undefined, undefined, new Set(['a', 'c']));
    expect(ASK_SET_GRID_COMPACT_ROW_HEIGHT).toBe(56);
    expect(layout.offsets[1]! - layout.offsets[0]!).toBe(56 + ASK_SET_GRID_GAP);
    expect(layout.offsets[2]! - layout.offsets[1]!).toBe(ASK_SET_GRID_ESTIMATED_HEIGHT + ASK_SET_GRID_GAP);
    expect(layout.offsets[3]! - layout.offsets[2]!).toBe(56 + ASK_SET_GRID_GAP);
    const twoColumns = buildAskSetGridLayout(ids, 2, ASK_SET_GRID_ESTIMATED_HEIGHT, ASK_SET_GRID_GAP, undefined, undefined, undefined, new Set(['a', 'c']));
    expect(twoColumns.offsets[1]! - twoColumns.offsets[0]!).toBe(ASK_SET_GRID_ESTIMATED_HEIGHT + ASK_SET_GRID_GAP);
  });
});
