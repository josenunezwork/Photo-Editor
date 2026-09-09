// @vitest-environment jsdom

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useTextInputSplices, type TextInputMutationOutcome } from './useTextInputSplices';

function Harness({ mutationOutcome, mutationOutcomeFor, onMutation = vi.fn(), onRejected = vi.fn(), onCompositionChange = vi.fn(), onHistoryIntent = vi.fn(), value = 'ab' }: {
  readonly mutationOutcome?: TextInputMutationOutcome;
  readonly mutationOutcomeFor?: () => TextInputMutationOutcome;
  readonly onCompositionChange?: ReturnType<typeof vi.fn>;
  readonly onHistoryIntent?: ReturnType<typeof vi.fn>;
  readonly onMutation?: ReturnType<typeof vi.fn>;
  readonly onRejected?: ReturnType<typeof vi.fn>;
  readonly value?: string;
}) {
  const { ref } = useTextInputSplices({
    onCompositionChange,
    onHistoryIntent,
    onMutation: (mutation) => {
      onMutation(mutation);
      return mutationOutcomeFor?.() ?? mutationOutcome ?? { ok: true };
    },
    onRejected,
    value,
  });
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
    expect(onRejected).toHaveBeenCalledWith({ reason: 'unrepresentable-input', restoreSelection: { start: 0, end: 0, direction: 'none' }, restoreValue: 'ab' });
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

  it('keeps an accepted native edit when a later format intent arrives before React rerenders', () => {
    const { getByRole } = render(<Harness />);
    const input = getByRole('textbox') as HTMLTextAreaElement;
    input.setSelectionRange(1, 1);
    const insert = new Event('beforeinput', { bubbles: true }) as InputEvent;
    Object.defineProperties(insert, { inputType: { value: 'insertText' }, isComposing: { value: false } });
    input.dispatchEvent(insert);
    input.value = 'aXb';
    input.setSelectionRange(2, 2);
    fireEvent.input(input);
    const format = new Event('beforeinput', { bubbles: true, cancelable: true }) as InputEvent;
    Object.defineProperty(format, 'inputType', { value: 'formatBold' });
    input.dispatchEvent(format);
    expect(format.defaultPrevented).toBe(true);
    expect(input.value).toBe('aXb');
    expect(input.selectionStart).toBe(2);
  });

  it('restores the accepted draft before ending a composition whose final splice the host rejects', async () => {
    const onCompositionChange = vi.fn();
    const onRejected = vi.fn();
    const { getByRole } = render(<Harness mutationOutcome={{ ok: false, reason: 'unrepresentable-input', restoreSelection: { start: 1, end: 1, direction: 'none' }, restoreValue: 'ab' }} onCompositionChange={onCompositionChange} onRejected={onRejected} />);
    const input = getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.compositionStart(input);
    fireEvent.compositionEnd(input);
    input.setSelectionRange(1, 1);
    const before = new Event('beforeinput', { bubbles: true }) as InputEvent;
    Object.defineProperties(before, { inputType: { value: 'insertText' }, isComposing: { value: false } });
    input.dispatchEvent(before);
    input.value = 'aXb';
    input.setSelectionRange(2, 2);
    fireEvent.input(input);
    await Promise.resolve();
    expect(input.value).toBe('ab');
    expect(onRejected).toHaveBeenCalledWith(expect.objectContaining({ restoreValue: 'ab' }));
    expect(onCompositionChange.mock.calls.at(-1)?.[0]).toEqual({ phase: 'end', selection: { start: 1, end: 1, direction: 'none' }, value: 'ab' });
  });

  it('restores the pre-input selection with a refused native edit', () => {
    const { getByRole } = render(<Harness />);
    const input = getByRole('textbox') as HTMLTextAreaElement;
    input.setSelectionRange(1, 1);
    const before = new Event('beforeinput', { bubbles: true }) as InputEvent;
    Object.defineProperties(before, { inputType: { value: 'insertText' }, isComposing: { value: false } });
    input.dispatchEvent(before);
    input.value = 'aXbZ';
    input.setSelectionRange(2, 2);
    fireEvent.input(input);
    expect(input.value).toBe('ab');
    expect(input.selectionStart).toBe(1);
    expect(input.selectionEnd).toBe(1);
  });

  it('defaults a host refusal without a selection to the captured pre-input selection', () => {
    const { getByRole } = render(<Harness mutationOutcome={{ ok: false, reason: 'unrepresentable-input', restoreValue: 'ab' }} />);
    const input = getByRole('textbox') as HTMLTextAreaElement;
    input.setSelectionRange(1, 1);
    const before = new Event('beforeinput', { bubbles: true }) as InputEvent;
    Object.defineProperties(before, { inputType: { value: 'insertText' }, isComposing: { value: false } });
    input.dispatchEvent(before);
    input.value = 'aXb';
    input.setSelectionRange(2, 2);
    fireEvent.input(input);
    expect(input.value).toBe('ab');
    expect(input.selectionStart).toBe(1);
    expect(input.selectionEnd).toBe(1);
  });

  it('makes a host-restored value and selection the next accepted native checkpoint', () => {
    let mutationCount = 0;
    const { getByRole } = render(<Harness mutationOutcomeFor={() => {
      mutationCount += 1;
      return mutationCount === 1
        ? { ok: false, reason: 'unrepresentable-input', restoreValue: 'restored' }
        : { ok: true };
    }} value="abc" />);
    const input = getByRole('textbox') as HTMLTextAreaElement;
    input.setSelectionRange(1, 1);
    const rejectedBefore = new Event('beforeinput', { bubbles: true }) as InputEvent;
    Object.defineProperties(rejectedBefore, { inputType: { value: 'insertText' }, isComposing: { value: false } });
    input.dispatchEvent(rejectedBefore);
    input.value = 'aXbc';
    input.setSelectionRange(2, 2);
    fireEvent.input(input);
    expect(input.value).toBe('restored');
    expect(input.selectionStart).toBe(1);
    const format = new Event('beforeinput', { bubbles: true, cancelable: true }) as InputEvent;
    Object.defineProperty(format, 'inputType', { value: 'formatBold' });
    input.dispatchEvent(format);
    expect(input.selectionStart).toBe(1);
    const acceptedBefore = new Event('beforeinput', { bubbles: true }) as InputEvent;
    Object.defineProperties(acceptedBefore, { inputType: { value: 'insertText' }, isComposing: { value: false } });
    input.dispatchEvent(acceptedBefore);
    input.value = 'rYestored';
    input.setSelectionRange(2, 2);
    fireEvent.input(input);
    expect(mutationCount).toBe(2);
  });
});
