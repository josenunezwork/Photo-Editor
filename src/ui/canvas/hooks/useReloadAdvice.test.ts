import { expect, it } from 'vitest';

import type { RecoveryInventoryReadResult } from '@/lib/platform/lazySessionRecovery';
import { engineDegradedState } from '@/ui/canvas/engineErrorCopy';

import { reloadAdvised } from './useReloadAdvice';

it('sends nobody to Reload for a recovery copy that is not there', async () => {
  const shown = engineDegradedState();
  let onDevice: string[] = [];
  const advised = (unsaved: string[], status: RecoveryInventoryReadResult['status'] = 'read', landing: string[] = []) => reloadAdvised(
    shown, () => unsaved,
    async () => { onDevice = [...onDevice, ...landing]; },
    async () => ({ status, sessions: onDevice.map((tabId) => ({ tabId })) }) as RecoveryInventoryReadResult,
  );

  const none = await advised(['a']);
  expect(none.kind).toBe(shown.kind);
  expect(none.body).not.toBe(shown.body);
  expect(await advised(['a'], 'unavailable')).toEqual(none);
  // Whoever cannot read the copies does not say that they are lost.
  expect(await advised(['a'], 'unconfirmed')).toBe(shown);
  // A copy that was on its way counts.
  expect(await advised(['a'], 'read', ['a'])).toBe(shown);
  expect([shown.body, none.body]).not.toContain((await advised(['a', 'b'])).body);
  expect([shown.body, none.body]).not.toContain((await advised([])).body);
});
