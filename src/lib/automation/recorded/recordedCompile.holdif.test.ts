import { describe, expect, it, vi } from 'vitest';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { compileRoleProgramToLayerProgram } from '@/lib/automation/generalImage/roleProgram';
import { recordedRoleProgramsNamedV1 } from '@/ui/projects/recorded-lazy/projectRunAutomationPrograms';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from './recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from './recordedAutomationTypes';
import { planRecordedReplayV1 } from './recordedReplay';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { buildRecordedStepContextV1 } from './recordedStepContext';

// The audit probe of rec-holdif, as asserting tests: 1000 px frames, one subject part per photo.
const S = 1000;
type Draw = (m: Uint8Array) => void;
const rect = (x0: number, y0: number, x1: number, y1: number): Draw => (m) => {
  for (let y = Math.max(0, y0); y < Math.min(S, y1); y++) m.fill(255, y * S + Math.max(0, x0), y * S + Math.min(S, x1));
};
const clear = (x0: number, y0: number, x1: number, y1: number): Draw => (m) => {
  for (let y = Math.max(0, y0); y < Math.min(S, y1); y++) m.fill(0, y * S + Math.max(0, x0), y * S + Math.min(S, x1));
};
const ellipse = (cx: number, cy: number, rx: number, ry: number, inner = 0, gapDeg = 0): Draw => (m) => {
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (x - cx) / rx, dy = (y - cy) / ry, d = Math.hypot(dx, dy);
    if (d > 1 || d < inner) continue;
    if (gapDeg > 0 && Math.abs(Math.atan2(dy, dx)) * 180 / Math.PI < gapDeg / 2) continue;
    m[y * S + x] = 255;
  }
};
const dropout = (keep: number, block: number): Draw => (m) => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let by = 0; by < S; by += block) for (let bx = 0; bx < S; bx += block) if (rnd() > keep) clear(bx, by, bx + block, by + block)(m);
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
const plain = automationOf([stepWhere({ role: 'subject' })], [], 'Plain');

type Photo = ReturnType<typeof facts>;
const tryOn = (a: RecordedAutomationV1, p: Photo) => planRecordedReplayV1(compileRecordedForReplayV1(a), p);
const project = (a: RecordedAutomationV1, p: Photo) =>
  recordedRoleProgramsNamedV1(a.name, storageWith([a])).map((row) =>
    compileRoleProgramToLayerProgram(row.program, { sourceSha256: p.sourceSha256, atlas: p.atlas, tier: 'browser-only' }));
const projectHeld = (a: RecordedAutomationV1, p: Photo) => {
  const results = project(a, p);
  expect(results.length).toBeGreaterThan(0);
  return results.map((r) => (r.ambiguousRoles ?? []).includes('subject') && r.missingRequiredRoles.includes('subject'));
};

const body = rect(300, 200, 700, 700);
// Every shape is one product as a person would count it.
const SINGLE: Readonly<Record<string, () => Uint8Array>> = {
  'ring thick': () => mask(ellipse(500, 500, 400, 400, 0.75)),
  'ring thin 10px': () => mask(ellipse(500, 500, 400, 400, 0.975)),
  'ring thin 4px (wire hoop)': () => mask(ellipse(500, 500, 400, 400, 0.99)),
  'ring thin 2px': () => mask(ellipse(500, 500, 400, 400, 0.995)),
  'C-shape thick': () => mask(ellipse(500, 500, 400, 400, 0.7, 60)),
  'C-shape thin 10px': () => mask(ellipse(500, 500, 400, 400, 0.975, 60)),
  'pan + 6px handle': () => mask(ellipse(300, 500, 200, 200), rect(480, 497, 950, 503)),
  'broom: head + 4px stick': () => mask(rect(350, 800, 650, 950), rect(498, 50, 502, 800)),
  'dumbbell 4px bar': () => mask(ellipse(200, 500, 150, 150), ellipse(800, 500, 150, 150), rect(340, 498, 660, 502)),
  'dumbbell 12px bar': () => mask(ellipse(200, 500, 150, 150), ellipse(800, 500, 150, 150), rect(340, 494, 660, 506)),
  'headphones (6px band + 2 cups)': () => mask(ellipse(500, 500, 350, 350, 0.983), clear(0, 500, S, S), ellipse(160, 560, 80, 110), ellipse(840, 560, 80, 110)),
  'cup + saucer touching': () => mask(rect(350, 300, 650, 600), rect(250, 600, 750, 640)),
  'cup + saucer gap 30px': () => mask(rect(350, 300, 650, 570), rect(250, 600, 750, 640)),
  'cup + saucer gap 50px': () => mask(rect(350, 300, 650, 550), rect(250, 600, 750, 640)),
  'U-shape, base out of frame': () => mask(rect(200, 400, 350, 1000), rect(650, 400, 800, 1000)),
  'arch crossing top edge': () => mask(ellipse(500, 0, 400, 500, 0.7), rect(0, 0, 1000, 150)),
  'ring half off left edge': () => mask(ellipse(0, 500, 400, 400, 0.75)),
  'glass: 40% pixel dropout': () => mask(rect(400, 100, 600, 900), dropout(0.6, 1)),
  'glass: 50% dropout in 20px blocks': () => mask(rect(400, 100, 600, 900), dropout(0.5, 20)),
  'glass: 50% dropout in 60px blocks': () => mask(rect(380, 100, 620, 900), dropout(0.5, 60)),
  'glass: only cap + label': () => mask(rect(420, 100, 580, 200), rect(400, 500, 600, 750)),
  'glass: outline only 8px': () => mask(rect(400, 100, 600, 900), clear(408, 108, 592, 892)),
  'product + shadow (gap 80px)': () => mask(body, ellipse(500, 820, 250, 40)),
  'product + small shadow (gap 80px)': () => mask(body, ellipse(500, 800, 100, 20)),
  'product + reflection (gap 10px)': () => mask(body, rect(300, 710, 700, 900)),
  'product + reflection (gap 40px)': () => mask(body, rect(300, 740, 700, 900)),
  'product + detached 5% tag (gap 60px)': () => mask(body, rect(760, 200, 860, 300)),
  'single block': () => mask(body),
};
// Two real separate products: each at least a quarter of the larger, the gap wider than the bridge, and not a mirrored pair.
const TWO: Readonly<Record<string, () => Uint8Array>> = {
  'large + quarter-size product, gap 120px': () => mask(rect(100, 300, 400, 700), rect(520, 400, 680, 600)),
  'two boxes stacked, gap 300px': () => mask(rect(350, 50, 650, 350), rect(350, 650, 650, 950)),
  'two boxes both cut by the bottom edge, gap 200px': () => mask(rect(100, 700, 400, 1000), rect(600, 700, 900, 1000)),
};

// One product or two? The mask cannot tell (including freestanding mirrored pairs per the 2026-12-12 pair ruling):
// held as ambiguous for review, never run and never called two products.
const AMBIGUOUS: Readonly<Record<string, () => Uint8Array>> = {
  'two equal products': () => mask(rect(100, 300, 400, 700), rect(600, 300, 900, 700)),
  'lid lifted 200px above a body of the same width': () => mask(rect(350, 60, 650, 310), rect(350, 510, 650, 910)),
  'big box over a quarter-area box, gap 300px': () => mask(rect(300, 50, 700, 450), rect(400, 750, 600, 950)),
};

describe('hold if more than one product: an ambiguous count is held as ambiguous', () => {
  for (const [name, draw] of Object.entries(AMBIGUOUS)) {
    it(name, () => {
      const plan = tryOn(held, facts({ subject: draw() }));
      expect(plan.status).toBe('held');
      const holds = plan.status === 'held' ? plan.holds : [];
      expect(holds).toContainEqual({ stepId: '*', reason: 'part-ambiguous' });
      expect(holds.map((h) => h.reason)).not.toContain('more-than-one-product');
    });
  }
});

describe('hold if more than one product: one product with an odd shape is never held', () => {
  for (const [name, draw] of Object.entries(SINGLE)) {
    it(name, () => {
      const photo = facts({ subject: draw() });
      expect(tryOn(held, photo).status).not.toBe('held');
      expect(projectHeld(held, photo)).not.toContain(true);
    });
  }
});

describe('hold if more than one product: two separate products are held', () => {
  for (const [name, draw] of Object.entries(TWO)) {
    it(name, () => {
      const photo = facts({ subject: draw() });
      const plan = tryOn(held, photo);
      expect(plan.status).toBe('held');
      // F4: the step reason reads ambiguous (there are two), never missing.
      const holds = plan.status === 'held' ? plan.holds : [];
      expect(holds).toContainEqual({ stepId: '*', reason: 'more-than-one-product' });
      expect(holds.map((h) => h.reason)).not.toContain('part-missing');
      expect(holds).toContainEqual({ stepId: 's1', reason: 'part-ambiguous' });
      expect(projectHeld(held, photo).every(Boolean)).toBe(true);
    });
  }

  it('two separate subject parts are held too', () => {
    const photo = facts({ subject: mask(rect(100, 300, 400, 700)), product: mask(rect(600, 300, 900, 700)) });
    expect(tryOn(held, photo).status).toBe('held');
    expect(projectHeld(held, photo).every(Boolean)).toBe(true);
  });
});

describe('F5: the project route holds whatever the layers name', () => {
  const two = mask(rect(100, 300, 400, 700), rect(600, 300, 900, 700));
  const photo = facts({ subject: two, backdrop: two.map((v) => 255 - v) });
  const wheres: Readonly<Record<string, unknown>> = {
    backdrop: { role: 'backdrop' },
    'not subject': { not: { role: 'subject' } },
    'full-frame': { role: 'full-frame' },
    'minus [full-frame, subject]': { minus: [{ role: 'full-frame' }, { role: 'subject' }] },
    'subject, all': { role: 'subject', selection: 'all' },
  };
  for (const [name, where] of Object.entries(wheres)) {
    it(name, () => {
      const automation = automationOf([stepWhere(where)], [HOLD], 'W');
      expect(projectHeld(automation, photo).every(Boolean)).toBe(true);
      expect(tryOn(automation, photo).status).toBe('held');
      // The same where on one product runs.
      const one = facts({ subject: mask(body), backdrop: mask(body).map((v) => 255 - v) });
      expect(projectHeld(automation, one)).not.toContain(true);
    });
  }
});

describe('without hold-if nothing counts products', () => {
  it('plain and generalize-written {subject, one} never hold on one part with two blobs', () => {
    const photo = facts({ subject: AMBIGUOUS['two equal products']!() });
    const one = automationOf([stepWhere({ role: 'subject', selection: 'one' })], [], 'One');
    for (const automation of [plain, one]) {
      expect(tryOn(automation, photo).status).not.toBe('held');
      for (const result of project(automation, photo)) {
        expect(result.ambiguousRoles ?? []).not.toContain('subject');
        expect(result.missingRequiredRoles).not.toContain('subject');
      }
    }
  });

  it('the hold is visible in the role-method program and absent without it', () => {
    const withHold = recordedRoleProgramsNamedV1('Hold', storageWith([held])).map((r) => r.program);
    const without = recordedRoleProgramsNamedV1('Plain', storageWith([plain])).map((r) => r.program);
    expect(withHold.length).toBeGreaterThan(0);
    expect(JSON.stringify(withHold)).not.toBe(JSON.stringify(without));
  });
});
