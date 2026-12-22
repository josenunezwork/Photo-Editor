// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectFlagBadge } from './ProjectFlagBadge';

afterEach(cleanup);

describe('ProjectFlagBadge', () => {
  it('draws Pick as a 16 px accent circle with a tick, and keeps the word for assistive tech', () => {
    const { container } = render(<ProjectFlagBadge flag="pick" label="Pick" />);
    const badge = container.querySelector<HTMLElement>('[data-project-doc-flag-badge="pick"]')!;
    expect(badge.classList).toContain('h-4');
    expect(badge.classList).toContain('w-4');
    expect(badge.classList).toContain('rounded-full');
    expect(badge.classList).toContain('border-action-border');
    expect(badge.classList).toContain('bg-action');
    expect(badge.querySelector('svg')).not.toBeNull();
    expect(badge.querySelector('.sr-only')?.textContent).toBe('Pick');
    expect(badge.textContent).toBe('Pick');
  });
  it('draws Reject as a 16 px danger circle with a cross', () => {
    const { container } = render(<ProjectFlagBadge flag="reject" label="Reject" />);
    const badge = container.querySelector<HTMLElement>('[data-project-doc-flag-badge="reject"]')!;
    expect(badge.classList).toContain('h-4');
    expect(badge.classList).toContain('border-danger-action');
    expect(badge.classList).toContain('bg-danger-action');
    expect(badge.querySelector('.sr-only')?.textContent).toBe('Reject');
  });
});
