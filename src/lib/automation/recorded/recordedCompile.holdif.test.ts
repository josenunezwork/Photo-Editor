import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { compileRoleProgramToLayerProgram } from '@/lib/automation/generalImage/roleProgram';
import { recordedRoleProgramsNamedV1 } from '@/ui/projects/recorded-lazy/projectRunAutomationPrograms';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from './recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from './recordedAutomationTypes';
import { planRecordedReplayV1 } from './recordedReplay';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { buildRecordedStepContextV1 } from './recordedStepContext';

// Probe C of the steer audit, fixed: two products are two subject parts, or one subject part with two blobs.
type Rect = readonly [number, number, number, number];
function facts(size: number, parts: Readonly<Record<string, readonly Rect[]>>) {
  const masks = new Map<string, Uint8Array>();
  for (const [id, rects] of Object.entries(parts)) {
    const mask = new Uint8Array(size * size);
    for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) mask.fill(255, y * size + x0, y * size + x1);
    masks.set(id, mask);
  }
  const ids = [...masks.keys()];
  const atlas: PartAtlas = {
    workingSize: { width: size, height: size }, nativeSize: { width: size, height: size },
    getMask: (ref) => ('part' in ref ? masks.get(ref.part) ?? null : null),
    isReliable: () => true, listPicks: () => ids.map((_, i) => i + 1), listParts: () => ids, getPartMeta: () => null,
  };
  const document = { width: size, height: size, layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: size, height: size } }] };
  return { sourceSha256: 'd'.repeat(64), atlas, context: buildRecordedStepContextV1(document, null, atlas) };
}
const brighten = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
} as unknown as RecordedStepV1;
const automationOf = (steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[] = [], name = 'Steered'): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id: 'a-' + name, name, createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints, steps });
function storageWith(rows: readonly RecordedAutomationV1[]) {
  const map = new Map([[RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify(rows)]]);
  return { getItem: (key: string) => map.get(key) ?? null, setItem: vi.fn(), removeItem: vi.fn() };
}

const HOLD = { kind: 'hold-if', role: 'subject', count: 'more-than-one' } as RecordedConstraintV1;
const held = automationOf([brighten], [HOLD], 'Hold');
const plain = automationOf([brighten], [], 'Hold');

const PHOTOS = {
  twoParts: () => facts(256, { subject: [[8, 8, 72, 72]], product: [[150, 150, 220, 220]] }),
  twoBlobs: () => facts(256, { subject: [[8, 8, 72, 72], [150, 150, 220, 220]] }),
  single: () => facts(256, { subject: [[40, 40, 200, 200]] }),
  withHole: () => facts(256, { subject: [[40, 40, 200, 80], [40, 160, 200, 200], [40, 80, 80, 160], [160, 80, 200, 160]] }),
  thinGap: () => facts(256, { subject: [[40, 40, 119, 200], [121, 40, 200, 200]] }),
  specks: () => facts(256, { subject: [[40, 40, 200, 200], [4, 4, 7, 7], [240, 10, 243, 13], [10, 240, 12, 242]] }),
} as const;

const projectAmbiguous = (automation: RecordedAutomationV1, photo: ReturnType<typeof facts>) =>
  recordedRoleProgramsNamedV1(automation.name, storageWith([automation])).map((row) =>
    compileRoleProgramToLayerProgram(row.program, { sourceSha256: photo.sourceSha256, atlas: photo.atlas, tier: 'browser-only' }));

describe('hold if more than one product', () => {
  for (const name of ['twoParts', 'twoBlobs'] as const) {
    it(`holds ${name} on Try-on and on the project role-method`, () => {
      const photo = PHOTOS[name]();
      expect(planRecordedReplayV1(compileRecordedForReplayV1(held), photo).status).toBe('held');
      const compiled = projectAmbiguous(held, photo);
      expect(compiled.length).toBeGreaterThan(0);
      for (const result of compiled) expect(result.ambiguousRoles ?? []).toContain('subject');
    });
  }

  for (const name of ['single', 'withHole', 'thinGap', 'specks'] as const) {
    it(`does not hold one product (${name})`, () => {
      const photo = PHOTOS[name]();
      expect(planRecordedReplayV1(compileRecordedForReplayV1(held), photo).status).not.toBe('held');
      for (const result of projectAmbiguous(held, photo)) expect(result.ambiguousRoles ?? []).not.toContain('subject');
    });
  }

  it('the hold is visible in the role-method program and absent without it', () => {
    const withHold = recordedRoleProgramsNamedV1('Hold', storageWith([held])).map((r) => r.program);
    const without = recordedRoleProgramsNamedV1('Hold', storageWith([plain])).map((r) => r.program);
    expect(JSON.stringify(withHold)).not.toBe(JSON.stringify(without));
  });

  it('automations without hold-if compile and replay as before, even on two products', () => {
    for (const name of Object.keys(PHOTOS) as (keyof typeof PHOTOS)[]) {
      const photo = PHOTOS[name]();
      expect(planRecordedReplayV1(compileRecordedForReplayV1(plain), photo).status).not.toBe('held');
      for (const result of projectAmbiguous(plain, photo)) expect(result.ambiguousRoles ?? []).not.toContain('subject');
    }
  });
});

// Digest of programs, compile results and replay plans, taken on main before this change. Holds the identity of every
// case that must not change: automations without hold-if on every photo, and hold-if on every one-product photo.
const MAIN_DIGEST = 'b7bf0ca83db0f6658fad36fcbab2948ac782ba6137aebb73206281698f10fd43';
describe('identity with main', () => {
  it('keeps programs and results byte-identical where nothing should change', () => {
    const rows: unknown[] = [];
    for (const name of Object.keys(PHOTOS) as (keyof typeof PHOTOS)[]) {
      const photo = PHOTOS[name]();
      const cases = name === 'twoParts' || name === 'twoBlobs' ? [plain] : [plain, held];
      for (const automation of cases) {
        rows.push(name, automation.constraints.length, cases.length === 1 ? null : photo.context,
          recordedRoleProgramsNamedV1(automation.name, storageWith([automation])).map((r) => r.program),
          projectAmbiguous(automation, photo), planRecordedReplayV1(compileRecordedForReplayV1(automation), photo));
      }
    }
    const digest = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    expect(digest).toBe(MAIN_DIGEST);
  });
});
