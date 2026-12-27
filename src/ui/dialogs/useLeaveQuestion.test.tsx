// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LEAVE_QUESTION_COPY, useLeaveQuestion } from './useLeaveQuestion';

function Host({
  open,
  hasWork,
  title,
  body,
  onLeave,
}: {
  open: boolean;
  hasWork: boolean;
  title?: string;
  body: string;
  onLeave: () => void;
}) {
  const leave = useLeaveQuestion({ open, hasWork, title, body, onLeave });
  return (
    <>
      <button onClick={leave.ask} type="button">Try Close</button>
      {leave.question}
    </>
  );
}

afterEach(cleanup);

describe('useLeaveQuestion', () => {
  it('leaves at once when there is no work', () => {
    const onLeave = vi.fn();
    render(<Host body="Your 2 photos will not be kept." hasWork={false} onLeave={onLeave} open />);

    fireEvent.click(screen.getByRole('button', { name: 'Try Close' }));

    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('asks when there is work, Keep Working keeps the dialog open, and Close leaves once', async () => {
    const onLeave = vi.fn();
    render(<Host body="Your 12 photos and 3 own days will not be kept." hasWork onLeave={onLeave} open />);

    fireEvent.click(screen.getByRole('button', { name: 'Try Close' }));

    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(screen.getByText(LEAVE_QUESTION_COPY.createTitle)).toBeTruthy();
    expect(screen.getByText('Your 12 photos and 3 own days will not be kept.')).toBeTruthy();
    expect(onLeave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: LEAVE_QUESTION_COPY.cancelLabel }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(onLeave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Try Close' }));
    expect(screen.getByRole('alertdialog')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: LEAVE_QUESTION_COPY.confirmLabel }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('closes the question if the host closes for another reason', () => {
    const onLeave = vi.fn();
    const { rerender } = render(
      <Host body="Your 3 photos will not be kept." hasWork onLeave={onLeave} open title={LEAVE_QUESTION_COPY.saveTitle} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Try Close' }));
    expect(screen.getByRole('alertdialog')).toBeTruthy();

    rerender(<Host body="Your 3 photos will not be kept." hasWork onLeave={onLeave} open={false} title={LEAVE_QUESTION_COPY.saveTitle} />);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('restores focus inside the host dialog when Keep Working follows an outside click blur', async () => {
    const onLeave = vi.fn();
    function DialogHost() {
      const leave = useLeaveQuestion({ open: true, hasWork: true, body: 'Your 2 photos will not be kept.', onLeave });
      return (
        <>
          <div data-state="open" role="dialog">
            <button type="button">Choose Photos</button>
            <button onClick={leave.ask} type="button">Try Close</button>
          </div>
          {leave.question}
        </>
      );
    }

    render(<DialogHost />);
    const choose = screen.getByRole('button', { name: 'Choose Photos' });
    choose.focus();
    expect(document.activeElement).toBe(choose);

    // Simulate clicking the dimmed backdrop: focus drops to <body> before ask() opens the alertdialog.
    choose.blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(screen.getByRole('button', { name: 'Try Close' }));
    expect(screen.getByRole('alertdialog')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: LEAVE_QUESTION_COPY.cancelLabel }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(choose));
    expect(onLeave).not.toHaveBeenCalled();
  });
});
