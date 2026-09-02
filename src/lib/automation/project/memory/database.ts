import {
  AUTOMATION_MEMORY_META_SCHEMA,
  MAX_PROCEDURE_SKILL_VERSION,
  canonicalProcedureSkillVersionBytesV1,
  createOutcomeExemplarV1,
  createInteractiveRunOutcomeExemplarV1,
  createProcedureSkillVersionV1,
  INTERACTIVE_ACTION_BY_CAPABILITY,
  parseAutomationMemoryMetaV1,
  parseOutcomeExemplarV1,
  parseOutcomeTaskProfileV1,
  parseProcedureSkillVersionV1,
  procedureSkillParameterValuesMatchV1,
  verifyOutcomeExemplarV1,
  verifyProcedureSkillVersionV1,
  type AutomationMemoryMetaV1,
  type OutcomeExemplarDraftV1,
  type InteractiveRunOutcomeEligibilityV1,
  type OutcomeExemplarV1,
  type OutcomeTaskProfileV1,
  type ProcedureSkillNextVersionDraftV1,
  type ProcedureSkillVersionDraftV1,
  type ProcedureSkillVersionV1,
} from './types';
import { rankOutcomeExemplarsV1, type RankedOutcomeExemplarV1 } from './ranking';
import {
  createAutomationIdbEnvelope,
  idbRequestResult,
  type AutomationIdbEnvelope,
} from '@/lib/automation/core/index';

export const AUTOMATION_MEMORY_DB_NAME = 'gimpshop-automation-memory';
export const AUTOMATION_MEMORY_DB_VERSION = 1;
export const PROCEDURE_SKILL_VERSIONS_STORE = 'procedureSkillVersions';
export const OUTCOME_EXEMPLARS_STORE = 'outcomeExemplars';
export const AUTOMATION_MEMORY_META_STORE = 'meta';

export interface AutomationMemoryPolicy {
  readonly maxSkillVersions: number;
  readonly maxVersionsPerSkill: number;
  readonly maxSkillArtifactBytes: number;
  readonly maxOutcomeExemplars: number;
  readonly maxOutcomeExemplarsPerSkillVersion: number;
}

export const DEFAULT_AUTOMATION_MEMORY_POLICY: AutomationMemoryPolicy = Object.freeze({
  maxSkillVersions: 128,
  maxVersionsPerSkill: 16,
  maxSkillArtifactBytes: 320 * 1_024,
  maxOutcomeExemplars: 512,
  maxOutcomeExemplarsPerSkillVersion: 32,
});

export interface AutomationMemoryDatabaseOptions {
  readonly databaseName?: string;
  readonly indexedDb?: IDBFactory;
  readonly openTimeoutMs?: number;
  readonly now?: () => number;
  readonly policy?: Partial<AutomationMemoryPolicy>;
  readonly openDatabase?: (name: string, version: number) => IDBOpenDBRequest;
}

export type SaveProcedureSkillVersionResult =
  | { readonly status: 'created'; readonly skill: ProcedureSkillVersionV1 }
  | { readonly status: 'invalid' | 'quota-exceeded' }
  | { readonly status: 'conflict'; readonly reason: 'skill-version' | 'artifact-digest' | 'corrupt-existing' };

export type SaveNextProcedureSkillVersionResult =
  | { readonly status: 'created' | 'existing'; readonly skill: ProcedureSkillVersionV1 }
  | { readonly status: 'invalid' | 'quota-exceeded' }
  | { readonly status: 'conflict'; readonly reason: 'corrupt-existing' };

export type RecordOutcomeExemplarResult =
  | { readonly status: 'created'; readonly exemplar: OutcomeExemplarV1 }
  | { readonly status: 'invalid' | 'quota-exceeded' | 'missing-skill' | 'skill-mismatch' }
  | { readonly status: 'conflict' };

export type RecordInteractiveRunOutcomeResult =
  | { readonly status: 'created'; readonly exemplar: OutcomeExemplarV1 }
  | { readonly status: 'ineligible' | 'quota-exceeded' }
  | { readonly status: 'conflict' };

export interface ProcedureSkillVersionListResult {
  readonly skills: readonly ProcedureSkillVersionV1[];
  readonly corruptCount: number;
  readonly overflowCount: number;
}

export interface OutcomeExemplarListResult {
  readonly exemplars: readonly OutcomeExemplarV1[];
  readonly corruptCount: number;
  readonly expiredCount: number;
  readonly overflowCount: number;
}

/** A bounded, verified local-only slice for an interactive review surface. */
export interface InteractiveOutcomeExemplarListResult {
  readonly exemplars: readonly OutcomeExemplarV1[];
  readonly corruptCount: number;
  readonly expiredCount: number;
  readonly overflowCount: number;
}

export interface AutomationMemoryGcResult {
  readonly deletedExpiredExemplars: number;
  readonly deletedCorruptExemplars: number;
}

export type DeleteProcedureSkillVersionResult =
  | { readonly status: 'deleted'; readonly deletedExemplars: number }
  | { readonly status: 'missing' };

interface TransactionContext {
  readonly store: (name: string) => IDBObjectStore;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return idbRequestResult(request, 'Automation memory database request failed.');
}

function validatePolicy(policy: AutomationMemoryPolicy): AutomationMemoryPolicy {
  const values = Object.values(policy);
  if (values.some((value) => !Number.isSafeInteger(value) || value <= 0)) {
    throw new TypeError('Automation memory quotas must be positive safe integers.');
  }
  if (policy.maxVersionsPerSkill > policy.maxSkillVersions
    || policy.maxOutcomeExemplarsPerSkillVersion > policy.maxOutcomeExemplars) {
    throw new TypeError('Automation memory per-artifact quotas cannot exceed total quotas.');
  }
  return Object.freeze(policy);
}

async function deleteCursorMatches(request: IDBRequest<IDBCursorWithValue | null>): Promise<number> {
  return new Promise((resolve, reject) => {
    let deleted = 0;
    request.onerror = () => reject(request.error ?? new Error('Automation memory cursor failed.'));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        resolve(deleted);
        return;
      }
      const removal = cursor.delete();
      removal.onerror = () => reject(removal.error ?? new Error('Automation memory delete failed.'));
      removal.onsuccess = () => {
        deleted += 1;
        cursor.continue();
      };
    };
  });
}

export class AutomationMemoryDatabase {
  readonly policy: AutomationMemoryPolicy;
  private readonly options: AutomationMemoryDatabaseOptions;
  private readonly envelope: AutomationIdbEnvelope;

  constructor(options: AutomationMemoryDatabaseOptions = {}) {
    this.options = options;
    this.policy = validatePolicy({ ...DEFAULT_AUTOMATION_MEMORY_POLICY, ...options.policy });
    this.envelope = createAutomationIdbEnvelope({
      databaseName: options.databaseName ?? AUTOMATION_MEMORY_DB_NAME,
      version: AUTOMATION_MEMORY_DB_VERSION,
      indexedDb: options.indexedDb,
      openDatabase: options.openDatabase,
      openTimeoutMs: options.openTimeoutMs,
      upgrade: (db, tx) => {
        if (!db.objectStoreNames.contains(PROCEDURE_SKILL_VERSIONS_STORE)) {
          const skills = db.createObjectStore(PROCEDURE_SKILL_VERSIONS_STORE, { keyPath: ['skillId', 'version'] });
          skills.createIndex('bySkillId', 'skillId');
          skills.createIndex('byArtifactDigest', 'artifactDigest', { unique: true });
        }
        if (!db.objectStoreNames.contains(OUTCOME_EXEMPLARS_STORE)) {
          const outcomes = db.createObjectStore(OUTCOME_EXEMPLARS_STORE, { keyPath: 'exemplarDigest' });
          outcomes.createIndex('bySkillVersion', ['lineage.skillId', 'lineage.skillVersion']);
          outcomes.createIndex('byCapabilityId', 'lineage.capabilityId');
          outcomes.createIndex('byExpiresAt', 'expiresAt');
          outcomes.createIndex('byCreatedAt', 'createdAt');
        }
        if (!db.objectStoreNames.contains(AUTOMATION_MEMORY_META_STORE)) {
          const meta = db.createObjectStore(AUTOMATION_MEMORY_META_STORE, { keyPath: 'key' });
          const record: AutomationMemoryMetaV1 = {
            key: 'schema',
            schemaVersion: AUTOMATION_MEMORY_META_SCHEMA,
            updatedAt: 0,
            deletedExpiredExemplars: 0,
            deletedCorruptExemplars: 0,
          };
          meta.add(record);
        } else if (tx) {
          tx.objectStore(AUTOMATION_MEMORY_META_STORE).put({
            key: 'schema',
            schemaVersion: AUTOMATION_MEMORY_META_SCHEMA,
            updatedAt: 0,
            deletedExpiredExemplars: 0,
            deletedCorruptExemplars: 0,
          } satisfies AutomationMemoryMetaV1);
        }
      },
      messages: {
        unavailable: 'IndexedDB is unavailable; automation memory cannot be persisted.',
        openFailed: 'Failed to open automation memory database.',
        blocked: 'Automation memory database upgrade is blocked by another connection.',
        timeout: 'Timed out opening automation memory database.',
        transactionAborted: 'Automation memory transaction aborted.',
        transactionFailed: 'Automation memory transaction failed.',
      },
    });
  }

  private get now(): number {
    return (this.options.now ?? Date.now)();
  }

  private transact<T>(
    stores: string | readonly string[],
    mode: IDBTransactionMode,
    work: (context: TransactionContext) => Promise<T>,
  ): Promise<T> {
    return this.envelope.transact(stores, mode, (tx) =>
      work({ store: (name) => tx.objectStore(name) }),
    );
  }

  async saveProcedureSkillVersion(draft: ProcedureSkillVersionDraftV1): Promise<SaveProcedureSkillVersionResult> {
    const skill = await createProcedureSkillVersionV1(draft, this.now);
    if (!skill) return { status: 'invalid' };
    try {
      if (canonicalProcedureSkillVersionBytesV1(skill) > this.policy.maxSkillArtifactBytes) return { status: 'quota-exceeded' };
    } catch {
      return { status: 'invalid' };
    }
    return this.transact(PROCEDURE_SKILL_VERSIONS_STORE, 'readwrite', async ({ store }) => {
      const skills = store(PROCEDURE_SKILL_VERSIONS_STORE);
      const existingKey = await requestResult(skills.get([skill.skillId, skill.version]));
      if (existingKey !== undefined) {
        return { status: 'conflict', reason: parseProcedureSkillVersionV1(existingKey) ? 'skill-version' : 'corrupt-existing' };
      }
      const existingDigest = await requestResult(skills.index('byArtifactDigest').get(skill.artifactDigest));
      if (existingDigest !== undefined) {
        return { status: 'conflict', reason: parseProcedureSkillVersionV1(existingDigest) ? 'artifact-digest' : 'corrupt-existing' };
      }
      const [total, perSkill] = await Promise.all([
        requestResult(skills.count()),
        requestResult(skills.index('bySkillId').count(skill.skillId)),
      ]);
      if (total >= this.policy.maxSkillVersions || perSkill >= this.policy.maxVersionsPerSkill) {
        return { status: 'quota-exceeded' };
      }
      await requestResult(skills.add(skill));
      return { status: 'created', skill };
    });
  }

  /**
   * Allocates the next immutable version inside the same read/write
   * transaction that inserts it. Two tabs can therefore race safely without
   * overwriting a version or relying on a stale Zustand snapshot.
   */
  async saveNextProcedureSkillVersion(
    draft: ProcedureSkillNextVersionDraftV1,
  ): Promise<SaveNextProcedureSkillVersionResult> {
    const prepared = await createProcedureSkillVersionV1({
      ...draft,
      version: 1,
    }, this.now);
    if (!prepared) return { status: 'invalid' };
    try {
      if (canonicalProcedureSkillVersionBytesV1(prepared) > this.policy.maxSkillArtifactBytes)
        return { status: 'quota-exceeded' };
    } catch {
      return { status: 'invalid' };
    }
    const result = await this.transact(PROCEDURE_SKILL_VERSIONS_STORE, 'readwrite', async ({ store }) => {
      const skills = store(PROCEDURE_SKILL_VERSIONS_STORE);
      const byArtifactDigest = skills.index('byArtifactDigest');
      const duplicate = await requestResult(byArtifactDigest.get(prepared.artifactDigest));
      if (duplicate !== undefined) {
        const existing = parseProcedureSkillVersionV1(duplicate);
        return existing
          ? { status: 'existing-candidate' as const, skill: existing }
          : { status: 'conflict' as const, reason: 'corrupt-existing' as const };
      }

      const bySkillId = skills.index('bySkillId');
      const [total, rawVersions] = await Promise.all([
        requestResult(skills.count()),
        requestResult(bySkillId.getAll(prepared.skillId)),
      ]);
      if (
        total >= this.policy.maxSkillVersions ||
        rawVersions.length >= this.policy.maxVersionsPerSkill
      )
        return { status: 'quota-exceeded' as const };

      let highestVersion = 0;
      for (const raw of rawVersions) {
        const existing = parseProcedureSkillVersionV1(raw);
        if (!existing || existing.skillId !== prepared.skillId)
          return { status: 'conflict' as const, reason: 'corrupt-existing' as const };
        highestVersion = Math.max(highestVersion, existing.version);
      }
      const version = highestVersion + 1;
      if (!Number.isSafeInteger(version) || version > MAX_PROCEDURE_SKILL_VERSION)
        return { status: 'quota-exceeded' as const };
      const skill = Object.freeze({ ...prepared, version });
      try {
        if (canonicalProcedureSkillVersionBytesV1(skill) > this.policy.maxSkillArtifactBytes)
          return { status: 'quota-exceeded' as const };
      } catch {
        return { status: 'invalid' as const };
      }
      await requestResult(skills.add(skill));
      return { status: 'created' as const, skill };
    });
    if (result.status !== 'existing-candidate') return result;
    const verified = await verifyProcedureSkillVersionV1(result.skill);
    return verified
      ? { status: 'existing', skill: verified }
      : { status: 'conflict', reason: 'corrupt-existing' };
  }

  async loadProcedureSkillVersion(skillId: string, version: number): Promise<ProcedureSkillVersionV1 | null> {
    const raw = await this.transact(PROCEDURE_SKILL_VERSIONS_STORE, 'readonly', async ({ store }) => {
      const raw = await requestResult(store(PROCEDURE_SKILL_VERSIONS_STORE).get([skillId, version]));
      return raw === undefined ? null : raw;
    });
    return raw === null ? null : verifyProcedureSkillVersionV1(raw);
  }

  async listProcedureSkillVersions(): Promise<ProcedureSkillVersionListResult> {
    const snapshot = await this.transact(PROCEDURE_SKILL_VERSIONS_STORE, 'readonly', async ({ store }) => {
      const skills = store(PROCEDURE_SKILL_VERSIONS_STORE);
      const total = await requestResult(skills.count());
      const raw = await requestResult(skills.getAll(undefined, this.policy.maxSkillVersions));
      return { total, raw };
    });
    const valid: ProcedureSkillVersionV1[] = [];
    let corruptCount = 0;
    for (const value of snapshot.raw) {
      const parsed = await verifyProcedureSkillVersionV1(value);
      if (parsed) valid.push(parsed);
      else corruptCount += 1;
    }
    valid.sort((left, right) => left.skillId.localeCompare(right.skillId) || right.version - left.version);
    return Object.freeze({
      skills: Object.freeze(valid),
      corruptCount,
      overflowCount: Math.max(0, snapshot.total - snapshot.raw.length),
    });
  }

  async recordOutcomeExemplar(draft: OutcomeExemplarDraftV1): Promise<RecordOutcomeExemplarResult> {
    const exemplar = await createOutcomeExemplarV1(draft, this.now);
    if (!exemplar) return { status: 'invalid' };
    const lineage = exemplar.lineage;
    if (lineage.kind !== 'procedure-skill-v1') return { status: 'invalid' };
    const verifiedSkill = await this.loadProcedureSkillVersion(lineage.skillId, lineage.skillVersion);
    if (!verifiedSkill) return { status: 'missing-skill' };
    if (verifiedSkill.artifactDigest !== lineage.skillArtifactDigest
      || !procedureSkillParameterValuesMatchV1(verifiedSkill, exemplar.actionProjection.parameters)) return { status: 'skill-mismatch' };
    return this.transact([PROCEDURE_SKILL_VERSIONS_STORE, OUTCOME_EXEMPLARS_STORE], 'readwrite', async ({ store }) => {
      const skills = store(PROCEDURE_SKILL_VERSIONS_STORE);
      const outcomes = store(OUTCOME_EXEMPLARS_STORE);
      const skillRaw = await requestResult(skills.get([lineage.skillId, lineage.skillVersion]));
      if (skillRaw === undefined) return { status: 'missing-skill' };
      const skill = parseProcedureSkillVersionV1(skillRaw);
      if (!skill || skill.artifactDigest !== verifiedSkill.artifactDigest) return { status: 'skill-mismatch' };
      const existing = await requestResult(outcomes.get(exemplar.exemplarDigest));
      if (existing !== undefined) return { status: 'conflict' };
      const [total, perVersion] = await Promise.all([
        requestResult(outcomes.count()),
        requestResult(outcomes.index('bySkillVersion').count([lineage.skillId, lineage.skillVersion])),
      ]);
      if (total >= this.policy.maxOutcomeExemplars || perVersion >= this.policy.maxOutcomeExemplarsPerSkillVersion) {
        return { status: 'quota-exceeded' };
      }
      await requestResult(outcomes.add(exemplar));
      return { status: 'created', exemplar };
    });
  }

  async recordInteractiveRunOutcome(
    eligibility: InteractiveRunOutcomeEligibilityV1,
  ): Promise<RecordInteractiveRunOutcomeResult> {
    const exemplar = await createInteractiveRunOutcomeExemplarV1(eligibility, this.now);
    if (!exemplar) return { status: 'ineligible' };
    const lineage = exemplar.lineage;
    if (lineage.kind !== 'interactive-agent-run-v1') return { status: 'ineligible' };
    return this.transact(OUTCOME_EXEMPLARS_STORE, 'readwrite', async ({ store }) => {
      const outcomes = store(OUTCOME_EXEMPLARS_STORE);
      if (await requestResult(outcomes.get(exemplar.exemplarDigest)) !== undefined) return { status: 'conflict' };
      const [total, perCapability] = await Promise.all([
        requestResult(outcomes.count()),
        requestResult(outcomes.index('byCapabilityId').count(lineage.capabilityId)),
      ]);
      if (total >= this.policy.maxOutcomeExemplars || perCapability >= this.policy.maxOutcomeExemplarsPerSkillVersion) {
        return { status: 'quota-exceeded' };
      }
      await requestResult(outcomes.add(exemplar));
      return { status: 'created', exemplar };
    });
  }

  async listOutcomeExemplars(): Promise<OutcomeExemplarListResult> {
    const now = this.now;
    const snapshot = await this.transact(OUTCOME_EXEMPLARS_STORE, 'readonly', async ({ store }) => {
      const outcomes = store(OUTCOME_EXEMPLARS_STORE);
      const total = await requestResult(outcomes.count());
      const raw = await requestResult(outcomes.getAll(undefined, this.policy.maxOutcomeExemplars));
      return { total, raw };
    });
    const valid: OutcomeExemplarV1[] = [];
    let corruptCount = 0;
    let expiredCount = 0;
    for (const value of snapshot.raw) {
      const parsed = await verifyOutcomeExemplarV1(value);
      if (!parsed) corruptCount += 1;
      else if (parsed.expiresAt <= now) expiredCount += 1;
      else valid.push(parsed);
    }
    valid.sort((left, right) => right.createdAt - left.createdAt || left.exemplarDigest.localeCompare(right.exemplarDigest));
    return Object.freeze({
      exemplars: Object.freeze(valid),
      corruptCount,
      expiredCount,
      overflowCount: Math.max(0, snapshot.total - snapshot.raw.length),
    });
  }

  /**
   * Returns only verified, unexpired exemplars for one admitted interactive
   * capability.  This is deliberately not a general search surface: callers
   * receive no procedure-skill lineage and the database cap is applied before
   * anything reaches presentation code.
   */
  async listInteractiveOutcomeExemplars(capabilityId: string): Promise<InteractiveOutcomeExemplarListResult> {
    if (!Object.prototype.hasOwnProperty.call(INTERACTIVE_ACTION_BY_CAPABILITY, capabilityId)) {
      return Object.freeze({ exemplars: Object.freeze([]), corruptCount: 0, expiredCount: 0, overflowCount: 0 });
    }
    const now = this.now;
    const snapshot = await this.transact(OUTCOME_EXEMPLARS_STORE, 'readonly', async ({ store }) => {
      const index = store(OUTCOME_EXEMPLARS_STORE).index('byCapabilityId');
      const total = await requestResult(index.count(capabilityId));
      if (total > this.policy.maxOutcomeExemplarsPerSkillVersion) return { total, raw: [] };
      const raw = await requestResult(index.getAll(capabilityId, this.policy.maxOutcomeExemplarsPerSkillVersion));
      return { total, raw };
    });
    if (snapshot.total > this.policy.maxOutcomeExemplarsPerSkillVersion) {
      return Object.freeze({
        exemplars: Object.freeze([]),
        corruptCount: 0,
        expiredCount: 0,
        overflowCount: snapshot.total - this.policy.maxOutcomeExemplarsPerSkillVersion,
      });
    }
    const valid: OutcomeExemplarV1[] = [];
    let corruptCount = 0;
    let expiredCount = 0;
    for (const value of snapshot.raw) {
      const exemplar = await verifyOutcomeExemplarV1(value);
      if (!exemplar) {
        corruptCount += 1;
      } else if (exemplar.expiresAt <= now) {
        expiredCount += 1;
      } else if (
        exemplar.lineage.kind === 'interactive-agent-run-v1'
        && exemplar.lineage.capabilityId === capabilityId
        && exemplar.actionProjection.action === INTERACTIVE_ACTION_BY_CAPABILITY[capabilityId]
      ) {
        valid.push(exemplar);
      } else {
        // A mismatched index record is corrupt for this narrow query. Do not
        // let a stale or manually altered record cross this UI boundary.
        corruptCount += 1;
      }
    }
    valid.sort((left, right) => right.createdAt - left.createdAt || left.exemplarDigest.localeCompare(right.exemplarDigest));
    return Object.freeze({
      exemplars: Object.freeze(valid.slice(0, this.policy.maxOutcomeExemplarsPerSkillVersion)),
      corruptCount,
      expiredCount,
      overflowCount: 0,
    });
  }

  async rankOutcomeExemplars(profile: OutcomeTaskProfileV1): Promise<readonly RankedOutcomeExemplarV1[]> {
    if (!parseOutcomeTaskProfileV1(profile)) return Object.freeze([]);
    const listed = await this.listOutcomeExemplars();
    return rankOutcomeExemplarsV1(listed.exemplars, profile, this.now);
  }

  async deleteProcedureSkillVersion(skillId: string, version: number): Promise<DeleteProcedureSkillVersionResult> {
    return this.transact([PROCEDURE_SKILL_VERSIONS_STORE, OUTCOME_EXEMPLARS_STORE], 'readwrite', async ({ store }) => {
      const skills = store(PROCEDURE_SKILL_VERSIONS_STORE);
      const key: IDBValidKey = [skillId, version];
      const raw = await requestResult(skills.get(key));
      if (raw === undefined) return { status: 'missing' };
      const deletedExemplars = await deleteCursorMatches(
        store(OUTCOME_EXEMPLARS_STORE).index('bySkillVersion').openCursor(key),
      );
      await requestResult(skills.delete(key));
      return { status: 'deleted', deletedExemplars };
    });
  }

  async collectGarbage(): Promise<AutomationMemoryGcResult> {
    const now = this.now;
    return this.transact([OUTCOME_EXEMPLARS_STORE, AUTOMATION_MEMORY_META_STORE], 'readwrite', async ({ store }) => {
      const outcomes = store(OUTCOME_EXEMPLARS_STORE);
      let deletedExpiredExemplars = 0;
      let deletedCorruptExemplars = 0;
      await new Promise<void>((resolve, reject) => {
        const request = outcomes.openCursor();
        request.onerror = () => reject(request.error ?? new Error('Automation memory GC cursor failed.'));
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) {
            resolve();
            return;
          }
          const parsed = parseOutcomeExemplarV1(cursor.value);
          if (!parsed || parsed.expiresAt <= now) {
            const corrupt = !parsed;
            const removal = cursor.delete();
            removal.onerror = () => reject(removal.error ?? new Error('Automation memory GC delete failed.'));
            removal.onsuccess = () => {
              if (corrupt) deletedCorruptExemplars += 1;
              else deletedExpiredExemplars += 1;
              cursor.continue();
            };
          } else cursor.continue();
        };
      });
      const maintenance: AutomationMemoryMetaV1 = {
        key: 'maintenance',
        schemaVersion: AUTOMATION_MEMORY_META_SCHEMA,
        updatedAt: now,
        deletedExpiredExemplars,
        deletedCorruptExemplars,
      };
      await requestResult(store(AUTOMATION_MEMORY_META_STORE).put(maintenance));
      return Object.freeze({ deletedExpiredExemplars, deletedCorruptExemplars });
    });
  }

  async loadMeta(key: AutomationMemoryMetaV1['key']): Promise<AutomationMemoryMetaV1 | null> {
    return this.transact(AUTOMATION_MEMORY_META_STORE, 'readonly', async ({ store }) => {
      const raw = await requestResult(store(AUTOMATION_MEMORY_META_STORE).get(key));
      return raw === undefined ? null : parseAutomationMemoryMetaV1(raw);
    });
  }
}
