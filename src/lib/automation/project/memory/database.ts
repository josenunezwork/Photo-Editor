import {
  AUTOMATION_MEMORY_META_SCHEMA,
  canonicalProcedureSkillVersionBytesV1,
  createOutcomeExemplarV1,
  createInteractiveRunOutcomeExemplarV1,
  createProcedureSkillVersionV1,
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
  type ProcedureSkillVersionDraftV1,
  type ProcedureSkillVersionV1,
} from './types';
import { rankOutcomeExemplarsV1, type RankedOutcomeExemplarV1 } from './ranking';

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

const DEFAULT_OPEN_TIMEOUT_MS = 8_000;

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Automation memory database request failed.'));
  });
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

  constructor(options: AutomationMemoryDatabaseOptions = {}) {
    this.options = options;
    this.policy = validatePolicy({ ...DEFAULT_AUTOMATION_MEMORY_POLICY, ...options.policy });
  }

  private get now(): number {
    return (this.options.now ?? Date.now)();
  }

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const factory = this.options.indexedDb ?? globalThis.indexedDB;
      if (!factory && !this.options.openDatabase) {
        reject(new Error('IndexedDB is unavailable; automation memory cannot be persisted.'));
        return;
      }
      const open = this.options.openDatabase ?? ((name: string, version: number) => factory!.open(name, version));
      const request = open(this.options.databaseName ?? AUTOMATION_MEMORY_DB_NAME, AUTOMATION_MEMORY_DB_VERSION);
      let settled = false;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const finish = (): void => {
        settled = true;
        if (timeout !== undefined) clearTimeout(timeout);
      };
      request.onupgradeneeded = () => {
        const db = request.result;
        const tx = request.transaction;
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
      };
      request.onsuccess = () => {
        if (settled) {
          request.result.close();
          return;
        }
        finish();
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => {
        if (settled) return;
        finish();
        reject(request.error ?? new Error('Failed to open automation memory database.'));
      };
      request.onblocked = () => {
        if (settled) return;
        finish();
        reject(new Error('Automation memory database upgrade is blocked by another connection.'));
      };
      timeout = setTimeout(() => {
        if (settled) return;
        finish();
        reject(new Error('Timed out opening automation memory database.'));
      }, this.options.openTimeoutMs ?? DEFAULT_OPEN_TIMEOUT_MS);
    });
  }

  private async transact<T>(
    stores: string | readonly string[],
    mode: IDBTransactionMode,
    work: (context: TransactionContext) => Promise<T>,
  ): Promise<T> {
    const db = await this.open();
    const tx = db.transaction(stores as string | string[], mode);
    const completion = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Automation memory transaction aborted.'));
      tx.onerror = () => reject(tx.error ?? new Error('Automation memory transaction failed.'));
    });
    try {
      const result = await work({ store: (name) => tx.objectStore(name) });
      await completion;
      return result;
    } catch (error) {
      try { tx.abort(); } catch { /* The failing request may already have aborted it. */ }
      void completion.catch(() => undefined);
      throw error;
    } finally {
      db.close();
    }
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
