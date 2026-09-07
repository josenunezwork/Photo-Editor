import { describe, expect, it } from 'vitest';
import { admitCreativePartnerResourcesV1, type CreativePartnerResourceAdmissionInputV1 } from './resourceAdmission';
const MiB = 1024 * 1024;
function budget(): CreativePartnerResourceAdmissionInputV1 { return { width: 6000, height: 4000, maxTextureSize: 8192, scope: 'whole-photo', qualifiedPixels: { wholePhoto: 24_000_000, regional: 3_000_000 }, workingBytes: 128 * MiB, otherProofBytes: 384 * MiB, gpuWorkingBytes: 384_000_000, gpuAvailableBytes: 384_000_000, documentBytes: 384_000_000, historyBytes: 0, otherTabsBytes: 0 }; }
describe('resource admission keeps independent ceilings', () => {
  it('requires a host-qualified scope even when dimensions and bytes fit', () => {
    expect(admitCreativePartnerResourcesV1(budget()).admitted).toBe(true);
    expect(admitCreativePartnerResourcesV1({ ...budget(), scope: 'regional' }).reason).toBe('unqualified-scope');
    expect(admitCreativePartnerResourcesV1({ ...budget(), qualifiedPixels: { wholePhoto: 3_000_000, regional: 3_000_000 } }).reason).toBe('unqualified-scope');
  });
  it('does not spend the 1 GiB session budget to bypass the 512 MiB tab lifecycle', () => {
    const rejected = admitCreativePartnerResourcesV1({ ...budget(), documentBytes: 772_435_456 });
    expect(rejected.reason).toBe('tab-lifecycle'); expect(rejected.sessionBytes).toBeLessThan(1024 * MiB);
    expect(admitCreativePartnerResourcesV1({ ...budget(), documentBytes: 512 * MiB, otherTabsBytes: 512 * MiB }).admitted).toBe(true);
    expect(admitCreativePartnerResourcesV1({ ...budget(), documentBytes: 512 * MiB, otherTabsBytes: 512 * MiB + 1 }).reason).toBe('session');
  });
  it.each([
    [{ workingBytes: 128 * MiB + 1 }, 'proof-working'], [{ otherProofBytes: 384 * MiB + 1 }, 'proof-total'],
    [{ gpuAvailableBytes: 0 }, 'gpu-reservation'], [{ maxTextureSize: 4096 }, 'dimensions'],
    [{ historyBytes: Number.MAX_SAFE_INTEGER }, 'invalid-budget'], [{ documentBytes: -1 }, 'invalid-budget'],
  ] as const)('refuses an exceeded independent allowance %j', (patch, reason) => expect(admitCreativePartnerResourcesV1({ ...budget(), ...patch }).reason).toBe(reason));
  it('rejects accessor-supplied accounting without invoking the accessor', () => {
    let called = false;
    const value = { ...budget(), get documentBytes() { called = true; return 0; } };
    expect(admitCreativePartnerResourcesV1(value).reason).toBe('invalid-budget'); expect(called).toBe(false);
  });
});
