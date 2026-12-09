import { describe, expect, it } from 'vitest';
import { localObjectModelMayAnswer } from '@/lib/automation/generalImage/methodLocalSubject';
import { unpackPreparedProjectClassical } from './projectPhotoPrepClassical';
import type { PreparedClassicalSubject } from './projectPhotoPrepStore';

const source = { width: 8, height: 8, rgba: new Uint8Array(8 * 8 * 4).fill(200) };
/** A busy, refused classical row exactly as main writes it today (no `quietBusy` key). */
const mainRow: PreparedClassicalSubject = {
  evidence: { confidence: 0, reason: 'no-subject', route: 'source-alpha', borderContact: 1 },
  alpha: null, workingAlpha: null, hasAlpha: false, busy: true,
};

describe('the prepared-classical cache carries the quiet busy reading', () => {
  it('reads a row written before the flag existed as busy and not quiet', () => {
    const classical = unpackPreparedProjectClassical(mainRow, source, false)!;
    expect(classical.busy).toBe(true);
    expect('quietBusy' in classical).toBe(false);
    expect(localObjectModelMayAnswer(classical)).toBe(false);
  });

  it('reads a quiet row as quiet, so the browser asks the object model as the CLI does', () => {
    const classical = unpackPreparedProjectClassical({ ...mainRow, quietBusy: true }, source, false)!;
    expect(classical.quietBusy).toBe(true);
    expect(localObjectModelMayAnswer(classical)).toBe(true);
  });

  it('ignores the flag on a row that is not busy, or one that is not literally true', () => {
    const notBusy = unpackPreparedProjectClassical({ ...mainRow, busy: false, quietBusy: true }, source, false)!;
    expect('quietBusy' in notBusy).toBe(false);
    const malformed = { ...mainRow, quietBusy: 'yes' } as unknown as PreparedClassicalSubject;
    expect('quietBusy' in unpackPreparedProjectClassical(malformed, source, false)!).toBe(false);
  });
});
