// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createDemonstrationWorkspaceControllerV1, type DemonstrationWorkspaceViewV1, type DemonstrationWorkspacePortV1 } from './demonstrationWorkspaceController';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { DemonstrationHistoryPanel } from './DemonstrationHistoryPanel';
import { FOLLOW_THIS_EDIT_COPY as COPY, FOLLOW_THIS_EDIT_FAILURE_COPY } from './followThisEditCopy';
import { demonstrationWorkspaceFixtureV1 } from './demonstrationWorkspaceFixtures';
import { DEMONSTRATION_RANGE_COPY as RANGE_COPY } from './demonstrationRangeCopy';
beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.isConnected && !this.closest('[hidden]') ? [new DOMRect(0, 0, 100, 40)] : []) as unknown as DOMRectList;
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function setup() {
  const rows = [{ commandId: 'recent', label: 'Change effect parameter', count: 1 }, { commandId: 'older', label: 'Exposure <script>do not run</script>', count: 2 }];
  const port: DemonstrationWorkspacePortV1 = {
    listHistory: vi.fn(() => ({ listId: 'native-list', rows })),
    selectHistory: vi.fn<DemonstrationWorkspacePortV1['selectHistory']>(async () => ({ code: 'refused', failure: { origin: 'demonstration', reason: 'unsupported-span' } })),
    snapshot: vi.fn(() => null), prepare: vi.fn<DemonstrationWorkspacePortV1['prepare']>(async () => ({ code: 'already-satisfied' })),
    subscribeInvalidation: () => () => {},
  };
  return { port, controller: createDemonstrationWorkspaceControllerV1(port), rows };
}
describe('mounted History selection presentation', () => {
  it('opens an accessible current suffix chooser without auto-selecting or executing history labels', async () => {
    const { port, controller, rows } = setup(); render(<DemonstrationHistoryPanel controller={controller} />);
    expect(port.listHistory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.open }));
    expect(screen.getByRole('radiogroup', { name: COPY.historyTitle })).toBeTruthy();
    expect(screen.getAllByRole('radio').every(input => !(input as HTMLInputElement).checked)).toBe(true);
    expect(screen.getByText(COPY.historyStart(2, rows[1].label))).toBeTruthy();
    expect(document.querySelector('script')).toBeNull();
    expect(port.selectHistory).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('radio', { name: COPY.historyStart(2, rows[1].label) })); });
    expect(port.selectHistory).not.toHaveBeenCalled();
    expect(port.snapshot).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: RANGE_COPY.check })); });
    expect(port.selectHistory).toHaveBeenCalledWith('native-list', 2, expect.any(AbortSignal));
    expect(port.prepare).not.toHaveBeenCalled();
  });
  it.each(['proposed', 'refused', 'stopped', 'replaced'] as const)('rebind callback only follows exact explicit proposed success, not %s alternatives', async phase => {
    const { controller: base } = setup();
    const range = { listId: 'native-list', count: 1, commandIds: ['recent'] };
    let view: DemonstrationWorkspaceViewV1 = { ...base.getView(), open: true,
      stagedRange: range, checkedRange: range, rangeMatches: true,
      history: { listId: 'native-list', rows: [{ commandId: 'recent', label: 'Exposure', count: 1 }] }, review: { phase: 'review', reviewId: 'review', refusal: null, explanation: '',
      example: { code: 'classified', source: creativeAssignmentSourceFixtureV1(), instanceId: 'exposure', scope: { kind: 'whole-photo' },
        before: { kind: 'exposure', exposureMilliEv: 250 }, after: { kind: 'exposure', exposureMilliEv: 500 }, commandCount: 1, changed: true } } };
    const controller = { ...base, getView: () => view, propose: vi.fn(async () => { view = { ...view, review: { ...view.review, phase: phase === 'replaced' ? 'proposed' : phase, reviewId: phase === 'replaced' ? 'another-review' : view.review.reviewId } }; }) };
    const onDirectionReady = vi.fn(); render(<DemonstrationHistoryPanel controller={controller} onDirectionReady={onDirectionReady} />);
    expect(onDirectionReady).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.propose })); });
    expect(controller.propose).toHaveBeenCalledExactlyOnceWith('review');
    expect(onDirectionReady).toHaveBeenCalledTimes(phase === 'proposed' ? 1 : 0);
  });
  it('closing returns to the same launcher without touching Ask text or native work', () => {
    const { port, controller } = setup(); render(<DemonstrationHistoryPanel controller={controller} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.open }));
    fireEvent.click(screen.getByRole('button', { name: COPY.cancel }));
    expect(screen.getByRole('button', { name: COPY.open })).toBeTruthy();
    expect(port.selectHistory).not.toHaveBeenCalled(); expect(port.prepare).not.toHaveBeenCalled();
  });
  it('shows the no-edit instruction only for an empty History without refusal', () => {
    const { controller: base } = setup();
    const empty: DemonstrationWorkspaceViewV1 = {
      ...base.getView(),
      open: true,
      history: { listId: 'native-list', rows: [] },
      refusal: null,
    };
    const controller = { ...base, getView: () => empty };
    render(<DemonstrationHistoryPanel controller={controller} />);
    expect(screen.getByText(COPY.noHistory)).toBeTruthy();
  });
  it('shows a History refusal without also claiming there were no edits', () => {
    const { controller: base } = setup();
    const refused: DemonstrationWorkspaceViewV1 = {
      ...base.getView(),
      open: true,
      history: null,
      refusal: { origin: 'demonstration', reason: 'unsupported-span' },
    };
    const controller = { ...base, getView: () => refused };
    render(<DemonstrationHistoryPanel controller={controller} />);
    expect(screen.queryByText(COPY.noHistory)).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(FOLLOW_THIS_EDIT_FAILURE_COPY(refused.refusal!));
    expect(screen.getByRole('button', { name: COPY.cancel })).toBeTruthy();
  });
  it('keeps Cancel available and disables reselection when the assignment needs recovery', async () => {
    const { port, controller } = setup();
    vi.mocked(port.selectHistory).mockResolvedValue({ code: 'refused', failure: { origin: 'assignment', reason: 'recovery-required' } });
    render(<DemonstrationHistoryPanel controller={controller} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.open }));
    fireEvent.click(screen.getAllByRole('radio')[0]);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: RANGE_COPY.check })); });
    expect((screen.getAllByRole('radio')[0] as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: COPY.cancel })).toBeTruthy();
    expect(screen.getByText(FOLLOW_THIS_EDIT_FAILURE_COPY({ origin: 'assignment', reason: 'recovery-required' }))).toBeTruthy();
  });
  it('locks History when preparation returns recovery and still leaves Cancel available', () => {
    const { controller: base, rows } = setup();
    const select = vi.fn(); const close = vi.fn();
    const view: DemonstrationWorkspaceViewV1 = { ...base.getView(), open: true,
      history: { listId: 'native-list', rows }, review: { phase: 'refused', reviewId: 'review', example: null, explanation: '',
        refusal: { origin: 'assignment', reason: 'recovery-required' } } };
    const controller = { ...base, select, close, getView: (): DemonstrationWorkspaceViewV1 => view };
    render(<DemonstrationHistoryPanel controller={controller} />);
    expect(screen.getAllByRole('radio').every(input => (input as HTMLInputElement).disabled)).toBe(true);
    expect(select).not.toHaveBeenCalled();
    expect(screen.getByText(FOLLOW_THIS_EDIT_FAILURE_COPY({ origin: 'assignment', reason: 'recovery-required' }))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.cancel })); expect(close).toHaveBeenCalledOnce();
  });
});

describe('staged range focus and departure ownership', () => {
  it('returns an owned completed check to its note without adopting a direction', async () => {
    const { controller, port } = demonstrationWorkspaceFixtureV1();
    const onDirectionReady = vi.fn();
    render(<DemonstrationHistoryPanel controller={controller} onDirectionReady={onDirectionReady} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.open }));
    const radio = screen.getAllByRole('radio')[0]; radio.focus(); fireEvent.click(radio);
    expect(document.activeElement).toBe(radio);
    expect(port.selectHistory).not.toHaveBeenCalled(); expect(port.snapshot).not.toHaveBeenCalled();
    const check = screen.getByRole('button', { name: RANGE_COPY.check }); check.focus();
    await act(async () => { fireEvent.click(check); });
    expect(document.activeElement).toBe(screen.getByRole('textbox'));
    expect(port.selectHistory).toHaveBeenCalledOnce(); expect(port.prepare).not.toHaveBeenCalled();
    expect(onDirectionReady).not.toHaveBeenCalled();
  });

  it.each(['moved-focus', 'outside-gesture'] as const)('yields check completion focus after %s', async departure => {
    const { controller, port } = demonstrationWorkspaceFixtureV1();
    let finish!: () => void;
    vi.mocked(port.selectHistory).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ code: 'selected' }); }));
    render(<><button type="button">Elsewhere</button><DemonstrationHistoryPanel controller={controller} /></>);
    fireEvent.click(screen.getByRole('button', { name: COPY.open })); fireEvent.click(screen.getAllByRole('radio')[0]);
    const check = screen.getByRole('button', { name: RANGE_COPY.check }); check.focus(); fireEvent.click(check);
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    if (departure === 'moved-focus') elsewhere.focus(); else fireEvent.pointerDown(elsewhere);
    await act(async () => { finish(); });
    expect(controller.getView().review.phase).toBe('review');
    expect(document.activeElement).toBe(departure === 'moved-focus' ? elsewhere : document.body);
    expect(port.prepare).not.toHaveBeenCalled();
  });

  it.each(['pagehide', 'blur', 'foreground'] as const)('%s retires a pending check and cannot revive it on return', async departure => {
    const { controller, port } = demonstrationWorkspaceFixtureV1();
    let finish!: () => void;
    vi.mocked(port.selectHistory).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ code: 'selected' }); }));
    const onDirectionReady = vi.fn();
    const mounted = render(<DemonstrationHistoryPanel controller={controller} onDirectionReady={onDirectionReady} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.open })); fireEvent.click(screen.getAllByRole('radio')[0]);
    const check = screen.getByRole('button', { name: RANGE_COPY.check }); check.focus(); fireEvent.click(check);
    if (departure === 'foreground') mounted.rerender(<DemonstrationHistoryPanel controller={controller} foreground={false} onDirectionReady={onDirectionReady} />);
    else act(() => { window.dispatchEvent(new Event(departure)); });
    expect(vi.mocked(port.selectHistory).mock.calls[0][2].aborted).toBe(true);
    expect(controller.getView()).toMatchObject({ open: false, stagedRange: null, checkedRange: null, working: true });
    mounted.rerender(<DemonstrationHistoryPanel controller={controller} onDirectionReady={onDirectionReady} />);
    await act(async () => { finish(); });
    expect(controller.getView()).toMatchObject({ open: false, stagedRange: null, checkedRange: null, working: false });
    expect(port.snapshot).not.toHaveBeenCalled(); expect(port.prepare).not.toHaveBeenCalled();
    expect(onDirectionReady).not.toHaveBeenCalled(); expect(document.activeElement).toBe(document.body);
  });
});
