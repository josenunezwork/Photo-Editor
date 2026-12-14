import { describe, expect, it } from 'vitest';

import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import { recordedBatchRouteV1, recordedProjectRunHoldsV1, toPerPhotoRecipes, toProjectRoleMethodProgram } from './recordedBatch';
import { planRecordedReplayV1 } from './recordedReplay';
import { compileRecordedV1 } from './recordedCompile';
import { buildRecordedStepContextV1 } from './recordedStepContext';

type Rect = readonly [number, number, number, number];

function atlasOf(size: number, parts: Readonly<Record<string, readonly Rect[]>>): PartAtlas {
  const masks = new Map(Object.entries(parts).map(([id, rects]) => {
    const mask = new Uint8Array(size * size);
    for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) mask.fill(255, y * size + x0, y * size + x1);
    return [id, mask] as const;
  }));
  const ids = [...masks.keys()];
  return {
    workingSize: { width: size, height: size },
    nativeSize: { width: size, height: size },
    getMask: (ref) => ('part' in ref ? masks.get(ref.part) ?? null : null),
    isReliable: () => true,
    listPicks: () => ids.map((_, index) => index + 1),
    listParts: () => ids,
    getPartMeta: () => null,
  };
}

function photo(photoId: string, size: number, parts: Readonly<Record<string, readonly Rect[]>>) {
  const atlas = atlasOf(size, parts);
  const document = { width: size, height: size, layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: size, height: size } }] };
  return { photoId, facts: { sourceSha256: 'c'.repeat(64), atlas, context: buildRecordedStepContextV1(document, null, atlas) } };
}

const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
};

const caption: RecordedStepV1 = {
  id: 't', say: 'Add text under the product', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
  literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
  binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided',
};

function automationOf(steps: readonly RecordedStepV1[]): RecordedAutomationV1 {
  return { schema: 'recorded-automation-v1', id: 'automation-1', name: 'Test', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps };
}

describe('recordedBatchRouteV1 (decision 10)', () => {
  it('picks role-method for a role-only automation and returns its RoleProgram', () => {
    const plan = compileRecordedV1(automationOf([brighten]));
    expect(recordedBatchRouteV1(plan)).toBe('role-method');
    const program = toProjectRoleMethodProgram(plan);
    expect(program?.pre).toEqual([brighten.literal]);
    expect(program?.execution).toBe('device-local');
  });

  it('picks recipe-batch as soon as there is a document step', () => {
    expect(recordedBatchRouteV1(compileRecordedV1(automationOf([caption])))).toBe('recipe-batch');
    expect(recordedBatchRouteV1(compileRecordedV1(automationOf([brighten, caption])))).toBe('recipe-batch');
  });

  it('picks role-method for a box-placed role step, carried as a box leaf', () => {
    const boxed = { ...brighten, binding: { kind: 'relative-box', of: 'canvas', x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.5 } } as RecordedStepV1;
    const plan = compileRecordedV1(automationOf([boxed]));
    expect(recordedBatchRouteV1(plan)).toBe('role-method');
    expect(toProjectRoleMethodProgram(plan)?.pre[0]?.where).toEqual({ box: { x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.5 } });
  });
});

describe('toPerPhotoRecipes (decision 10)', () => {
  it('a precondition failure on photo 2 of 3 holds it with the reason; photos 1 and 3 are bound', () => {
    const plan = compileRecordedV1(automationOf([caption]));
    const photos = [
      photo('p1', 128, { subject: [[32, 16, 96, 64]] }),
      photo('p2', 128, { backdrop: [[0, 0, 128, 128]] }),
      photo('p3', 128, { subject: [[16, 16, 80, 80]] }),
    ];
    const result = toPerPhotoRecipes(plan, photos);
    expect(result.held).toEqual([{ photoId: 'p2', stepId: 't', reason: 'part-missing' }]);
    expect(result.bound.map((entry) => entry.photoId)).toEqual(['p1', 'p3']);
    for (const entry of result.bound) expect(validateAutomationRecipe(entry.recipe).ok).toBe(true);
    // Each photo is bound on its own: the text sits under that photo's product.
    const positions = result.bound.map((entry) => entry.recipe.steps[0]?.type === 'add-text-layer' ? entry.recipe.steps[0].text.position : null);
    expect(positions[0]).not.toEqual(positions[1]);
    expect(positions[0]?.y).toBeGreaterThanOrEqual(64);
    expect(positions[1]?.y).toBeGreaterThanOrEqual(80);
  });

  it('holds role-tier steps in a recipe batch as needs-the-app instead of skipping them', () => {
    const plan = compileRecordedV1(automationOf([brighten, caption]));
    const result = toPerPhotoRecipes(plan, [photo('p1', 128, { subject: [[32, 16, 96, 64]] })]);
    expect(result.bound).toEqual([]);
    expect(result.held).toEqual([{ photoId: 'p1', stepId: 's1', reason: 'needs-the-app' }]);
  });

  it('a held photo never gets a partial recipe and a missing role is reported once, not twice', () => {
    const plan = compileRecordedV1(automationOf([brighten, caption]));
    const result = toPerPhotoRecipes(plan, [photo('p1', 128, { backdrop: [[0, 0, 128, 128]] })]);
    expect(result.bound).toEqual([]);
    expect(result.held).toEqual([
      { photoId: 'p1', stepId: 's1', reason: 'part-missing' },
      { photoId: 'p1', stepId: 't', reason: 'part-missing' },
    ]);
  });
});

describe('recordedProjectRunHoldsV1 (rec-batchrun2)', () => {
  const p1 = photo('p1', 128, { subject: [[32, 16, 96, 64]] });

  it('does not hold a role-tier step the runner can render', () => {
    const plan = compileRecordedV1(automationOf([brighten]));
    expect(recordedProjectRunHoldsV1(plan, planRecordedReplayV1(plan, p1.facts), 'rendered')).toEqual([]);
    expect(recordedProjectRunHoldsV1(plan, planRecordedReplayV1(plan, p1.facts), 'unrendered')).toEqual([{ stepId: 's1', reason: 'needs-the-app' }]);
  });

  it('holds only the steps with no headless runner as needs-the-app', () => {
    const plan = compileRecordedV1(automationOf([brighten, caption]));
    expect(recordedProjectRunHoldsV1(plan, planRecordedReplayV1(plan, p1.facts), 'not-tried')).toEqual([{ stepId: 't', reason: 'needs-the-app' }]);
  });

  it('keeps precondition holds exactly as the replay plan has them', () => {
    const plan = compileRecordedV1(automationOf([brighten, caption]));
    const replay = planRecordedReplayV1(plan, photo('p2', 128, { backdrop: [[0, 0, 128, 128]] }).facts);
    expect(recordedProjectRunHoldsV1(plan, replay, 'not-tried')).toEqual(replay.status === 'held' ? replay.holds : null);
  });

  it('leaves toPerPhotoRecipes output unchanged', () => {
    const plan = compileRecordedV1(automationOf([brighten, caption]));
    expect(JSON.parse(JSON.stringify(toPerPhotoRecipes(plan, [p1])))).toEqual({ bound: [], held: [{ photoId: 'p1', stepId: 's1', reason: 'needs-the-app' }] });
  });
});

describe('recordedProjectRunHoldsV1 when the role tier failed (rec-runblocker)', () => {
  it('holds only the role steps, not the text step the document renderer never reached', () => {
    const p1 = photo('p1', 128, { subject: [[32, 16, 96, 64]] });
    const plan = compileRecordedV1(automationOf([brighten, caption]));
    expect(recordedProjectRunHoldsV1(plan, planRecordedReplayV1(plan, p1.facts), 'unrendered')).toEqual([{ stepId: 's1', reason: 'needs-the-app' }]);
    // A role tier that rendered or was not tried keeps the document holds as before.
    expect(recordedProjectRunHoldsV1(plan, planRecordedReplayV1(plan, p1.facts), 'rendered')).toEqual([{ stepId: 't', reason: 'needs-the-app' }]);
  });
});
