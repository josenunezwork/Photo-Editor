// @vitest-environment jsdom

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useTextInputSplices } from './useTextInputSplices';

function Harness({ onMutation = vi.fn(), onRejected = vi.fn(), onCompositionChange = vi.fn(), value = 'ab' }: {
  readonly onCompositionChange?: ReturnType<typeof vi.fn>;
  readonly onMutation?: ReturnType<typeof vi.fn>;
  readonly onRejected?: ReturnType<typeof vi.fn>;
  readonly value?: string;
}) {
  const handlers = useTextInputSplices({ onCompositionChange, onMutation, onRejected, value });
  return <textarea aria-label="Edit text" defaultValue={value} {...handlers} />;
}

afterEach(cleanup);

describe('useTextInputSplices', () => {
  it('restores the controlled value when input arrives without a matching beforeinput', () => {
    const onRejected = vi.fn();
    const { getByRole } = render(<Harness onRejected={onRejected} />);
    const input = getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'changed' } });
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
});
