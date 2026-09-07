// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createDemonstrationWorkspaceControllerV1, type DemonstrationWorkspacePortV1 } from './demonstrationWorkspaceController';
import { DemonstrationHistoryPanel } from './DemonstrationHistoryPanel';
import { FOLLOW_THIS_EDIT_COPY as COPY } from './followThisEditCopy';
afterEach(cleanup);
function setup() {
  const rows = [{ commandId: 'recent', label: 'Change effect parameter', count: 1 }, { commandId: 'older', label: 'Exposure <script>do not run</script>', count: 2 }];
  const port: DemonstrationWorkspacePortV1 = {
    listHistory: vi.fn(() => ({ listId: 'native-list', rows })),
    selectHistory: vi.fn<DemonstrationWorkspacePortV1['selectHistory']>(async () => ({ code: 'refused', reason: 'unsupported-span' })),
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
    expect(port.selectHistory).toHaveBeenCalledWith('native-list', 2, expect.any(AbortSignal));
    expect(port.prepare).not.toHaveBeenCalled();
  });
  it('closing returns to the same launcher without touching Ask text or native work', () => {
    const { port, controller } = setup(); render(<DemonstrationHistoryPanel controller={controller} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.open }));
    fireEvent.click(screen.getByRole('button', { name: COPY.cancel }));
    expect(screen.getByRole('button', { name: COPY.open })).toBeTruthy();
    expect(port.selectHistory).not.toHaveBeenCalled(); expect(port.prepare).not.toHaveBeenCalled();
  });
});
