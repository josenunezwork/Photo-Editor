// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CentaurTurnCard } from './CentaurTurnCard';
import { AGENT_CENTAUR_CANCEL_COPY } from './copy';

afterEach(cleanup);

describe('CentaurTurnCard', () => {
  it('discloses the rollback loss before the human can open the window', () => {
    const onStartManualEdit = vi.fn();
    const onEndRun = vi.fn();
    render(
      <CentaurTurnCard
        intent="Paint the missing mask edge"
        onEndRun={onEndRun}
        onStartManualEdit={onStartManualEdit}
        state="centaur-turn-offered"
      />,
    );

    expect(onStartManualEdit).not.toHaveBeenCalled();
    expect(onEndRun).not.toHaveBeenCalled();
    const region = screen.getByRole('region', { name: 'Manual Step Needed' });
    expect(within(region).getByText('Agent’s Request')).toBeTruthy();
    expect(region.textContent).toContain('“Paint the missing mask edge”');
    const disclosure = within(region).getByText(/ends this run’s ability/);
    expect(disclosure.textContent).toContain('Rollback and step rewind');
    expect(disclosure.textContent).toContain('History');
    const start = within(region).getByRole('button', {
      name: 'Start Manual Edit',
    });
    expect(start.getAttribute('aria-describedby')).toBe(disclosure.id);
    expect(
      disclosure.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);

    fireEvent.click(start);
    fireEvent.click(within(region).getByRole('button', { name: 'End the Run' }));
    expect(onStartManualEdit).toHaveBeenCalledTimes(1);
    expect(onEndRun).toHaveBeenCalledTimes(1);
  });

  it('keeps Done and Cancel explicit while the manual window is open', () => {
    const onDone = vi.fn();
    const onCancel = vi.fn();
    render(
      <CentaurTurnCard
        onCancel={onCancel}
        onDone={onDone}
        state="centaur-turn-open"
      />,
    );

    expect(onDone).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    const region = screen.getByRole('region', {
      name: 'Manual Edit in Progress',
    });
    expect(region.textContent).toContain('Keep this document open');
    expect(region.textContent).toContain(
      AGENT_CENTAUR_CANCEL_COPY,
    );
    fireEvent.click(within(region).getByRole('button', { name: 'Done' }));
    fireEvent.click(
      within(region).getByRole('button', { name: 'Cancel Manual Step' }),
    );
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it.each([null, '', '   '])(
    'refuses to open a manual window without usable intent (%p)',
    (intent) => {
      const onStartManualEdit = vi.fn();
      const onEndRun = vi.fn();
      render(
        <CentaurTurnCard
          intent={intent}
          onEndRun={onEndRun}
          onStartManualEdit={onStartManualEdit}
          state="centaur-turn-offered"
        />,
      );

      const region = screen.getByRole('region', { name: 'Manual Step Needed' });
      expect(region.textContent).toContain('instead of guessing what to change');
      expect(
        within(region).queryByRole('button', { name: 'Start Manual Edit' }),
      ).toBeNull();
      fireEvent.click(
        within(region).getByRole('button', { name: 'End the Run' }),
      );
      expect(onStartManualEdit).not.toHaveBeenCalled();
      expect(onEndRun).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ['centaur-turn-recorded', 'Manual Step Recorded', 'recorded only'],
    ['centaur-turn-no-change', 'No Manual Change Detected', 'did not change'],
  ] as const)('renders %s as a non-interactive status', (state, title, detail) => {
    render(<CentaurTurnCard state={state} />);
    const status = screen.getByRole('status', { name: title });
    expect(status.textContent).toContain(detail);
    expect(status.textContent).toContain('Prepare a fresh exact preview');
    expect(within(status).queryByRole('button')).toBeNull();
  });
});
