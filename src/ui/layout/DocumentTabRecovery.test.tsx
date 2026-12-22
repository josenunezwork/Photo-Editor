// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentTabRecovery } from './DocumentTabRecovery';
import { DOCUMENT_TAB_RECOVERY_COPY as COPY } from './documentTabRecoveryCopy';
import type { DocumentTabRecoveryView } from './useDocumentTabRecovery';

const view: DocumentTabRecoveryView = {
  attempt: {}, action: 'close', targetId: 't1', heading: 'Couldn’t confirm “A” closed',
  reason: COPY.uncertain, disposition: 'unconfirmed', pending: false, blocked: false,
};

describe('DocumentTabRecovery', () => {
  afterEach(cleanup);
  it('shows a hidden warning icon and an icon-only Dismiss with an accessible name', () => {
    const onDismiss = vi.fn();
    const { container } = render(<DocumentTabRecovery view={view} onRetry={vi.fn()} onDismiss={onDismiss} />);
    const icon = container.querySelector('[data-document-tab-recovery-icon]');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    const button = screen.getByRole('button', { name: 'Dismiss' });
    fireEvent.focus(button);
    expect(screen.getByRole('tooltip').textContent).toBe('Dismiss');
    fireEvent.blur(button);
    expect(button.textContent).toBe('');
    expect(button.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    fireEvent.click(button);
    expect(onDismiss).toHaveBeenCalledWith(view);
  });
  it('leaves Try Again alone under the message, with Dismiss at the top corner', () => {
    render(<DocumentTabRecovery view={{ ...view, disposition: 'refused' }} onRetry={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.getByRole('button', { name: COPY.retry }).parentElement!.querySelectorAll('button')).toHaveLength(1);
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual([COPY.dismiss, COPY.retry]);
  });
  it('dismisses on Escape', () => {
    const onDismiss = vi.fn();
    render(<DocumentTabRecovery view={view} onRetry={vi.fn()} onDismiss={onDismiss} />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Dismiss' }), { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
  it('uses concrete next-step copy', () => {
    expect(COPY.heading('close', 'A', 'unconfirmed')).toBe('Couldn’t confirm “A” closed');
    const quarantined = COPY.reason({ disposition: 'unconfirmed', code: 'quarantined' } as never);
    expect(quarantined).toContain('Save a copy');
    expect(quarantined).toContain('reload');
    expect(quarantined).not.toMatch(/close/i);
    expect(COPY.reason({ disposition: 'refused', code: 'failure' } as never)).toBe('That didn’t work. Try again.');
  });
});
