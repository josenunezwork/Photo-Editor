// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/ui/primitives', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { LocalAgentRunShortcut } from './LocalAgentRunShortcut';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';

afterEach(cleanup);

describe('LocalAgentRunShortcut', () => {
  it('exposes the Ask opener without changing the stable chrome marker', async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(<LocalAgentRunShortcut onOpen={onOpen} />);

    const shortcut = screen.getByRole('button', { name: ASK_ENTRY_COPY.open });
    expect(shortcut.getAttribute('data-agent-run-topbar-shortcut')).not.toBeNull();
    await user.click(shortcut);

    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('keeps compact chrome while reserving a 44px hit surface and the short-mobile label band', () => {
    render(<LocalAgentRunShortcut onOpen={vi.fn()} />);

    const shortcut = screen.getByRole('button', { name: ASK_ENTRY_COPY.open }) as HTMLButtonElement;
    expect(shortcut).not.toBeNull();
    if (!shortcut) throw new Error('Expected the local Agent Run shortcut');
    expect(shortcut.className).toContain('h-7');
    expect(shortcut.className).toContain('w-7');
    expect(shortcut.className).toContain('mx-2');
    expect(shortcut.className).toContain('before:-inset-2');
    expect(shortcut.className).toContain("before:content-['']");
    expect(shortcut.className).toContain('min-[360px]:max-[479px]:w-auto');
    expect(shortcut.className).toContain('min-[1180px]:w-auto');

    const label = shortcut.querySelector('span');
    expect(label).not.toBeNull();
    if (!label) throw new Error('Expected the Agent Run label');
    expect(label.className).toContain('min-[360px]:max-[479px]:inline');
    expect(label.className).toContain('min-[1180px]:inline');
  });

  it('keeps a live legacy run from being displaced', async () => {
    const onOpen = vi.fn();
    render(<LocalAgentRunShortcut onOpen={onOpen} disabled />);
    // Refused, so the name carries the reason — the tooltip that used to hold it sits on a
    // disabled button no pointer and no keyboard can reach.
    await userEvent.click(screen.getByRole('button', {
      name: ASK_ENTRY_COPY.open + '. ' + ASK_ENTRY_COPY.legacyBusy,
    }));
    expect(onOpen).not.toHaveBeenCalled();
  });
});
