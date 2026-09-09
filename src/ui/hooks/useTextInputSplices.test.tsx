// @vitest-environment jsdom

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useTextInputSplices } from './useTextInputSplices';

function Harness({ onMutation = vi.fn(), onRejected = vi.fn(), onCompositionChange = vi.fn(), onHistoryIntent = vi.fn(), value = 'ab' }: {
  readonly onCompositionChange?: ReturnType<typeof vi.fn>;
  readonly onHistoryIntent?: ReturnType<typeof vi.fn>;
  readonly onMutation?: ReturnType<typeof vi.fn>;
  readonly onRejected?: ReturnType<typeof vi.fn>;
  readonly value?: string;
}) {
  const { ref } = useTextInputSplices({ onCompositionChange, onHistoryIntent, onMutation, onRejected, value });
  return <textarea aria-label="Edit text" defaultValue={value} ref={ref} />;
}

afterEach(cleanup);

describe('useTextInputSplices', () => {
  it('reads native beforeinput and input events from the textarea node', () => {
    const onMutation = vi.fn();
    const { getByRole } = render(<Harness onMutation={onMutation} />);
    const input = getByRole('textbox') as HTMLTextAreaElement;
    input.setSelectionRange(1, 1);
    const before = new Event('beforeinput', { bubbles: true, cancelable: true }) as InputEvent;
    Object.defineProperties(before, { inputType: { value: 'insertText' }, isComposing: { value: false } });
    input.dispatchEvent(before);
    input.value = 'aXb';
    input.setSelectionRange(2, 2);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(onMutation).toHaveBeenCalledWith(expect.objectContaining({ afterValue: 'aXb', splice: { start: 1, end: 1, insert: 'X' } }));
  });

  it('restores the controlled value when input arrives without a matching beforeinput', () => {
    const onRejected = vi.fn();
    const { getByRole } = render(<Harness onRejected={onRejected} />);
    const input = getByRole('textbox') as HTMLTextAreaElement;
    input.value = 'changed';
    fireEvent.input(input);
    expect(input.value).toBe('ab');
    expect(onRejected).toHaveBeenCalledWith({ reason: 'unrepresentable-input', restoreValue: 'ab' });
  });

  it('emits a composition start and a deferred end when no final input follows', async () => {
    const onCompositionChange = vi.fn();
    const { getByRole } = render(<Harness onCompositionChange={onCompositionChange} />);
    const input = getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.compositionStart(input);
    fireEvent.compositionEnd(input);
    await Promise.resolve();
    expect(onCompositionChange.mock.calls.map(([change]) => change.phase)).toEqual(['start', 'end']);
  });

  it('prevents browser history and reports an intent without emitting a mutation', () => {
    const onHistoryIntent = vi.fn();
    const onMutation = vi.fn();
    const { getByRole } = render(<Harness onHistoryIntent={onHistoryIntent} onMutation={onMutation} />);
    const input = getByRole('textbox') as HTMLTextAreaElement;
    const before = new Event('beforeinput', { bubbles: true, cancelable: true }) as InputEvent;
    Object.defineProperty(before, 'inputType', { value: 'historyUndo' });
    input.dispatchEvent(before);
    expect(before.defaultPrevented).toBe(true);
    expect(onHistoryIntent).toHaveBeenCalledWith('undo');
    expect(onMutation).not.toHaveBeenCalled();
  });
});
