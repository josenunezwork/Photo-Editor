import { act } from '@testing-library/react';
import { vi } from 'vitest';
import { START_HELD_AFTER_STOP_MS } from '@/ui/primitives/startHeldAfterStop';

/**
 * Lets the hold on a control that has just changed meaning in place run out (`useHeldAfterSwap`), as a person who reads
 * the new label before pressing does. Moves fake timers when the test has them, and waits for real otherwise.
 */
export async function passSwapHold(): Promise<void> {
  const ms = START_HELD_AFTER_STOP_MS + 50;
  await act(async () => {
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(ms);
    else await new Promise(resolve => { setTimeout(resolve, ms); });
  });
}
