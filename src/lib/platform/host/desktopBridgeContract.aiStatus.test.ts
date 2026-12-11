import { describe, expect, it } from 'vitest';

import { parseResponse } from './desktopBridgeContract';

// desk-ipcneedscheck: `ai.list` carries an optional, closed per-CLI status. An older shell omits it.
const reply = (clis: readonly Record<string, unknown>[]) => parseResponse('ai.list', { ok: true, value: { clis, local: [] } });

describe('ai.list per-CLI status', () => {
  it('accepts offered and needs-check and passes them through', () => {
    expect(reply([{ id: 'codex', version: '1', status: 'needs-check' }, { id: 'claude', version: '2', status: 'offered' }]))
      .toEqual({ ok: true, value: { clis: [{ id: 'codex', version: '1', status: 'needs-check' }, { id: 'claude', version: '2', status: 'offered' }], local: [] } });
  });

  it('refuses an unknown, empty, null or non-string status', () => {
    for (const status of ['checked', 'ok', '', 'NEEDS-CHECK', null, 1, true, { at: 'run' }]) {
      expect(reply([{ id: 'codex', version: '1', status }]).ok, String(status)).toBe(false);
    }
  });

  it('still parses an older reply without status, adding none', () => {
    const parsed = reply([{ id: 'codex', version: '1' }]);
    expect(parsed).toEqual({ ok: true, value: { clis: [{ id: 'codex', version: '1' }], local: [] } });
    expect(parsed.ok && Object.prototype.hasOwnProperty.call(parsed.value.clis[0], 'status')).toBe(false);
  });

  it('still refuses any other extra key next to status', () => {
    expect(reply([{ id: 'codex', version: '1', status: 'offered', path: '/opt/bin/codex' }]).ok).toBe(false);
  });
});
