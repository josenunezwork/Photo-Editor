import { describe, expect, it, vi } from 'vitest';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { compileRoleProgramToLayerProgram } from '@/lib/automation/generalImage/roleProgram';
import { recordedRoleProgramsNamedV1 } from '@/ui/projects/recorded-lazy/projectRunAutomationPrograms';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from './recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from './recordedAutomationTypes';
import { planRecordedReplayV1 } from './recordedReplay';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { buildRecordedStepContextV1 } from './recordedStepContext';

const S = 1000;
type Draw = (m: Uint8Array) => void;
const rect = (x0: number, y0: number, x1: number, y1: number): Draw => (m) => {
  for (let y = Math.max(0, y0); y < Math.min(S, y1); y++) m.fill(255, y * S + Math.max(0, x0), y * S + Math.min(S, x1));
};
const mask = (...draws: Draw[]) => { const m = new Uint8Array(S * S); for (const d of draws) d(m); return m; };
function facts(parts: Readonly<Record<string, Uint8Array>>) {
  const masks = new Map(Object.entries(parts));
  const ids = [...masks.keys()];
  const atlas: PartAtlas = {
    workingSize: { width: S, height: S }, nativeSize: { width: S, height: S },
    getMask: (ref) => ('part' in ref ? masks.get(ref.part) ?? null : null),
    isReliable: () => true, listPicks: () => ids.map((_, i) => i + 1), listParts: () => ids, getPartMeta: () => null,
  };
  const document = { width: S, height: S, layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: S, height: S } }] };
  return { sourceSha256: 'd'.repeat(64), atlas, context: buildRecordedStepContextV1(document, null, atlas) };
}
const stepWhere = (where: unknown) => ({
  id: 's1', say: 'Brighten', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where }, status: 'decided',
}) as unknown as RecordedStepV1;
const automationOf = (steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[], name: string): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id: 'a-' + name, name, createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints, steps });
function storageWith(rows: readonly RecordedAutomationV1[]) {
  const map = new Map([[RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify(rows)]]);
  return { getItem: (key: string) => map.get(key) ?? null, setItem: vi.fn(), removeItem: vi.fn() };
}
const HOLD = { kind: 'hold-if', role: 'subject', count: 'more-than-one' } as RecordedConstraintV1;
const held = automationOf([stepWhere({ role: 'subject' })], [HOLD], 'Hold');
const heldOne = automationOf([stepWhere({ role: 'subject', selection: 'one' })], [HOLD], 'HoldOne');
type Photo = ReturnType<typeof facts>;
const tryOn = (a: RecordedAutomationV1, p: Photo) => planRecordedReplayV1(compileRecordedForReplayV1(a), p);
const projectHeld = (a: RecordedAutomationV1, p: Photo) =>
  recordedRoleProgramsNamedV1(a.name, storageWith([a])).map((row) => {
    const r = compileRoleProgramToLayerProgram(row.program, { sourceSha256: p.sourceSha256, atlas: p.atlas, tier: 'browser-only' });
    return (r.ambiguousRoles ?? []).includes('subject') && r.missingRequiredRoles.includes('subject');
  });

// F6 (rec-holdif audit): subject parts that alias one product (same pixels, or one inside the other) count once;
// parts that are really two products are held. Try-on and the project route must agree on every case.
const block = rect(300, 200, 700, 700);
const left = rect(100, 300, 400, 700), right = rect(600, 300, 900, 700);
// Pending: these need roleProgram.ts (subjectProductsV1) and recordedCompile.ts (instancesOf at the hold-one steps),
// which this lane was not granted. `RED` holds the cases that fail on main; flip each to `it` when it is fixed.
const RED = process.env.ALIASPARTS_EXPECT_FIXED === '1' ? it : it.fails;

const heldOn = (a: RecordedAutomationV1, photo: Photo) => {
  const plan = tryOn(a, photo);
  return { status: plan.status, holds: plan.status === 'held' ? plan.holds : [] };
};

describe('hold if more than one product: aliased subject parts', () => {
  for (const [name, parts] of Object.entries<Readonly<Record<string, Uint8Array>>>({
    'one product as two identical parts (subject = product)': { subject: mask(block), product: mask(block) },
    'one product, one part inside the other': { subject: mask(block), product: mask(rect(320, 220, 680, 680)) },
  })) {
    RED(`${name}: not held on Try-on or the project route`, () => {
      const photo = facts(parts);
      for (const a of [held, heldOne]) {
        expect(projectHeld(a, photo)).not.toContain(true);
        expect(heldOn(a, photo).status).not.toBe('held');
      }
    });
  }

  RED('two overlapping parts that are two products: held on Try-on and on the project route', () => {
    // IoU about 0.16, neither inside the other: two products, one partly in front of the other.
    const photo = facts({ subject: mask(rect(200, 200, 550, 800)), product: mask(rect(450, 250, 800, 800)) });
    for (const a of [held, heldOne]) {
      expect(heldOn(a, photo).holds).toContainEqual({ stepId: 's1', reason: 'part-ambiguous' });
      expect(projectHeld(a, photo).every(Boolean)).toBe(true);
    }
  });

  for (const [name, parts] of Object.entries<Readonly<Record<string, Uint8Array>>>({
    'two aliased parts over two separated blobs (subject = product)': { subject: mask(left, right), product: mask(left, right) },
    'two aliased parts over two separated blobs (foreground a little tighter)': { subject: mask(left, right), foreground: mask(rect(110, 310, 390, 690), rect(610, 310, 890, 690)) },
  })) {
    it(`${name}: held part-ambiguous on Try-on and held on the project route`, () => {
      const photo = facts(parts);
      for (const a of [held, heldOne]) {
        const plan = heldOn(a, photo);
        expect(plan.status).toBe('held');
        expect(plan.holds).toContainEqual({ stepId: 's1', reason: 'part-ambiguous' });
        expect(plan.holds.map((h) => h.reason)).not.toContain('part-missing');
        expect(projectHeld(a, photo).every(Boolean)).toBe(true);
      }
    });
  }

  it('without hold-if, aliased parts change nothing on the project route', () => {
    const photo = facts({ subject: mask(left, right), product: mask(left, right) });
    const plain = automationOf([stepWhere({ role: 'subject' })], [], 'Plain');
    expect(projectHeld(plain, photo)).not.toContain(true);
  });
});
