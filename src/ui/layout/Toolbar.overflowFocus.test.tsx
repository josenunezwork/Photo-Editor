// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface TestDropdownItem {
  checked?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  label: string;
  onSelect?: () => unknown;
  shortcut?: string;
}

function TestDropdown({
  items,
  trigger,
  triggerDisabled = false,
  triggerDisabledLabel,
  triggerTooltip,
}: {
  items: TestDropdownItem[];
  trigger: ReactNode;
  triggerDisabled?: boolean;
  triggerDisabledLabel?: string;
  triggerTooltip?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const triggerNode = triggerDisabled ? (
    <span aria-disabled="true" aria-label={triggerDisabledLabel} role="button">{trigger}</span>
  ) : (
    <span onClick={() => setOpen((current) => !current)}>{trigger}</span>
  );

  return (
    <div>
      {triggerNode}
      {triggerTooltip ? <span role="tooltip">{triggerTooltip}</span> : null}
      {open ? items.map((item) => (
        <button
          aria-checked={item.checked}
          aria-label={item.disabledReason ? `${item.label}. ${item.disabledReason}` : item.label}
          data-shortcut={item.shortcut}
          disabled={item.disabled}
          key={item.label}
          onClick={() => item.onSelect?.()}
          role="menuitemradio"
          type="button"
        >
          {item.label}
        </button>
      )) : null}
    </div>
  );
}

vi.mock('@/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives')>()),
  Dropdown: TestDropdown,
  Tooltip: ({ children, content }: { children: ReactNode; content: ReactNode }) => (
    <span>
      {children}
      <span role="tooltip">{content}</span>
    </span>
  ),
}));

import {
  DEFAULT_BACKGROUND_COLOR,
  DEFAULT_FOREGROUND_COLOR,
  useEditorStore,
} from '@/state/editorStore';
import { createBlankDocument } from '@/model/Document';
import { TOOLBAR_COPY } from './toolbarCopy';
import { Toolbar } from './Toolbar';

Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
  configurable: true,
  value: vi.fn(),
});

beforeEach(() => {
  useEditorStore.setState({
    activeTool: 'move',
    backgroundColor: DEFAULT_BACKGROUND_COLOR,
    document: null,
    experienceMode: 'pro',
    foregroundColor: DEFAULT_FOREGROUND_COLOR,
  });
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({
    activeTool: 'move',
    backgroundColor: DEFAULT_BACKGROUND_COLOR,
    document: null,
    experienceMode: 'pro',
    foregroundColor: DEFAULT_FOREGROUND_COLOR,
  });
  vi.clearAllMocks();
});

function setScrollMetrics(
  element: HTMLElement,
  metrics: { clientHeight: number; scrollHeight: number; scrollTop: number },
) {
  for (const [key, value] of Object.entries(metrics)) {
    Object.defineProperty(element, key, { configurable: true, value, writable: true });
  }
}

describe('rail overflow arrows keep keyboard focus at the end of the scroll', () => {
  it('stays focused, enabled and aria-disabled at the bottom, and a click there scrolls nothing', () => {
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Overflow focus') });
    render(<Toolbar />);
    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const scrollBy = vi.fn();
    (toolbar as HTMLElement & { scrollBy: typeof scrollBy }).scrollBy = scrollBy;

    setScrollMetrics(toolbar, { clientHeight: 490, scrollHeight: 1036, scrollTop: 0 });
    fireEvent.scroll(toolbar);
    const next = screen.getByRole('button', { name: TOOLBAR_COPY.next }) as HTMLButtonElement;
    next.focus();
    expect(globalThis.document.activeElement).toBe(next);

    setScrollMetrics(toolbar, { clientHeight: 490, scrollHeight: 1036, scrollTop: 546 });
    fireEvent.scroll(toolbar);

    expect(globalThis.document.activeElement).toBe(next);
    expect(next.disabled).toBe(false);
    expect(next.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(next);
    expect(scrollBy).not.toHaveBeenCalled();

    const previous = screen.getByRole('button', { name: TOOLBAR_COPY.previous }) as HTMLButtonElement;
    expect(previous.disabled).toBe(false);
    expect(previous.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(previous);
    expect(scrollBy).toHaveBeenCalledTimes(1);
  });

  it('the previous arrow is aria-disabled at the top and its click scrolls nothing', () => {
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Overflow focus top') });
    render(<Toolbar />);
    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const scrollBy = vi.fn();
    (toolbar as HTMLElement & { scrollBy: typeof scrollBy }).scrollBy = scrollBy;
    setScrollMetrics(toolbar, { clientHeight: 490, scrollHeight: 1036, scrollTop: 0 });
    fireEvent.scroll(toolbar);
    const previous = screen.getByRole('button', { name: TOOLBAR_COPY.previous }) as HTMLButtonElement;
    expect(previous.disabled).toBe(false);
    expect(previous.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(previous);
    expect(scrollBy).not.toHaveBeenCalled();
  });
});

describe('Essentials More tools trigger arrows', () => {
  it('ArrowUp moves focus to the last direct tool', () => {
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'More up'), experienceMode: 'essentials' });
    render(<Toolbar />);
    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const trigger = screen.getByRole('button', { name: 'More tools' });
    const directTools = within(toolbar).getAllByRole('button').filter((button) => (
      button.getAttribute('aria-label')?.includes(' tool, shortcut ') ?? false
    ));
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    expect(globalThis.document.activeElement).toBe(directTools[directTools.length - 1]);
  });
});
