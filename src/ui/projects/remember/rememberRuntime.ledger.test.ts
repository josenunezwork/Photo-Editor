import { describe, expect, it } from 'vitest';
import * as ledger from '@/lib/automation/project/record/rememberLedger';
import { loadRememberLedger, NO_LEDGER } from './rememberRuntime';

describe('loadRememberLedger', () => {
  it('reaches the record ledger itself, not the empty stand-in', async () => {
    const port = await loadRememberLedger();
    expect(port).not.toBe(NO_LEDGER);
    expect(port.rememberOffers).toBe(ledger.rememberOffers);
    expect(port.rememberedTouches).toBe(ledger.rememberedTouches);
  });
});
