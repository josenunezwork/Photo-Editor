import { expect, it } from 'vitest';

import { installPrototypePoison } from '@/test/prototypePoison';
import { createCanvasActionOutcome } from '@/ui/canvas/CanvasActionsContext';

it('an awaited canvas outcome never reads an inherited then', async () => {
  const poison = installPrototypePoison();
  const boundary = async () => createCanvasActionOutcome({ documentRevisionAfter: 1, documentRevisionBefore: 1, reason: 'no-op', sideEffect: 'document', status: 'no-op' });
  try {
    const outcome = await boundary();
    expect(outcome.status).toBe('no-op');
    expect(Object.getPrototypeOf(outcome)).toBeNull();
    expect(Object.isFrozen(outcome)).toBe(true);
    expect(poison.productThenReads()).toHaveLength(0);
  } finally {
    poison.restore();
  }
});
