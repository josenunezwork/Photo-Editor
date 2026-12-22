// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { operationNotificationPolicy, type EditorNotification } from '@/lib/platform/notifications';
import { EditorNoticeSeatContext } from '@/ui/layout/EditorNoticeSeat';
import { TooltipProvider } from '@/ui/primitives';

import { NotificationCenter } from './NotificationCenter';

afterEach(cleanup);

it('renders simultaneous notices in chrome and keeps their actions reachable there', () => {
  const run = vi.fn();
  const dismiss = vi.fn();
  const active: EditorNotification[] = [
    { ...operationNotificationPolicy(null, 'info'), createdAt: 1, id: 1, message: 'Saved.', tone: 'info' },
    { ...operationNotificationPolicy(null, 'error'), createdAt: 2, id: 2, message: 'Import failed.', tone: 'error', action: { label: 'Retry', run } },
  ];

  function Editor() {
    const [seat, setSeat] = useState<HTMLDivElement | null>(null);
    return (
      <TooltipProvider>
        <EditorNoticeSeatContext.Provider value={seat}>
          <div data-testid="notice-seat" ref={setSeat} />
          <section aria-label="Canvas workspace">
            <NotificationCenter active={active} history={[]} onClearHistory={vi.fn()} onDismiss={dismiss} />
          </section>
        </EditorNoticeSeatContext.Provider>
      </TooltipProvider>
    );
  }

  render(<Editor />);
  const notices = within(screen.getByTestId('notice-seat'));
  expect(notices.getByRole('group', { name: active[0]!.message })).toBeTruthy();
  expect(notices.getByRole('group', { name: active[1]!.message })).toBeTruthy();
  expect(screen.getByRole('region', { name: 'Canvas workspace' }).children).toHaveLength(0);
  fireEvent.click(notices.getByRole('button', { name: 'Retry' }));
  fireEvent.click(notices.getByRole('button', { name: 'Dismiss notification: ' + active[0]!.message }));
  expect(dismiss.mock.calls).toEqual([[2], [1]]);
  expect(run).toHaveBeenCalledOnce();
});
