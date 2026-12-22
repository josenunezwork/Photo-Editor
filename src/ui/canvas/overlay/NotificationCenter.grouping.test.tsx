// @vitest-environment jsdom
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { NotificationCenter } from './NotificationCenter';
import { NOTIFICATION_CENTER_COPY } from './notificationCenterCopy';

vi.mock('@/ui/primitives', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => children,
  IconButton: ({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) => <button aria-label={label} onClick={onClick}>{children}</button>,
}));
afterEach(cleanup);

it('shows a repeat count on the live error and folds the repeats into one panel line', () => {
  const first = { ...operationNotificationPolicy(null, 'info'), createdAt: 1, id: 1, message: 'Failed', tone: 'error' as const };
  const second = { ...first, id: 2, ...operationNotificationPolicy(null, 'info'), createdAt: 2 };
  const dismiss = vi.fn();
  render(<NotificationCenter active={[{ ...second, count: 2 }]} history={[first, second]} onClearHistory={vi.fn()} onDismiss={dismiss} />);
  expect(screen.getByText(NOTIFICATION_CENTER_COPY.repeated(2))).toBeTruthy(); expect(screen.getByText('×2')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Recent notifications, 1 total/ }));
  expect(screen.getAllByText(first.message + '.')).toHaveLength(2);
  expect(screen.getAllByText('×2')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification: ' + first.message }));
  expect(dismiss).toHaveBeenCalledWith(2);
});

it('keeps live toasts on the Hub and restores the bell with its history closed in the editor', () => {
  const notice = { ...operationNotificationPolicy(null, 'info'), createdAt: 1, id: 1, message: 'Added photos', tone: 'info' as const };
  const props = { active: [notice], history: [notice], onClearHistory: vi.fn(), onDismiss: vi.fn() };
  const { rerender } = render(<NotificationCenter {...props} />);
  const bell = { name: /Recent notifications, 1 total/ };
  fireEvent.click(screen.getByRole('button', bell));
  expect(screen.getByRole('region', { name: 'Recent notifications' })).toBeTruthy();

  rerender(<NotificationCenter {...props} historyVisible={false} />);
  expect(screen.getByText(notice.message + '.')).toBeTruthy();
  expect(screen.queryByRole('button', bell)).toBeNull();

  rerender(<NotificationCenter {...props} />);
  expect(screen.getByRole('button', bell)).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Recent notifications' })).toBeNull();
});

it('ends a toast with a full stop only when it stops on a letter or digit', () => {
  const base = operationNotificationPolicy(null, 'info');
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['Cleared recent colors', 'Cleared recent colors.'], ['Deleted the custom brush tip.', 'Deleted the custom brush tip.'],
    ['Layer 2', 'Layer 2.'], ['Really?', 'Really?'], ['Saved…', 'Saved…'],
  ];
  for (const [message, shown] of cases) {
    const notice = { ...base, createdAt: 1, id: 1, message, tone: 'info' as const };
    const view = render(<NotificationCenter active={[notice]} history={[]} onClearHistory={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.getByText(shown)).toBeTruthy();
    view.unmount();
  }
});
