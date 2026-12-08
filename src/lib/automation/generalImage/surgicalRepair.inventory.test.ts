import { describe, expect, it, vi } from 'vitest';
import type { DamageInput } from './damageDetectors';
import type { HardwareInventoryAudit, HardwareInventoryAuditStats } from './throughInkHardware';

// The paid-candidate refusals on lattice and unaudited inventory each get a dedicated case: the real audit runs,
// and only the one stat under test is raised on the post-candidate audit.
let raise: Partial<Record<keyof HardwareInventoryAuditStats, number>> | null = null;
vi.mock('./throughInkHardware', async importOriginal => {
  const actual = await importOriginal<typeof import('./throughInkHardware')>();
  return {
    ...actual,
    auditHardwareInventory: (...args: Parameters<typeof actual.auditHardwareInventory>): HardwareInventoryAudit => {
      const audit = actual.auditHardwareInventory(...args);
      if (!raise) return audit;
      const stats = { ...audit.stats };
      for (const [key, by] of Object.entries(raise) as [keyof HardwareInventoryAuditStats, number][]) {
        (stats as Record<string, number>)[key] = (stats[key] as number) + by;
      }
      return { ...audit, stats };
    },
  };
});

const { repairSurgicalDamage, validatePaidSurgicalRepair } = await import('./surgicalRepair');
const { auditHardwareInventory } = await import('./throughInkHardware');

/** An occluded rail the local operator cannot rebuild, and an anti-aliased paid rebuild the witnesses accept. */
function occludedRail() {
  const rw = 48, rh = 32;
  const idx = (x: number, y: number) => y * rw + x;
  const sourceData = new Uint8Array(rw * rh * 4).fill(255);
  const draftData = new Uint8Array(rw * rh * 4).fill(255);
  for (let y = 14; y <= 18; y++) for (let x = 0; x < rw; x++) {
    sourceData.set([90, 90, 90, 255], idx(x, y) * 4);
    draftData.set([90, 90, 90, 255], idx(x, y) * 4);
  }
  const markCore = new Uint8Array(rw * rh);
  for (let y = 12; y <= 20; y++) for (let x = 16; x <= 31; x++) {
    markCore[idx(x, y)] = 255;
    sourceData.set([220, 60, 60, 255], idx(x, y) * 4);
  }
  for (let y = 14; y <= 18; y++) for (let x = 11; x <= 36; x++) draftData.set([255, 255, 255, 255], idx(x, y) * 4);
  const input: DamageInput = {
    source: { width: rw, height: rh, data: sourceData },
    draft: { width: rw, height: rh, data: draftData },
    markCore, sourceExclusion: markCore.slice(), authorizedWriteMask: new Uint8Array(rw * rh).fill(255), sigmaFlat: 0,
  };
  const local = repairSurgicalDamage(input);
  const evidence = local.paidRepair!;
  const checkpoint = local.raster;
  const candidate = { ...checkpoint, data: checkpoint.data.slice() };
  for (let p = 0; p < evidence.finding.defectSubMask.length; p++) {
    if (!evidence.finding.defectSubMask[p]) continue;
    const y = Math.floor(p / rw);
    const v = y === 14 || y === 18 ? 120 : 90;
    candidate.data.set([v, v, v], p * 4);
  }
  const checkpointInventory = auditHardwareInventory({
    source: input.source, draft: checkpoint, authorizedWriteMask: input.authorizedWriteMask, overlayMask: markCore,
  });
  return { checkpoint, candidate, evidence: { ...evidence, checkpointInventory } };
}

describe('paid surgical candidate: hardware-inventory refusals', () => {
  it.each([
    ['latticeRemoved', 'removes repeated hardware the source showed'],
    ['latticeAdded', 'adds hardware on a lattice site the source showed blank'],
    ['unaudited', 'cannot be audited'],
  ] as const)('refuses a candidate whose audit reports %s (it %s)', (stat, _why) => {
    const { checkpoint, candidate, evidence } = occludedRail();
    raise = null;
    expect(validatePaidSurgicalRepair(checkpoint, candidate, evidence, []), 'the clean candidate is admitted').not.toBeNull();
    raise = { [stat]: 1 };
    try {
      expect(validatePaidSurgicalRepair(checkpoint, candidate, evidence, [])).toBeNull();
    } finally {
      raise = null;
    }
  });

  it('refuses without inventory evidence only when the evidence names a source and write mask', () => {
    const { checkpoint, candidate, evidence } = occludedRail();
    raise = { unaudited: 1 };
    try {
      // With no source the audit cannot run here; the flow refuses such evidence before any paid call.
      const { source: _source, authorizedWriteMask: _mask, ...bare } = evidence;
      expect(validatePaidSurgicalRepair(checkpoint, candidate, bare, [])).not.toBeNull();
      expect(validatePaidSurgicalRepair(checkpoint, candidate, evidence, [])).toBeNull();
    } finally {
      raise = null;
    }
  });
});
