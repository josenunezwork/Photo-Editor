// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProjectDocumentOpenStatus } from './ProjectDocumentOpenStatus';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';
import type { ProjectDocumentOpenStatusValue } from './useProjectDocumentOpenWorkflow';

const target = { projectId: 'p1', projectName: 'Spring', refId: 'r1', title: 'Front', refIdentity: 'id-r1' };
const status = (phase: ProjectDocumentOpenStatusValue['phase']): ProjectDocumentOpenStatusValue => ({ target, phase });

afterEach(cleanup);

function retryButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: PROJECT_DETAIL_COPY.openRetry }) as HTMLButtonElement;
}

describe('ProjectDocumentOpenStatus', () => {
  it('keeps keyboard focus on Retry through a pending attempt that is refused again', async () => {
    const onRetry = vi.fn();
    const props = { busy: false, onRetry, onDismiss: vi.fn() };
    const view = render(<ProjectDocumentOpenStatus {...props} status={status('refused')} />);
    act(() => retryButton().focus());
    expect(document.activeElement).toBe(retryButton());
    view.rerender(<ProjectDocumentOpenStatus {...props} status={status('pending')} />);
    expect(retryButton().getAttribute('aria-disabled')).toBe('true');
    view.rerender(<ProjectDocumentOpenStatus {...props} status={status('refused')} />);
    expect(document.activeElement).toBe(retryButton());
    expect(retryButton().getAttribute('aria-disabled')).toBe('false');
  });

  it('leaves a refusal to the notice that says its reason, and reads every other state itself', () => {
    const props = { busy: false, onRetry: vi.fn(), onDismiss: vi.fn() };
    const view = render(<ProjectDocumentOpenStatus {...props} status={status('refused')} />);
    expect(screen.getByRole('status').getAttribute('aria-live')).toBe('off');
    for (const phase of ['pending', 'not-opened', 'unavailable'] as const) {
      view.rerender(<ProjectDocumentOpenStatus {...props} status={status(phase)} />);
      expect(screen.getByRole('status').getAttribute('aria-live')).toBe('polite');
    }
  });

  it('refocuses Retry when the pending attempt ends with focus lost to the page', () => {
    const props = { busy: false, onRetry: vi.fn(), onDismiss: vi.fn() };
    const view = render(<ProjectDocumentOpenStatus {...props} status={status('pending')} />);
    expect(document.activeElement).toBe(document.body);
    view.rerender(<ProjectDocumentOpenStatus {...props} status={status('not-opened')} />);
    expect(document.activeElement).toBe(retryButton());
  });

  it('does not steal focus the person moved elsewhere during the attempt', () => {
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    const props = { busy: false, onRetry: vi.fn(), onDismiss: vi.fn() };
    const view = render(<ProjectDocumentOpenStatus {...props} status={status('pending')} />);
    outside.focus();
    view.rerender(<ProjectDocumentOpenStatus {...props} status={status('refused')} />);
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it('offers only Dismiss when the photo is no longer available', () => {
    render(<ProjectDocumentOpenStatus busy={false} onDismiss={vi.fn()} onRetry={vi.fn()} status={status('unavailable')} />);
    expect(screen.queryByRole('button', { name: PROJECT_DETAIL_COPY.openRetry })).toBeNull();
    expect(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.openDismiss })).toBeTruthy();
  });

  it('marks a busy or pending Retry aria-disabled and ignores clicks on it', async () => {
    const onRetry = vi.fn();
    const user = userEvent.setup();
    const view = render(<ProjectDocumentOpenStatus busy onDismiss={vi.fn()} onRetry={onRetry} status={status('refused')} />);
    expect(retryButton().getAttribute('aria-disabled')).toBe('true');
    expect(retryButton().disabled).toBe(false);
    await user.click(retryButton());
    expect(onRetry).not.toHaveBeenCalled();
    view.rerender(<ProjectDocumentOpenStatus busy={false} onDismiss={vi.fn()} onRetry={onRetry} status={status('pending')} />);
    await user.click(retryButton());
    expect(onRetry).not.toHaveBeenCalled();
    view.rerender(<ProjectDocumentOpenStatus busy={false} onDismiss={vi.fn()} onRetry={onRetry} status={status('refused')} />);
    await user.click(retryButton());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
