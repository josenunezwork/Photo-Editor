// @vitest-environment jsdom
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { seriesPreparationStateFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { SeriesReviewPanel, type SeriesReviewPanelProps } from './SeriesReviewPanel';
import { SeriesGroupReview, SeriesNeutralAreaPicker, type SeriesNeutralAreaProps } from './SeriesGroupReview';
import { SeriesKeepReview } from './SeriesKeepReview';
import { SeriesResultReview } from './SeriesResultReview';
import { projectSeriesTargets } from './seriesView';
import { SERIES_COPY as COPY, seriesKeepCopy, seriesTargetLabel } from './seriesCopy';
/** jsdom ships no PointerEvent; the picker reads pointerId, button and client coordinates. */
class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0; }
}
const noPointerEvents = !('PointerEvent' in globalThis);
if (noPointerEvents) Object.defineProperty(globalThis, 'PointerEvent', { value: TestPointerEvent, configurable: true, writable: true });
afterAll(() => { if (noPointerEvents) Reflect.deleteProperty(globalThis, 'PointerEvent'); });
afterEach(cleanup);
const evidence = { draftId: 'draft', graphDigest: 'g', outputDigest: 'o', proofDigest: 'p', sourceDigest: 's' };
function props(): SeriesReviewPanelProps {
  const initial = seriesPreparationStateFixtureV1();
  return { state: { ...initial, status: 'settled', targets: [{ documentRefId: 'target-1', phase: 'ready', evidence }, { documentRefId: 'target-2', phase: 'unchanged', evidence }] },
    projectName: 'Portraits', exampleName: 'Evening example', targets: initial.scope.targetRefIds.map((documentRefId, index) => ({
      documentRefId, name: `Portrait ${index + 1}`, sourceLabel: `Version ${index + 1}`, thumbnailUrl: null, groupId: 'group-a', exampleName: 'Example', changeSummary: null, preserveColorMood: false })),
    selectedIds: [], filter: 'all', canPrepare: true, canStop: false, canReviewRemaining: true, publicationBusy: false, partial: true, blockedReason: null,
    onFilter: vi.fn(), onSelect: vi.fn(), onInspect: vi.fn(), onPrepare: vi.fn(), onStop: vi.fn(), onReviewRemaining: vi.fn(), onCancel: vi.fn() };
}
function neutralProps(): SeriesNeutralAreaProps {
  return { patch: { kind: 'neutral-patch', sourceHead: { documentRefId: 'photo', headTileDocumentId: 'exact-head', headRevisionAtAdd: 0, versionCount: 0 }, sourceDigest: 'source-digest', rect: { x: 10, y: 20, width: 30, height: 40 } },
    sourceUrl: 'blob:exact-source', width: 100, height: 100, reliableSamples: 256, confirmed: false, disabled: false,
    onChange: vi.fn(), onConfirm: vi.fn(), onAccept: vi.fn() };
}
describe('Series controlled review', () => {
  it('keeps every target visible and emits selection/inspection intents only after a gesture', () => {
    const input = props(); render(<SeriesReviewPanel {...input} />);
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(screen.getByText(COPY.unchangedResult)).toBeTruthy();
    expect(input.onPrepare).not.toHaveBeenCalled(); expect(input.onInspect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: seriesTargetLabel(COPY.select, 'Portrait 1') }));
    expect(input.onSelect).toHaveBeenCalledWith('target-1', true);
    fireEvent.click(screen.getByRole('button', { name: seriesTargetLabel(COPY.inspect, 'Portrait 1') }));
    expect(input.onInspect).toHaveBeenCalledWith('target-1');
    expect(screen.queryAllByRole('img')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: `${COPY.attention} (0)` }));
    expect(input.onFilter).toHaveBeenCalledWith('attention');
  });

  it('keeps exact subset order visible and refuses stale selection without invoking Keep', () => {
    const input = props(); const targets = projectSeriesTargets(input.state, input.targets, ['target-1']); const onKeep = vi.fn();
    const rendered = render(<SeriesKeepReview targets={targets} selectedIds={['target-1']} reviewedIds={['target-1']} canKeep blockedReason={null} onKeep={onKeep} />);
    fireEvent.click(screen.getByRole('button', { name: seriesKeepCopy(1) })); expect(onKeep).toHaveBeenCalledOnce();
    rendered.rerender(<SeriesKeepReview targets={targets} selectedIds={['target-2']} reviewedIds={['target-1']} canKeep blockedReason={null} onKeep={onKeep} />);
    expect(screen.getByText(COPY.reviewStale)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: seriesKeepCopy(1) })); expect(onKeep).toHaveBeenCalledOnce();
  });

  it('shows stopping until settlement and blocks fresh remaining review while busy', () => {
    const input = props(); render(<SeriesReviewPanel {...input} state={{ ...input.state, status: 'stopping' }} canStop />);
    expect((screen.getByRole('button', { name: COPY.stopping }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: COPY.reviewRemaining })); expect(input.onReviewRemaining).not.toHaveBeenCalled();
    expect(screen.getByText(COPY.stopConsequence)).toBeTruthy();
    expect(screen.getByText(COPY.partial)).toBeTruthy();
  });

  it('withholds another Keep and group edits during publication even if an old review remains mounted', () => {
    const input = props(); const onKeep = vi.fn();
    render(<SeriesReviewPanel {...input} selectedIds={['target-1']} publicationBusy publicationStopping
      keepReview={{ reviewedIds: ['target-1'], canKeep: true, blockedReason: null, onKeep }} />);
    fireEvent.click(screen.getByRole('button', { name: seriesKeepCopy(1) }));
    expect(onKeep).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: COPY.stopping })).toBeTruthy();
  });

  it('offers keyboard-accessible group movement without silently moving or excluding another photo', () => {
    const input = props(); const onMove = vi.fn(); const onExclude = vi.fn();
    render(<SeriesGroupReview groups={[{ id: 'group-a', anchorRefId: 'example', targetRefIds: ['target-1'] }, { id: 'group-b', anchorRefId: 'example-2', targetRefIds: ['target-2'] }]}
      groupNames={{ 'group-a': 'Window light', 'group-b': 'Evening light' }} targets={projectSeriesTargets(input.state, input.targets, [])}
      confirmedGroupIds={[]} disabled={false} onMove={onMove} onUseExample={vi.fn()} onExclude={onExclude} onPreserveMood={vi.fn()} onConfirmGroup={vi.fn()} onChooseNeutral={vi.fn()} />);
    chooseSelectOption(screen.getByRole('combobox', { name: seriesTargetLabel(COPY.move, 'Portrait 1') }), 'Evening light');
    expect(onMove).toHaveBeenCalledExactlyOnceWith('target-1', 'group-b'); expect(onExclude).not.toHaveBeenCalled();
  });

  it('keeps the 44 px coarse-pointer target on the group move select', () => {
    const input = props();
    render(<SeriesGroupReview groups={[{ id: 'group-a', anchorRefId: 'example', targetRefIds: ['target-1'] }]}
      groupNames={{ 'group-a': 'Window light' }} targets={projectSeriesTargets(input.state, input.targets, [])}
      confirmedGroupIds={[]} disabled={false} onMove={vi.fn()} onUseExample={vi.fn()} onExclude={vi.fn()} onPreserveMood={vi.fn()} onConfirmGroup={vi.fn()} onChooseNeutral={vi.fn()} />);
    expect(screen.getByRole('combobox', { name: seriesTargetLabel(COPY.move, 'Portrait 1') }).className).toContain('[@media(pointer:coarse)]:min-h-11');
  });

  it('requires explicit neutral intent and adequate samples; keyboard moves/resizes the exact source rectangle', () => {
    const input = neutralProps(); const rendered = render(<SeriesNeutralAreaPicker {...input} />);
    const area = screen.getByRole('img', { name: COPY.neutralArea }); area.focus();
    fireEvent.keyDown(area, { key: 'ArrowRight' });
    expect(input.onChange).toHaveBeenLastCalledWith({ ...input.patch, rect: { ...input.patch.rect, x: 11 } });
    fireEvent.keyDown(area, { key: 'ArrowDown', shiftKey: true });
    expect(input.onChange).toHaveBeenLastCalledWith({ ...input.patch, rect: { ...input.patch.rect, height: 41 } });
    fireEvent.click(screen.getByRole('button', { name: COPY.neutralAccept })); expect(input.onAccept).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: COPY.neutralConfirm })); expect(input.onConfirm).toHaveBeenCalledWith(true);
    rendered.rerender(<SeriesNeutralAreaPicker {...input} confirmed reliableSamples={255} />);
    expect(screen.getByText(COPY.neutralInsufficient)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.neutralAccept })); expect(input.onAccept).not.toHaveBeenCalled();
    rendered.rerender(<SeriesNeutralAreaPicker {...input} confirmed />);
    fireEvent.click(screen.getByRole('button', { name: COPY.neutralAccept })); expect(input.onAccept).toHaveBeenCalledOnce();
    rendered.rerender(<SeriesNeutralAreaPicker {...input} confirmed sourceUrl={null} />);
    expect(screen.getByText(COPY.neutralUnavailable)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.neutralAccept })); expect(input.onAccept).toHaveBeenCalledOnce();
  });

  it('draws the neutral rectangle from real pointer, handle, coordinate and zoom gestures on the full source', () => {
    const input = neutralProps(); const onCancel = vi.fn();
    render(<SeriesNeutralAreaPicker {...input} onCancel={onCancel} />);
    const area = screen.getByRole('img', { name: COPY.neutralArea });
    (area as Element & { setPointerCapture: (pointerId: number) => void }).setPointerCapture = () => undefined;
    vi.spyOn(area, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(area, { pointerId: 7, button: 0, clientX: 20, clientY: 40 });
    expect(input.onChange).toHaveBeenLastCalledWith({ ...input.patch, rect: { x: 10, y: 20, width: 1, height: 1 } });
    expect(input.onConfirm).toHaveBeenLastCalledWith(false);
    fireEvent.pointerMove(area, { pointerId: 7, clientX: 120, clientY: 160 });
    expect(input.onChange).toHaveBeenLastCalledWith({ ...input.patch, rect: { x: 10, y: 20, width: 51, height: 61 } });
    fireEvent.pointerUp(area, { pointerId: 7 });
    const settled = vi.mocked(input.onChange).mock.calls.length;
    fireEvent.pointerMove(area, { pointerId: 7, clientX: 4, clientY: 4 });
    expect(vi.mocked(input.onChange).mock.calls).toHaveLength(settled);
    // Every corner handle keeps a 44 px hit area independent of the displayed zoom.
    const handles = [...document.querySelectorAll('[data-neutral-handle]')];
    expect(handles.map(handle => handle.getAttribute('data-neutral-handle'))).toEqual(['top-left', 'top-right', 'bottom-left', 'bottom-right']);
    for (const handle of handles) {
      expect(handle.getAttribute('stroke-width')).toBe('44');
      expect(handle.getAttribute('vector-effect')).toBe('non-scaling-stroke');
    }
    const bottomRight = handles.find(handle => handle.getAttribute('data-neutral-handle') === 'bottom-right')!;
    fireEvent.pointerDown(bottomRight, { pointerId: 9, button: 0, clientX: 80, clientY: 120 });
    expect(vi.mocked(input.onChange).mock.calls).toHaveLength(settled);
    fireEvent.pointerMove(area, { pointerId: 9, clientX: 60, clientY: 100 });
    expect(input.onChange).toHaveBeenLastCalledWith({ ...input.patch, rect: { x: 10, y: 20, width: 21, height: 31 } });
    fireEvent.pointerUp(area, { pointerId: 9 });
    // The exact coordinates stay editable in Details, and zoom is presentation only.
    fireEvent.click(screen.getByText(COPY.neutralDetails));
    fireEvent.change(screen.getByRole('spinbutton', { name: COPY.width }), { target: { value: '25' } });
    fireEvent.blur(screen.getByRole('spinbutton', { name: COPY.width }));
    expect(input.onChange).toHaveBeenLastCalledWith({ ...input.patch, rect: { ...input.patch.rect, width: 25 } });
    expect(area.getAttribute('width')).toBe('100%');
    fireEvent.click(screen.getByRole('button', { name: COPY.zoomIn }));
    expect(screen.getByRole('img', { name: COPY.neutralArea }).getAttribute('width')).toBe('200%');
    fireEvent.click(screen.getByRole('button', { name: COPY.zoomOut }));
    expect(screen.getByRole('img', { name: COPY.neutralArea }).getAttribute('width')).toBe('100%');
    expect(input.onAccept).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.closeSourcePreview }));
    expect(onCancel).toHaveBeenCalledOnce(); expect(input.onAccept).not.toHaveBeenCalled();
  });

  it('does not offer Put Back for uncertain completion or bypass a later-head conflict', () => {
    const input = props(); const target = projectSeriesTargets(input.state, input.targets, [])[0]!; const onPutBack = vi.fn();
    const rendered = render(<SeriesResultReview targets={[{ ...target, status: 'unknown' }]} partial putBackActions={[{ documentRefId: target.documentRefId, enabled: true, reason: null, onPutBack }]} />);
    expect(screen.queryByRole('button')).toBeNull();
    rendered.rerender(<SeriesResultReview targets={[{ ...target, status: 'saved' }]} partial={false} putBackActions={[{ documentRefId: target.documentRefId, enabled: false, reason: COPY.reviewStale, onPutBack }]} />);
    fireEvent.click(within(screen.getByRole('article')).getByRole('button')); expect(onPutBack).not.toHaveBeenCalled();
  });
});
