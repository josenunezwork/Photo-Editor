import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  AUTOMATION_MEMORY_DB_VERSION,
  OUTCOME_EXEMPLARS_STORE,
  AutomationMemoryDatabase,
} from './database';
import {
  OUTCOME_EXEMPLAR_RETENTION_MS,
  createProcedureSkillVersionV1,
  buildInteractiveRunOutcomeDraftV1,
  parseProcedureSkillIdV1,
  parseOutcomeExemplarV1,
  parseProcedureSkillVersionV1,
  type OutcomeExemplarDraftV1,
  type InteractiveRunOutcomeEligibilityV1,
  type ProcedureSkillVersionDraftV1,
} from './types';
import { providerOutcomeExemplarProjectionV1 } from './ranking';

function procedure(opacityBps = 6_000): unknown {
  return {
    version: 'agent-procedure-v3',
    title: 'Reusable layer polish',
    policy: { review: 'after-every-mutation', assertionFailure: 'stop-for-review' },
    roles: [{ key: 'subject', label: 'Subject', accepts: ['raster'] }],
    targetSets: [],
    body: [{
      kind: 'call',
      id: 'set-opacity',
      title: 'Set subject opacity',
      tool: 'gimpshop.set_layer_properties',
      target: { kind: 'role', role: 'subject' },
      args: { opacityBps },
    }],
  };
}

function skillDraft(version = 1, opacityBps = 6_000): ProcedureSkillVersionDraftV1 {
  return {
    skillId: 'reusable-polish',
    version,
    procedure: procedure(opacityBps),
    parameters: [{
      key: 'strength',
      label: 'Strength',
      nodeId: 'set-opacity',
      field: 'opacityBps',
      valueType: 'basis-points',
    }],
  };
}

function nextSkillDraft(opacityBps = 6_000, skillId = 'reusable-polish') {
  const { version: _version, ...draft } = skillDraft(1, opacityBps);
  return { ...draft, skillId };
}

function outcomeDraft(artifactDigest: string, taskPack = 'portrait-polish'): OutcomeExemplarDraftV1 {
  return {
    skillId: 'reusable-polish',
    skillVersion: 1,
    skillArtifactDigest: artifactDigest,
    taskProfile: {
      taskPack,
      assetClass: taskPack === 'portrait-polish' ? 'portrait' : 'product',
      effects: ['exposure', 'subject-emphasis'],
      complexity: 'moderate',
    },
    parameters: [{ key: 'strength', value: 7_200 }],
    result: { status: 'accepted', mutationBand: '2-4', assertionsPassed: 3, milestoneReviews: 1, recoveryCount: 0 },
  };
}

function interactiveEligibility(overrides: Record<string, unknown> = {}): InteractiveRunOutcomeEligibilityV1 {
  return {
    capabilityId: 'layer-properties',
    action: 'layer-properties',
    taskProfile: {
      taskPack: 'general-layer-polish',
      assetClass: 'graphic',
      effects: ['layer-properties'],
      complexity: 'simple',
    },
    parameters: [{ key: 'opacity-bps', value: 7_500 }],
    result: { status: 'accepted', mutationBand: '1', assertionsPassed: 1, milestoneReviews: 1, recoveryCount: 0 },
    completion: 'complete',
    mutationSettlement: 'proven',
    humanReview: 'accepted',
    ...overrides,
  } as InteractiveRunOutcomeEligibilityV1;
}

function openRaw(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, AUTOMATION_MEMORY_DB_VERSION);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('raw database open failed'));
  });
}

async function putRaw(factory: IDBFactory, name: string, storeName: string, value: unknown): Promise<void> {
  const db = await openRaw(factory, name);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('raw put failed'));
  });
  db.close();
}

describe('AutomationMemoryDatabase', () => {
  let factory: IDBFactory;
  let name: string;
  let now: number;
  let database: AutomationMemoryDatabase;

  beforeEach(() => {
    factory = new IDBFactory();
    name = `automation-memory-${Math.random()}`;
    now = 1_000;
    database = new AutomationMemoryDatabase({ databaseName: name, indexedDb: factory, now: () => now });
  });

  it('persists immutable versioned skills and rejects key and content-digest conflicts', async () => {
    const created = await database.saveProcedureSkillVersion(skillDraft());
    expect(created.status).toBe('created');
    if (created.status !== 'created') throw new Error('expected created skill');
    expect(await database.loadProcedureSkillVersion('reusable-polish', 1)).toEqual(created.skill);

    expect(await database.saveProcedureSkillVersion(skillDraft(1, 7_000))).toEqual({
      status: 'conflict',
      reason: 'skill-version',
    });
    expect(await database.saveProcedureSkillVersion(skillDraft(2))).toEqual({
      status: 'conflict',
      reason: 'artifact-digest',
    });
    expect(await database.listProcedureSkillVersions()).toMatchObject({
      skills: [{ skillId: 'reusable-polish', version: 1 }],
      corruptCount: 0,
      overflowCount: 0,
    });
  });

  it('allocates next versions atomically across tabs and returns an exact existing artifact', async () => {
    const otherTab = new AutomationMemoryDatabase({
      databaseName: name,
      indexedDb: factory,
      now: () => now + 1,
    });
    const [first, second] = await Promise.all([
      database.saveNextProcedureSkillVersion(nextSkillDraft(6_000)),
      otherTab.saveNextProcedureSkillVersion(nextSkillDraft(7_000)),
    ]);
    expect([first.status, second.status].sort()).toEqual(['created', 'created']);
    const created = [first, second].flatMap((result) =>
      result.status === 'created' ? [result.skill] : [],
    );
    expect(created.map((skill) => skill.version).sort()).toEqual([1, 2]);

    const duplicate = await database.saveNextProcedureSkillVersion(
      nextSkillDraft(6_000, 'another-name'),
    );
    expect(duplicate.status).toBe('existing');
    if (duplicate.status !== 'existing') throw new Error('expected existing skill');
    expect(created).toContainEqual(duplicate.skill);
    expect((await database.listProcedureSkillVersions()).skills).toHaveLength(2);
  });

  it('refuses to allocate beyond the admitted skill-version range', async () => {
    expect(
      await database.saveProcedureSkillVersion(skillDraft(1_000_000)),
    ).toMatchObject({ status: 'created' });
    await expect(
      database.saveNextProcedureSkillVersion(nextSkillDraft(7_000)),
    ).resolves.toEqual({ status: 'quota-exceeded' });
    expect(await database.loadProcedureSkillVersion('reusable-polish', 1_000_001)).toBeNull();
    expect(await database.listProcedureSkillVersions()).toMatchObject({
      skills: [{ skillId: 'reusable-polish', version: 1_000_000 }],
      corruptCount: 0,
    });
  });

  it('shares reserved local-skill name validation with the persistence boundary', async () => {
    expect(parseProcedureSkillIdV1('portrait-polish')).toBe('portrait-polish');
    for (const reserved of ['run-polish', 'layer-look', 'provider-style', 'user-edit']) {
      expect(parseProcedureSkillIdV1(reserved)).toBeNull();
      await expect(
        database.saveNextProcedureSkillVersion(nextSkillDraft(6_000, reserved)),
      ).resolves.toEqual({ status: 'invalid' });
    }
  });

  it('stores fixed-shape successful outcomes, ranks at most three deterministically, and expires at 90 days', async () => {
    const saved = await database.saveProcedureSkillVersion(skillDraft());
    if (saved.status !== 'created') throw new Error('expected created skill');
    for (let index = 0; index < 5; index += 1) {
      now = 1_000 + index;
      const taskPack = index < 4 ? 'portrait-polish' : 'product-cleanup';
      expect((await database.recordOutcomeExemplar(outcomeDraft(saved.skill.artifactDigest, taskPack))).status).toBe('created');
    }
    const ranked = await database.rankOutcomeExemplars({
      taskPack: 'portrait-polish',
      assetClass: 'portrait',
      effects: ['subject-emphasis', 'exposure'],
      complexity: 'moderate',
    });
    expect(ranked).toHaveLength(3);
    expect(ranked.map((item) => item.exemplar.createdAt)).toEqual([1_003, 1_002, 1_001]);
    expect(ranked.every((item) => item.exemplar.taskProfile.taskPack === 'portrait-polish')).toBe(true);

    now = 1_004 + OUTCOME_EXEMPLAR_RETENTION_MS;
    expect(await database.rankOutcomeExemplars({
      taskPack: 'portrait-polish',
      assetClass: 'portrait',
      effects: ['subject-emphasis', 'exposure'],
      complexity: 'moderate',
    })).toEqual([]);
  });

  it('atomically cascades derived exemplars when a skill version is deleted', async () => {
    const saved = await database.saveProcedureSkillVersion(skillDraft());
    if (saved.status !== 'created') throw new Error('expected created skill');
    expect((await database.recordOutcomeExemplar(outcomeDraft(saved.skill.artifactDigest))).status).toBe('created');
    now += 1;
    expect((await database.recordOutcomeExemplar(outcomeDraft(saved.skill.artifactDigest, 'product-cleanup'))).status).toBe('created');
    now += 1;
    expect((await database.recordInteractiveRunOutcome(interactiveEligibility())).status).toBe('created');

    expect(await database.deleteProcedureSkillVersion('reusable-polish', 1)).toEqual({ status: 'deleted', deletedExemplars: 2 });
    expect(await database.loadProcedureSkillVersion('reusable-polish', 1)).toBeNull();
    const survivors = (await database.listOutcomeExemplars()).exemplars;
    expect(survivors).toHaveLength(1);
    expect(survivors[0]?.lineage).toEqual({ kind: 'interactive-agent-run-v1', capabilityId: 'layer-properties' });
  });

  it('records eligible interactive outcomes without a skill row and rejects incomplete or uncertain settlements', async () => {
    const recorded = await database.recordInteractiveRunOutcome(interactiveEligibility());
    expect(recorded.status).toBe('created');
    if (recorded.status !== 'created') throw new Error('expected interactive exemplar');
    expect(recorded.exemplar.lineage).toEqual({ kind: 'interactive-agent-run-v1', capabilityId: 'layer-properties' });
    expect(recorded.exemplar.actionProjection).toEqual({
      action: 'layer-properties',
      parameters: [{ key: 'opacity-bps', value: 7_500 }],
    });
    expect(await database.loadProcedureSkillVersion('layer-properties', 1)).toBeNull();

    expect(buildInteractiveRunOutcomeDraftV1(interactiveEligibility({ mutationSettlement: 'uncertain' }))).toBeNull();
    expect(buildInteractiveRunOutcomeDraftV1(interactiveEligibility({ mutationSettlement: 'reverted' }))).toBeNull();
    expect(buildInteractiveRunOutcomeDraftV1(interactiveEligibility({ completion: 'incomplete' }))).toBeNull();
    expect((await database.recordInteractiveRunOutcome(interactiveEligibility({ humanReview: 'not-accepted' }))).status).toBe('ineligible');
  });

  it('lists only newest verified interactive exemplars for the exact admitted capability', async () => {
    const saved = await database.saveProcedureSkillVersion(skillDraft());
    if (saved.status !== 'created') throw new Error('expected created skill');
    expect((await database.recordOutcomeExemplar(outcomeDraft(saved.skill.artifactDigest))).status).toBe('created');
    for (let index = 0; index < 3; index += 1) {
      now += 1;
      expect((await database.recordInteractiveRunOutcome(interactiveEligibility({
        parameters: [{ key: 'opacity-bps', value: 7_500 + index }],
      }))).status).toBe('created');
    }
    now += 1;
    expect((await database.recordInteractiveRunOutcome(interactiveEligibility({
      capabilityId: 'canvas-size',
      action: 'canvas-resize',
      parameters: [],
    }))).status).toBe('created');

    const listed = await database.listInteractiveOutcomeExemplars('layer-properties');
    expect(listed).toMatchObject({ corruptCount: 0, expiredCount: 0, overflowCount: 0 });
    expect(listed.exemplars.map((item) => item.createdAt)).toEqual([1_003, 1_002, 1_001]);
    expect(listed.exemplars.every((item) => item.lineage.kind === 'interactive-agent-run-v1' && item.lineage.capabilityId === 'layer-properties')).toBe(true);
    expect(await database.listInteractiveOutcomeExemplars('not-a-capability')).toEqual({
      exemplars: [],
      corruptCount: 0,
      expiredCount: 0,
      overflowCount: 0,
    });

    now += OUTCOME_EXEMPLAR_RETENTION_MS;
    expect(await database.listInteractiveOutcomeExemplars('layer-properties')).toMatchObject({ exemplars: [], expiredCount: 3 });
  });

  it('fails closed before reading or hashing an over-cap capability index', async () => {
    database = new AutomationMemoryDatabase({
      databaseName: name,
      indexedDb: factory,
      now: () => now,
      policy: { maxOutcomeExemplarsPerSkillVersion: 2 },
    });
    expect(await database.listInteractiveOutcomeExemplars('layer-properties')).toMatchObject({ overflowCount: 0 });
    for (let index = 0; index < 3; index += 1) {
      await putRaw(factory, name, OUTCOME_EXEMPLARS_STORE, {
        exemplarDigest: `hostile-${index}`,
        lineage: { kind: 'interactive-agent-run-v1', capabilityId: 'layer-properties' },
      });
    }

    expect(await database.listInteractiveOutcomeExemplars('layer-properties')).toEqual({
      exemplars: [],
      corruptCount: 0,
      expiredCount: 0,
      overflowCount: 1,
    });
  });

  it('rejects privacy-bearing interactive fields and emits a capped provider projection with no lineage', async () => {
    for (const forbidden of ['goal', 'prompt', 'projectId', 'documentId', 'providerOutput', 'reasoning', 'receipt', 'layerId']) {
      expect(buildInteractiveRunOutcomeDraftV1(interactiveEligibility({ [forbidden]: 'private' }))).toBeNull();
    }
    for (let index = 0; index < 4; index += 1) {
      now += 1;
      expect((await database.recordInteractiveRunOutcome(interactiveEligibility({
        parameters: [{ key: 'opacity-bps', value: 7_000 + index }],
      }))).status).toBe('created');
    }
    const exemplars = (await database.listOutcomeExemplars()).exemplars;
    const projection = providerOutcomeExemplarProjectionV1(exemplars, {
      taskPack: 'general-layer-polish',
      assetClass: 'graphic',
      effects: ['layer-properties'],
      complexity: 'simple',
    }, now);
    expect(projection).toHaveLength(3);
    expect(projection[0]).toEqual({
      taskProfile: {
        taskPack: 'general-layer-polish',
        assetClass: 'graphic',
        effects: ['layer-properties'],
        complexity: 'simple',
      },
      actionProjection: { action: 'layer-properties', parameters: [{ key: 'opacity-bps', value: 7_003 }] },
      acceptedProof: { mutationBand: '1', assertionBand: '1-2', reviewBand: '1', recoveryBand: '0' },
    });
    const json = JSON.stringify(projection);
    for (const forbidden of ['Digest', 'skillId', 'capabilityId', 'createdAt', 'expiresAt', 'lineage', 'goal', 'prompt', 'provider']) {
      expect(json).not.toContain(forbidden);
    }
  });

  it('ignores hostile or corrupt rows', async () => {
    // Opening through the public boundary creates the frozen v1 schema.
    expect(await database.listOutcomeExemplars()).toMatchObject({ corruptCount: 0 });
    await putRaw(factory, name, OUTCOME_EXEMPLARS_STORE, {
      exemplarDigest: 'f'.repeat(64),
      schemaVersion: 1,
      kind: 'outcome-exemplar-v1',
      prompt: 'must never be admitted',
    });
    expect(await database.listOutcomeExemplars()).toMatchObject({ exemplars: [], corruptCount: 1 });

    const valid = await createProcedureSkillVersionV1(skillDraft(), now);
    if (!valid) throw new Error('expected valid skill');
    const hostile = { ...valid } as Record<string, unknown>;
    Object.defineProperty(hostile, 'skillId', { enumerable: true, get: () => 'reusable-polish' });
    expect(parseProcedureSkillVersionV1(hostile)).toBeNull();
    expect(parseOutcomeExemplarV1({ ...outcomeDraft(valid.artifactDigest), prompt: 'forbidden' })).toBeNull();
  });

  it('enforces total, per-skill, and per-version quotas before writes', async () => {
    const limited = new AutomationMemoryDatabase({
      databaseName: `${name}-limited`,
      indexedDb: factory,
      now: () => now,
      policy: { maxSkillVersions: 1, maxVersionsPerSkill: 1, maxOutcomeExemplars: 1, maxOutcomeExemplarsPerSkillVersion: 1 },
    });
    const saved = await limited.saveProcedureSkillVersion(skillDraft());
    if (saved.status !== 'created') throw new Error('expected created skill');
    expect((await limited.saveProcedureSkillVersion({ ...skillDraft(1, 7_000), skillId: 'second-skill' })).status).toBe('quota-exceeded');
    expect((await limited.recordOutcomeExemplar(outcomeDraft(saved.skill.artifactDigest))).status).toBe('created');
    now += 1;
    expect((await limited.recordOutcomeExemplar(outcomeDraft(saved.skill.artifactDigest, 'product-cleanup'))).status).toBe('quota-exceeded');
  });
  it.each(['procedure', 'interactive'])('reclaims expired %s outcomes atomically before quota checks', async (kind) => {
    database = new AutomationMemoryDatabase({ databaseName: name, indexedDb: factory, now: () => now,
      policy: { maxOutcomeExemplars: 1, maxOutcomeExemplarsPerSkillVersion: 1 } });
    const saved = await database.saveProcedureSkillVersion(skillDraft());
    if (saved.status !== 'created') throw new Error('expected skill');
    const write = () => kind === 'procedure'
      ? database.recordOutcomeExemplar(outcomeDraft(saved.skill.artifactDigest))
      : database.recordInteractiveRunOutcome(interactiveEligibility());
    expect((await write()).status).toBe('created');
    now += OUTCOME_EXEMPLAR_RETENTION_MS - 1;
    expect((await write()).status).toBe('quota-exceeded');
    now += 1;
    expect((await write()).status).toBe('created');
    expect(await database.listOutcomeExemplars()).toMatchObject({ expiredCount: 0, exemplars: [expect.anything()] });
  });

  it('reclaims other capabilities at the global cap without dropping live outcomes', async () => {
    database = new AutomationMemoryDatabase({ databaseName: name, indexedDb: factory, now: () => now,
      policy: { maxOutcomeExemplars: 1, maxOutcomeExemplarsPerSkillVersion: 1 } });
    expect((await database.recordInteractiveRunOutcome(interactiveEligibility())).status).toBe('created');
    const other = interactiveEligibility({ capabilityId: 'canvas-size', action: 'canvas-resize', parameters: [] });
    now += OUTCOME_EXEMPLAR_RETENTION_MS - 1;
    expect((await database.recordInteractiveRunOutcome(other)).status).toBe('quota-exceeded');
    now += 1;
    expect((await database.recordInteractiveRunOutcome(other)).status).toBe('created');
  });

  it('bounds maintenance and measures reclamation of 200 expired outcomes', async () => {
    const skills = [];
    for (let version = 1; version <= 7; version += 1) {
      const saved = await database.saveProcedureSkillVersion(skillDraft(version, 6_000 + version));
      if (saved.status !== 'created') throw new Error('expected skill');
      skills.push(saved.skill);
    }
    for (let index = 0; index < 200; index += 1) {
      now += 1;
      const skill = skills[index % skills.length]!;
      expect((await database.recordOutcomeExemplar({
        ...outcomeDraft(skill.artifactDigest), skillVersion: skill.version,
      })).status).toBe('created');
    }
    const before = await database.listOutcomeExemplars();
    const bytes = before.exemplars.reduce((sum, record) => sum + new TextEncoder().encode(JSON.stringify(record)).byteLength, 0);
    now += OUTCOME_EXEMPLAR_RETENTION_MS;
    expect(await database.garbageCollect()).toEqual({ deletedExemplars: 64, failed: false });
    expect((await database.listOutcomeExemplars()).expiredCount).toBe(136);
    for (let pass = 0; pass < 3; pass += 1) await database.garbageCollect();
    expect((await database.listOutcomeExemplars()).expiredCount).toBe(0);
    console.info(`EXEMPLAR_RETENTION records=200->0 serializedRecordBytes=${bytes}->0 passes=4`);
    expect((await database.recordInteractiveRunOutcome(interactiveEligibility())).status).toBe('created');
    expect(await database.garbageCollect()).toEqual({ deletedExemplars: 0, failed: false });
  });

  it('rolls back a failed maintenance pass and still accepts the next outcome', async () => {
    await database.recordInteractiveRunOutcome(interactiveEligibility());
    now += 1;
    await database.recordInteractiveRunOutcome(interactiveEligibility());
    now += OUTCOME_EXEMPLAR_RETENTION_MS;
    let deletions = 0;
    const failing = new AutomationMemoryDatabase({ databaseName: name, indexedDb: factory, now: () => now,
      beforeExpiredDelete: () => { if (++deletions === 2) throw new Error('injected deletion failure'); } });
    expect(await failing.garbageCollect()).toEqual({ deletedExemplars: 0, failed: true });
    expect((await database.listOutcomeExemplars()).expiredCount).toBe(2);
    expect((await database.recordInteractiveRunOutcome(interactiveEligibility())).status).toBe('created');
    expect((await database.listOutcomeExemplars()).expiredCount).toBe(0);
  });

});
