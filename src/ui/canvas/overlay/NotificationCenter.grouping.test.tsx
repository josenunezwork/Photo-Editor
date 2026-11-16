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

it('shows a repeat count on the live error and keeps individual history entries', () => {
  const first = { ...operationNotificationPolicy(null, 'info'), createdAt: 1, id: 1, message: 'Failed', tone: 'error' as const };
  const second = { ...first, id: 2, ...operationNotificationPolicy(null, 'info'), createdAt: 2 };
  const dismiss = vi.fn();
  render(<NotificationCenter active={[{ ...second, count: 2 }]} history={[first, second]} onClearHistory={vi.fn()} onDismiss={dismiss} />);
  expect(screen.getByText(NOTIFICATION_CENTER_COPY.repeated(2))).toBeTruthy(); expect(screen.getByText('×2')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Recent notifications, 2 total/ }));
  expect(screen.getAllByText(first.message)).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification: ' + first.message }));
  expect(dismiss).toHaveBeenCalledWith(2);
});
