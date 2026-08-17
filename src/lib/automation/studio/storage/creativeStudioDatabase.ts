/** Local-only, bounded Creative Studio persistence. */
import {
  canonicalCreativeStudioArtifactV1,
  digestCreativeStudioArtifactV1,
  parseBrandPolicyV1,
  parseCreativeDirectionV1,
  parseCreativeStudioBriefV1,
  parseReferenceBoardV1,
  parseCreativeStudioSessionV1,
  parseDesignCandidateArtifactV1,
  parseDesignCandidateSpecV1,
  parseDesignCritiqueV1,
  parseStudioReceiptV1,
  parseStudioTaskGraphV1,
  parseStudioDecisionV1,
  transitionCreativeStudioSessionV1,
  type CreativeStudioSessionV1,
  type ReferenceBoardItemV1,
  type StudioDigest,
} from '../contracts';
import { createAutomationIdbEnvelope, idbRequestResult, type AutomationIdbEnvelope } from '../../core/idb';
import { readDenseDataArray, readExactDataRecord } from '../../core/exactData';

export const CREATIVE_STUDIO_DB_NAME = 'gimpshop-creative-studio';
/**
 * Pre-release, non-destructive schema cutover. Studio was never shipped, but
 * V1 development rows use an incompatible session/candidate grammar. V2 uses
 * fresh stores and leaves every V1 store untouched for explicit rollback or
 * manual cleanup; Phase 1 code can neither read nor silently accept V1 rows.
 */
export const CREATIVE_STUDIO_DB_VERSION = 2;
export const CREATIVE_STUDIO_SESSIONS_STORE = 'sessions-v2';
export const CREATIVE_STUDIO_ARTIFACTS_STORE = 'artifacts-v2';
export const CREATIVE_STUDIO_REFERENCES_STORE = 'references-v2';
export const CREATIVE_STUDIO_PREVIEWS_STORE = 'previews-v2';
export const CREATIVE_STUDIO_STORAGE_POLICY = Object.freeze({ maxSessions: 20, maxArtifactsPerSession: 64, maxArtifacts: 512, maxArtifactCanonicalBytes: 64 * 1_024, maxArtifactCanonicalBytesTotal: 4 * 1_024 * 1_024, maxPreviewsPerSession: 8, maxPreviews: 64, maxReferencesPerSession: 24, maxReferences: 480 });
export const CREATIVE_STUDIO_STORAGE_KIND_ADMISSION_V1 = Object.freeze({
  'creative-studio-brief': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'objective', 'audience', 'deliverable', 'hierarchy', 'requiredCopy', 'constraints', 'acceptanceCriteria']) }),
  'brand-policy': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'summary', 'allowedColors', 'allowedFontFamilies', 'rules']) }),
  'reference-board': Object.freeze({ store: 'references', fields: Object.freeze(['digest', 'role', 'width', 'height']) }),
  'creative-direction': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'direction', 'rationale', 'hierarchy', 'referenceDigests']) }),
  'design-candidate-spec': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'briefDigest', 'brandPolicyDigest', 'referenceBoardDigest', 'source', 'directionDigest', 'canvasWidth', 'canvasHeight', 'elements']) }),
  'design-candidate-artifact': Object.freeze({ store: 'previews', fields: Object.freeze(['version', 'kind', 'candidateDigest', 'source', 'previewDigest', 'previewWidth', 'previewHeight', 'previewByteLength']) }),
  'design-critique': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'role', 'candidateDigest', 'disposition', 'rationale', 'evidence']) }),
  'studio-task-graph': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'tasks']) }),
  'studio-decision': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'candidateDigest', 'rationale', 'accepted']) }),
  'studio-receipt': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'briefDigest', 'source', 'candidateDigest', 'previewDigest', 'decisionDigest', 'outcome']) }),
  'creative-studio-session': Object.freeze({ store: 'sessions', fields: Object.freeze(['version', 'kind', 'phase', 'briefDigest', 'source', 'generation', 'candidateDigests', 'selectedCandidateDigest', 'publishedReceiptDigest']) }),
} as const);
const DIGEST = /^[a-f0-9]{64}$/u;
type GenericArtifactKind = {
  [Kind in keyof typeof CREATIVE_STUDIO_STORAGE_KIND_ADMISSION_V1]:
    (typeof CREATIVE_STUDIO_STORAGE_KIND_ADMISSION_V1)[Kind]['store'] extends 'artifacts' ? Kind : never;
}[keyof typeof CREATIVE_STUDIO_STORAGE_KIND_ADMISSION_V1];
const GENERIC_ARTIFACT_FIELD_PROJECTIONS: Readonly<Record<GenericArtifactKind, (value: unknown) => unknown | null>> = Object.freeze({
  'creative-studio-brief': parseCreativeStudioBriefV1,
  'brand-policy': parseBrandPolicyV1,
  'creative-direction': parseCreativeDirectionV1,
  'design-candidate-spec': parseDesignCandidateSpecV1,
  'design-critique': parseDesignCritiqueV1,
  'studio-task-graph': parseStudioTaskGraphV1,
  'studio-decision': parseStudioDecisionV1,
  'studio-receipt': parseStudioReceiptV1,
});

export interface CreativeStudioDatabaseOptions {
  readonly databaseName?: string;
  readonly indexedDb?: IDBFactory;
  readonly openTimeoutMs?: number;
  readonly now?: () => number;
  readonly openDatabase?: (name: string, version: number) => IDBOpenDBRequest;
  /** Narrow test/host seam; it owns transport mechanics, never Studio policy. */
  readonly idbEnvelope?: AutomationIdbEnvelope;
  /** Narrow request seam for deterministic IndexedDB request-failure tests. */
  readonly idbRequestResult?: <T>(request: IDBRequest<T>, failureMessage: string) => Promise<T>;
}
export type CreativeStudioPersistence = 'persistent' | 'ephemeral';
export type StudioSaveResult = Readonly<{ status: 'created' | 'existing' | 'conflict' | 'invalid' | 'quota-exceeded' | 'unavailable' | 'failed'; persistence: CreativeStudioPersistence }>;
export type StudioArtifactReadResult = Readonly<{ status: 'loaded' | 'missing' | 'corrupt' | 'unavailable'; artifact: unknown | null; persistence: CreativeStudioPersistence }>;
export interface StudioSessionSnapshotV1 { readonly sessionKey: StudioDigest; readonly version: number; readonly session: CreativeStudioSessionV1; readonly createdAt: number; readonly updatedAt: number; }
export interface StudioListSessionsResultV1 { readonly status: 'listed' | 'unavailable'; readonly sessions: readonly StudioSessionSnapshotV1[]; readonly corruptCount: number; readonly overflowCount: number; readonly persistence: CreativeStudioPersistence; }
interface SessionRow extends StudioSessionSnapshotV1 { readonly kind: 'creative-studio-session-row-v2'; }
interface ArtifactRow { readonly key: [StudioDigest, StudioDigest]; readonly sessionKey: StudioDigest; readonly generation: number; readonly digest: StudioDigest; readonly canonical: string; readonly createdAt: number; }
/** Metadata only. ADR 0035 does not authorize durable reference pixels. */
interface ReferenceMetadata { readonly digest: StudioDigest; readonly role: ReferenceBoardItemV1['role']; readonly width: number; readonly height: number; }
interface ReferenceRow { readonly key: [StudioDigest, StudioDigest]; readonly sessionKey: StudioDigest; readonly generation: number; readonly digest: StudioDigest; readonly references: readonly ReferenceMetadata[]; readonly createdAt: number; }
interface PreviewRow { readonly key: [StudioDigest, StudioDigest]; readonly sessionKey: StudioDigest; readonly generation: number; readonly digest: StudioDigest; readonly metadata: unknown; readonly createdAt: number; }

function validKey(value: unknown): value is StudioDigest { return typeof value === 'string' && DIGEST.test(value); }
function validTime(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0; }
function compositeKey(value: unknown, sessionKey: StudioDigest, digest: StudioDigest): [StudioDigest, StudioDigest] | null {
  const values = readDenseDataArray(value, 2);
  return values?.length === 2 && values[0] === sessionKey && values[1] === digest ? [sessionKey, digest] : null;
}
function row(value: unknown): SessionRow | null {
  const candidate = readExactDataRecord(value, { required: ['kind', 'sessionKey', 'version', 'session', 'createdAt', 'updatedAt'] });
  const session = candidate && parseCreativeStudioSessionV1(candidate.session);
  return candidate && candidate.kind === 'creative-studio-session-row-v2' && validKey(candidate.sessionKey) && typeof candidate.version === 'number' && Number.isSafeInteger(candidate.version) && candidate.version >= 1 && validTime(candidate.createdAt) && validTime(candidate.updatedAt) && session && session.phase !== 'published'
    ? Object.freeze({ kind: 'creative-studio-session-row-v2', sessionKey: candidate.sessionKey, version: candidate.version, session, createdAt: candidate.createdAt, updatedAt: candidate.updatedAt }) : null;
}
/**
 * Each parser projects only the semantic fields named by the matrix above.
 * No string-content heuristic participates in admission: prose stays prose,
 * while kinds with an image-capable field grammar have no generic-store path.
 */
function artifact(value: unknown): unknown | null {
  for (const project of Object.values(GENERIC_ARTIFACT_FIELD_PROJECTIONS)) {
    const parsed = project(value);
    if (parsed && parseStudioReceiptV1(parsed)?.outcome !== 'published') return parsed;
  }
  return null;
}
function storedArtifactRow(value: unknown): ArtifactRow | null {
  const candidate = readExactDataRecord(value, { required: ['key', 'sessionKey', 'generation', 'digest', 'canonical', 'createdAt'] });
  if (!candidate || !validKey(candidate.sessionKey) || !validTime(candidate.generation) || !validKey(candidate.digest) || !compositeKey(candidate.key, candidate.sessionKey, candidate.digest) || typeof candidate.canonical !== 'string' || !validTime(candidate.createdAt)) return null;
  try {
    const parsed = JSON.parse(candidate.canonical) as unknown;
    if (!artifact(parsed) || canonicalCreativeStudioArtifactV1(parsed) !== candidate.canonical) return null;
  } catch { return null; }
  return Object.freeze({ key: [candidate.sessionKey, candidate.digest] as [StudioDigest, StudioDigest], sessionKey: candidate.sessionKey, generation: candidate.generation, digest: candidate.digest, canonical: candidate.canonical, createdAt: candidate.createdAt });
}
function storedReferenceRow(value: unknown): ReferenceRow | null {
  const candidate = readExactDataRecord(value, { required: ['key', 'sessionKey', 'generation', 'digest', 'references', 'createdAt'] });
  const values = candidate && readDenseDataArray(candidate.references, CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession);
  if (!candidate || !validKey(candidate.sessionKey) || !validTime(candidate.generation) || !validKey(candidate.digest) || !compositeKey(candidate.key, candidate.sessionKey, candidate.digest) || !validTime(candidate.createdAt) || !values) return null;
  const references: ReferenceMetadata[] = [];
  for (const value of values) {
    const reference = readExactDataRecord(value, { required: ['digest', 'role', 'width', 'height'] });
    const parsed = reference && parseReferenceMetadata({ ...reference, summary: 'stored locally' });
    if (!parsed || references.some((current) => current.digest === parsed.digest)) return null;
    references.push(Object.freeze({ digest: parsed.digest, role: parsed.role, width: parsed.width, height: parsed.height }));
  }
  return Object.freeze({ key: [candidate.sessionKey, candidate.digest] as [StudioDigest, StudioDigest], sessionKey: candidate.sessionKey, generation: candidate.generation, digest: candidate.digest, references: Object.freeze(references), createdAt: candidate.createdAt });
}
function storedPreviewRow(value: unknown): PreviewRow | null {
  const candidate = readExactDataRecord(value, { required: ['key', 'sessionKey', 'generation', 'digest', 'metadata', 'createdAt'] });
  if (!candidate || !validKey(candidate.sessionKey) || !validTime(candidate.generation) || !validKey(candidate.digest) || !compositeKey(candidate.key, candidate.sessionKey, candidate.digest) || !validTime(candidate.createdAt)) return null;
  const metadata = parseDesignCandidateArtifactV1(candidate.metadata);
  return metadata && metadata.previewDigest === candidate.digest ? Object.freeze({ key: [candidate.sessionKey, candidate.digest] as [StudioDigest, StudioDigest], sessionKey: candidate.sessionKey, generation: candidate.generation, digest: candidate.digest, metadata, createdAt: candidate.createdAt }) : null;
}
function parseReferenceMetadata(value: unknown): ReferenceBoardItemV1 | null {
  const board = parseReferenceBoardV1({ version: 'creative-studio-v1', kind: 'reference-board', references: [value] });
  return board?.references[0] ?? null;
}
function terminal(session: CreativeStudioSessionV1): boolean {
  return session.phase === 'published' || session.phase === 'cancelled' || session.phase === 'failed';
}
function sameSource(left: CreativeStudioSessionV1['source'], right: CreativeStudioSessionV1['source']): boolean {
  return left.sourceDigest === right.sourceDigest && left.sourceRevision === right.sourceRevision;
}
function parsedStoredArtifact(value: unknown, digest: StudioDigest, generation: number): unknown | null {
  const stored = storedArtifactRow(value);
  if (!stored || stored.digest !== digest || stored.generation !== generation) return null;
  try {
    return JSON.parse(stored.canonical) as unknown;
  } catch { return null; }
}
type ReadRelatedRow = (digest: StudioDigest) => Promise<unknown>;
async function candidateStoredForSession(session: CreativeStudioSessionV1, digest: StudioDigest, readArtifact: ReadRelatedRow): Promise<boolean> {
  if (!session.candidateDigests.includes(digest)) return false;
  const parsed = parseDesignCandidateSpecV1(parsedStoredArtifact(await readArtifact(digest), digest, session.generation));
  return Boolean(parsed && parsed.briefDigest === session.briefDigest && sameSource(parsed.source, session.source));
}
async function candidateDependenciesPersisted(
  session: CreativeStudioSessionV1,
  candidate: NonNullable<ReturnType<typeof parseDesignCandidateSpecV1>>,
  readArtifact: ReadRelatedRow,
  readReference: ReadRelatedRow,
): Promise<boolean> {
  const brief = parseCreativeStudioBriefV1(parsedStoredArtifact(await readArtifact(candidate.briefDigest), candidate.briefDigest, session.generation));
  const brand = candidate.brandPolicyDigest === null ? null : parseBrandPolicyV1(parsedStoredArtifact(await readArtifact(candidate.brandPolicyDigest), candidate.brandPolicyDigest, session.generation));
  const direction = parseCreativeDirectionV1(parsedStoredArtifact(await readArtifact(candidate.directionDigest), candidate.directionDigest, session.generation));
  const references = storedReferenceRow(await readReference(candidate.referenceBoardDigest));
  return Boolean(brief && (candidate.brandPolicyDigest === null || brand) && direction && references && references.digest === candidate.referenceBoardDigest && references.generation === session.generation && direction.referenceDigests.every((digest) => references.references.some((reference) => reference.digest === digest)));
}
async function selectedDependenciesPersisted(
  session: CreativeStudioSessionV1,
  readArtifact: ReadRelatedRow,
  artifactRows: readonly unknown[],
  previewRows: readonly unknown[],
): Promise<boolean> {
  const digest = session.selectedCandidateDigest;
  if (!digest || !await candidateStoredForSession(session, digest, readArtifact)) return false;
  let acceptedDecision = false;
  for (const value of artifactRows) {
    const stored = storedArtifactRow(value);
    if (!stored || stored.generation !== session.generation) continue;
    const decision = parseStudioDecisionV1(parsedStoredArtifact(value, stored.digest, session.generation));
    if (decision?.candidateDigest === digest && decision.accepted) acceptedDecision = true;
  }
  const preview = previewRows.map(storedPreviewRow).find((value) => {
    if (!value || value.generation !== session.generation) return false;
    const metadata = parseDesignCandidateArtifactV1(value.metadata);
    return metadata?.candidateDigest === digest && sameSource(metadata.source, session.source);
  });
  return acceptedDecision && Boolean(preview);
}
async function artifactMatchesSession(
  session: CreativeStudioSessionV1,
  value: unknown,
  digest: StudioDigest,
  readArtifact: ReadRelatedRow,
  readReference: ReadRelatedRow,
  readPreview: ReadRelatedRow,
): Promise<boolean> {
  const brief = parseCreativeStudioBriefV1(value);
  if (brief) return digest === session.briefDigest;
  const candidate = parseDesignCandidateSpecV1(value);
  if (candidate) return session.candidateDigests.includes(digest) && candidate.briefDigest === session.briefDigest && sameSource(candidate.source, session.source) && await candidateDependenciesPersisted(session, candidate, readArtifact, readReference);
  const critique = parseDesignCritiqueV1(value);
  if (critique) return candidateStoredForSession(session, critique.candidateDigest, readArtifact);
  const decision = parseStudioDecisionV1(value);
  if (decision) return candidateStoredForSession(session, decision.candidateDigest, readArtifact);
  const receipt = parseStudioReceiptV1(value);
  if (receipt) {
    if (receipt.outcome === 'published' || receipt.briefDigest !== session.briefDigest || !sameSource(receipt.source, session.source) || !await candidateStoredForSession(session, receipt.candidateDigest, readArtifact)) return false;
    if ((receipt.outcome === 'selected' && (session.phase !== 'selected' || session.selectedCandidateDigest !== receipt.candidateDigest)) || (receipt.outcome === 'cancelled' && session.phase !== 'cancelled') || (receipt.outcome === 'failed' && session.phase !== 'failed')) return false;
    const decisionValue = parseStudioDecisionV1(parsedStoredArtifact(await readArtifact(receipt.decisionDigest), receipt.decisionDigest, session.generation));
    const previewValue = storedPreviewRow(await readPreview(receipt.previewDigest));
    const previewMetadata = previewValue ? parseDesignCandidateArtifactV1(previewValue.metadata) : null;
    return Boolean(decisionValue && decisionValue.candidateDigest === receipt.candidateDigest && decisionValue.accepted === (receipt.outcome === 'selected') && previewValue && previewValue.generation === session.generation && previewValue.digest === receipt.previewDigest && previewMetadata && previewMetadata.candidateDigest === receipt.candidateDigest && sameSource(previewMetadata.source, session.source));
  }
  // Every remaining generic-store kind is a closed field projection with no
  // image-capable value slot, live identity, or execution authority.
  return Boolean(parseBrandPolicyV1(value) || parseCreativeDirectionV1(value) || parseStudioTaskGraphV1(value));
}

export class CreativeStudioDatabase {
  private readonly envelope: AutomationIdbEnvelope;
  private readonly options: CreativeStudioDatabaseOptions;
  private readonly ephemeralSessions = new Map<StudioDigest, SessionRow>();
  private readonly ephemeralArtifacts = new Map<string, ArtifactRow>();
  private readonly ephemeralReferences = new Map<string, ReferenceRow>();
  private readonly ephemeralPreviews = new Map<string, PreviewRow>();
  private forceEphemeral = false;
  private lastFailure: 'quota-exceeded' | 'unavailable' = 'unavailable';
  constructor(options: CreativeStudioDatabaseOptions = {}) {
    this.options = options;
    this.forceEphemeral = !options.idbEnvelope && !options.openDatabase && !(options.indexedDb ?? globalThis.indexedDB);
    this.envelope = options.idbEnvelope ?? createAutomationIdbEnvelope({ databaseName: options.databaseName ?? CREATIVE_STUDIO_DB_NAME, version: CREATIVE_STUDIO_DB_VERSION, indexedDb: options.indexedDb, openDatabase: options.openDatabase, openTimeoutMs: options.openTimeoutMs, upgrade: (db) => {
      if (!db.objectStoreNames.contains(CREATIVE_STUDIO_SESSIONS_STORE)) { const store = db.createObjectStore(CREATIVE_STUDIO_SESSIONS_STORE, { keyPath: 'sessionKey' }); store.createIndex('byUpdatedAt', 'updatedAt'); }
      if (!db.objectStoreNames.contains(CREATIVE_STUDIO_ARTIFACTS_STORE)) { const store = db.createObjectStore(CREATIVE_STUDIO_ARTIFACTS_STORE, { keyPath: 'key' }); store.createIndex('bySessionKey', 'sessionKey'); }
      if (!db.objectStoreNames.contains(CREATIVE_STUDIO_REFERENCES_STORE)) { const store = db.createObjectStore(CREATIVE_STUDIO_REFERENCES_STORE, { keyPath: 'key' }); store.createIndex('bySessionKey', 'sessionKey'); }
      if (!db.objectStoreNames.contains(CREATIVE_STUDIO_PREVIEWS_STORE)) { const store = db.createObjectStore(CREATIVE_STUDIO_PREVIEWS_STORE, { keyPath: 'key' }); store.createIndex('bySessionKey', 'sessionKey'); }
    }, messages: { unavailable: 'IndexedDB is unavailable; Creative Studio is using ephemeral local memory.', openFailed: 'Failed to open Creative Studio storage.', blocked: 'Creative Studio storage upgrade is blocked.', timeout: 'Timed out opening Creative Studio storage.', transactionAborted: 'Creative Studio storage transaction aborted.', transactionFailed: 'Creative Studio storage transaction failed.' } });
  }
  private get now(): number { return (this.options.now ?? Date.now)(); }
  private key(sessionKey: StudioDigest, digest: StudioDigest): string { return `${sessionKey}:${digest}`; }
  private request<T>(value: IDBRequest<T>): Promise<T> { return (this.options.idbRequestResult ?? idbRequestResult)(value, 'Creative Studio storage request failed.'); }
  private async persistent<T>(work: (tx: IDBTransaction) => Promise<T>): Promise<T | null> {
    if (this.forceEphemeral) return null;
    try { return await this.envelope.transact([CREATIVE_STUDIO_SESSIONS_STORE, CREATIVE_STUDIO_ARTIFACTS_STORE, CREATIVE_STUDIO_REFERENCES_STORE, CREATIVE_STUDIO_PREVIEWS_STORE], 'readwrite', work); } catch (error) { this.lastFailure = error instanceof DOMException && error.name === 'QuotaExceededError' ? 'quota-exceeded' : 'unavailable'; return null; }
  }
  async createSession(sessionKey: StudioDigest, session: unknown): Promise<StudioSaveResult> {
    const parsed = parseCreativeStudioSessionV1(session); if (!validKey(sessionKey) || !parsed || parsed.phase !== 'briefing' || parsed.selectedCandidateDigest !== null || parsed.publishedReceiptDigest !== null || parsed.candidateDigests.length !== 0) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const time = this.now; const candidate: SessionRow = Object.freeze({ kind: 'creative-studio-session-row-v2', sessionKey, version: 1, session: parsed, createdAt: time, updatedAt: time });
    const persistent = await this.persistent(async (tx) => { const store = tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE); const existing = await this.request(store.get(sessionKey)); if (existing !== undefined) return row(existing)?.session && canonicalCreativeStudioArtifactV1(row(existing)!.session) === canonicalCreativeStudioArtifactV1(parsed) ? 'existing' as const : 'conflict' as const; const count = await this.request(store.count()); if (!Number.isSafeInteger(count) || count < 0 || count > CREATIVE_STUDIO_STORAGE_POLICY.maxSessions) return 'invalid' as const; if (count === CREATIVE_STUDIO_STORAGE_POLICY.maxSessions) { const raw = readDenseDataArray(await this.request(store.getAll(undefined, CREATIVE_STUDIO_STORAGE_POLICY.maxSessions + 1)), CREATIVE_STUDIO_STORAGE_POLICY.maxSessions + 1); if (!raw || raw.length !== count) return 'invalid' as const; const rows = raw.map(row).filter((item): item is SessionRow => item !== null).filter((item) => terminal(item.session)).sort((a, b) => a.updatedAt - b.updatedAt); const evicted = rows[0]; if (!evicted) return 'invalid' as const; await this.request(store.delete(evicted.sessionKey)); await this.deleteRelatedInTransaction(tx, evicted.sessionKey); } await this.request(store.add(candidate)); return 'created' as const; });
    if (persistent) return { status: persistent, persistence: 'persistent' };
    if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' };
    const existing = this.ephemeralSessions.get(sessionKey); if (existing) return { status: canonicalCreativeStudioArtifactV1(existing.session) === canonicalCreativeStudioArtifactV1(parsed) ? 'existing' : 'conflict', persistence: 'ephemeral' };
    if (!this.trimEphemeralSessions()) return { status: 'invalid', persistence: 'ephemeral' }; this.ephemeralSessions.set(sessionKey, candidate); return { status: 'created', persistence: 'ephemeral' };
  }
  async saveSession(sessionKey: StudioDigest, expectedVersion: number, session: unknown): Promise<StudioSaveResult> {
    const parsed = parseCreativeStudioSessionV1(session); if (!validKey(sessionKey) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || !parsed) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const save = async (current: SessionRow | undefined, readArtifact: ReadRelatedRow, artifacts: readonly unknown[], previews: readonly unknown[]): Promise<SessionRow | 'conflict' | 'invalid'> => {
      if (!current || current.version !== expectedVersion) return 'conflict';
      if (current.session.source.sourceDigest !== parsed.source.sourceDigest || current.session.source.sourceRevision !== parsed.source.sourceRevision || current.session.briefDigest !== parsed.briefDigest || current.session.generation !== parsed.generation) return 'invalid';
      if (!transitionCreativeStudioSessionV1(current.session, parsed.phase, { candidateDigests: parsed.candidateDigests, selectedCandidateDigest: parsed.selectedCandidateDigest, publishedReceiptDigest: parsed.publishedReceiptDigest })) return 'invalid';
      if (parsed.phase === 'selected' && !await selectedDependenciesPersisted(parsed, readArtifact, artifacts, previews)) return 'invalid';
      return Object.freeze({ ...current, version: current.version + 1, session: parsed, updatedAt: this.now });
    };
    const persistent = await this.persistent(async (tx) => { const store = tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE); const artifactsStore = tx.objectStore(CREATIVE_STUDIO_ARTIFACTS_STORE); const previewsStore = tx.objectStore(CREATIVE_STUDIO_PREVIEWS_STORE); const artifactRows = parsed.phase === 'selected' ? readDenseDataArray(await this.request(artifactsStore.index('bySessionKey').getAll(sessionKey, CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession + 1)), CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession + 1) : []; const previewRows = parsed.phase === 'selected' ? readDenseDataArray(await this.request(previewsStore.index('bySessionKey').getAll(sessionKey, CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession + 1)), CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession + 1) : []; if (!artifactRows || !previewRows || artifactRows.length > CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession || previewRows.length > CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession) return 'invalid' as const; const next = await save(row(await this.request(store.get(sessionKey))) ?? undefined, async (digest) => this.request(artifactsStore.get([sessionKey, digest])), artifactRows, previewRows); if (next === 'conflict' || next === 'invalid') return next; await this.request(store.put(next)); return 'created' as const; });
    if (persistent) return { status: persistent, persistence: 'persistent' };
    if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' }; const next = await save(this.ephemeralSessions.get(sessionKey), async (digest) => this.ephemeralArtifacts.get(this.key(sessionKey, digest)), [...this.ephemeralArtifacts.values()].filter((value) => value.sessionKey === sessionKey), [...this.ephemeralPreviews.values()].filter((value) => value.sessionKey === sessionKey)); if (next === 'conflict' || next === 'invalid') return { status: next, persistence: 'ephemeral' }; this.ephemeralSessions.set(sessionKey, next); return { status: 'created', persistence: 'ephemeral' };
  }
  async saveArtifact(sessionKey: StudioDigest, expectedGeneration: number, value: unknown): Promise<StudioSaveResult> {
    const parsed = artifact(value); if (!validKey(sessionKey) || !validTime(expectedGeneration) || !parsed) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const digest = await digestCreativeStudioArtifactV1(parsed); const canonical = canonicalCreativeStudioArtifactV1(parsed); if (new TextEncoder().encode(canonical).byteLength > CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactCanonicalBytes) return { status: 'quota-exceeded', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const persistent = await this.persistent(async (tx) => { const stored = row(await this.request(tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE).get(sessionKey))); const store = tx.objectStore(CREATIVE_STUDIO_ARTIFACTS_STORE); const references = tx.objectStore(CREATIVE_STUDIO_REFERENCES_STORE); const previews = tx.objectStore(CREATIVE_STUDIO_PREVIEWS_STORE); if (!stored || stored.session.generation !== expectedGeneration || !await artifactMatchesSession(stored.session, parsed, digest, async (relatedDigest) => this.request(store.get([sessionKey, relatedDigest])), async (relatedDigest) => this.request(references.get([sessionKey, relatedDigest])), async (relatedDigest) => this.request(previews.get([sessionKey, relatedDigest])))) return 'invalid' as const; const candidate: ArtifactRow = Object.freeze({ key: [sessionKey, digest] as [StudioDigest, StudioDigest], sessionKey, generation: expectedGeneration, digest, canonical, createdAt: this.now }); const existing = await this.request(store.get(candidate.key)); if (existing !== undefined) { const prior = storedArtifactRow(existing); return prior?.generation === expectedGeneration && prior.canonical === candidate.canonical ? 'existing' as const : 'conflict' as const; } const all = readDenseDataArray(await this.request(store.getAll(undefined, CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts + 1)), CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts + 1); if (!all) return 'invalid' as const; const storedRows = all.map(storedArtifactRow); if (storedRows.some((item) => item === null)) return 'invalid' as const; const totalBytes = storedRows.reduce((sum, item) => sum + new TextEncoder().encode(item!.canonical).byteLength, 0); if (await this.request(store.count()) >= CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts || await this.request(store.index('bySessionKey').count(sessionKey)) >= CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession || totalBytes + new TextEncoder().encode(candidate.canonical).byteLength > CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactCanonicalBytesTotal) return 'quota-exceeded' as const; await this.request(store.add(candidate)); return 'created' as const; });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' };
    const parent = this.ephemeralSessions.get(sessionKey); if (!parent || parent.session.generation !== expectedGeneration || !await artifactMatchesSession(parent.session, parsed, digest, async (relatedDigest) => this.ephemeralArtifacts.get(this.key(sessionKey, relatedDigest)), async (relatedDigest) => this.ephemeralReferences.get(this.key(sessionKey, relatedDigest)), async (relatedDigest) => this.ephemeralPreviews.get(this.key(sessionKey, relatedDigest)))) return { status: 'invalid', persistence: 'ephemeral' }; const candidate: ArtifactRow = Object.freeze({ key: [sessionKey, digest] as [StudioDigest, StudioDigest], sessionKey, generation: expectedGeneration, digest, canonical, createdAt: this.now }); const key = this.key(sessionKey, digest), existing = this.ephemeralArtifacts.get(key); if (existing) return { status: existing.generation === expectedGeneration && existing.canonical === candidate.canonical ? 'existing' : 'conflict', persistence: 'ephemeral' }; const candidateBytes = new TextEncoder().encode(candidate.canonical).byteLength; const totalBytes = [...this.ephemeralArtifacts.values()].reduce((sum, item) => sum + new TextEncoder().encode(item.canonical).byteLength, 0); if (this.ephemeralArtifacts.size >= CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts || [...this.ephemeralArtifacts.values()].filter((item) => item.sessionKey === sessionKey).length >= CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession || totalBytes + candidateBytes > CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactCanonicalBytesTotal) return { status: 'quota-exceeded', persistence: 'ephemeral' }; this.ephemeralArtifacts.set(key, candidate); return { status: 'created', persistence: 'ephemeral' };
  }
  async loadArtifact(sessionKey: StudioDigest, expectedGeneration: number, digest: StudioDigest): Promise<StudioArtifactReadResult> {
    const persistence: CreativeStudioPersistence = this.forceEphemeral ? 'ephemeral' : 'persistent';
    if (!validKey(sessionKey) || !validTime(expectedGeneration) || !validKey(digest)) return { status: 'missing', artifact: null, persistence };
    const decode = async (value: unknown): Promise<StudioArtifactReadResult> => {
      if (value === undefined) return { status: 'missing', artifact: null, persistence };
      const stored = storedArtifactRow(value);
      if (!stored || stored.sessionKey !== sessionKey || stored.generation !== expectedGeneration || stored.digest !== digest) return { status: 'corrupt', artifact: null, persistence };
      try {
        const parsed = JSON.parse(stored.canonical) as unknown;
        if (await digestCreativeStudioArtifactV1(parsed) !== digest) return { status: 'corrupt', artifact: null, persistence };
        return { status: 'loaded', artifact: parsed, persistence };
      } catch { return { status: 'corrupt', artifact: null, persistence }; }
    };
    if (this.forceEphemeral) return this.ephemeralSessions.get(sessionKey)?.session.generation === expectedGeneration ? decode(this.ephemeralArtifacts.get(this.key(sessionKey, digest))) : { status: 'missing', artifact: null, persistence };
    try {
      const value = await this.envelope.transact([CREATIVE_STUDIO_SESSIONS_STORE, CREATIVE_STUDIO_ARTIFACTS_STORE], 'readonly', async (tx) => { const parent = row(await this.request(tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE).get(sessionKey))); return parent?.session.generation === expectedGeneration ? this.request(tx.objectStore(CREATIVE_STUDIO_ARTIFACTS_STORE).get([sessionKey, digest])) : undefined; });
      return value === undefined ? { status: 'missing', artifact: null, persistence } : decode(value);
    } catch { return { status: 'unavailable', artifact: null, persistence: 'persistent' }; }
  }
  async saveReferenceMetadata(sessionKey: StudioDigest, expectedGeneration: number, board: unknown): Promise<StudioSaveResult> {
    const parsed = parseReferenceBoardV1(board);
    if (!validKey(sessionKey) || !validTime(expectedGeneration) || !parsed) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const digest = await digestCreativeStudioArtifactV1(parsed);
    const references = Object.freeze(parsed.references.map((reference) => Object.freeze({ digest: reference.digest, role: reference.role, width: reference.width, height: reference.height })));
    const makeCandidate = (): ReferenceRow => Object.freeze({ key: [sessionKey, digest] as [StudioDigest, StudioDigest], sessionKey, generation: expectedGeneration, digest, references, createdAt: this.now });
    const persistent = await this.persistent(async (tx) => { const parent = row(await this.request(tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE).get(sessionKey))); if (!parent || parent.session.generation !== expectedGeneration) return 'invalid' as const; const candidate = makeCandidate(); const store = tx.objectStore(CREATIVE_STUDIO_REFERENCES_STORE); const existing = await this.request(store.get(candidate.key)); if (existing !== undefined) { const prior = storedReferenceRow(existing); return prior?.generation === expectedGeneration && JSON.stringify(prior.references) === JSON.stringify(candidate.references) ? 'existing' as const : 'conflict' as const; } const all = readDenseDataArray(await this.request(store.getAll(undefined, CREATIVE_STUDIO_STORAGE_POLICY.maxReferences + 1)), CREATIVE_STUDIO_STORAGE_POLICY.maxReferences + 1); if (!all) return 'invalid' as const; const rows = all.map(storedReferenceRow); if (rows.some((value) => value === null)) return 'invalid' as const; const globalReferences = rows.reduce((sum, value) => sum + value!.references.length, 0); const sessionReferences = rows.filter((value) => value!.sessionKey === sessionKey).reduce((sum, value) => sum + value!.references.length, 0); if (await this.request(store.count()) >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferences || await this.request(store.index('bySessionKey').count(sessionKey)) >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession || globalReferences + references.length > CREATIVE_STUDIO_STORAGE_POLICY.maxReferences || sessionReferences + references.length > CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession) return 'quota-exceeded' as const; await this.request(store.add(candidate)); return 'created' as const; });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' }; const parent = this.ephemeralSessions.get(sessionKey); if (!parent || parent.session.generation !== expectedGeneration) return { status: 'invalid', persistence: 'ephemeral' }; const candidate = makeCandidate(); const key = this.key(sessionKey, digest), existing = this.ephemeralReferences.get(key); if (existing) return { status: existing.generation === expectedGeneration && JSON.stringify(existing.references) === JSON.stringify(candidate.references) ? 'existing' : 'conflict', persistence: 'ephemeral' }; const globalReferences = [...this.ephemeralReferences.values()].reduce((sum, value) => sum + value.references.length, 0); const sessionReferences = [...this.ephemeralReferences.values()].filter((value) => value.sessionKey === sessionKey).reduce((sum, value) => sum + value.references.length, 0); if (this.ephemeralReferences.size >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferences || [...this.ephemeralReferences.values()].filter((item) => item.sessionKey === sessionKey).length >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession || globalReferences + references.length > CREATIVE_STUDIO_STORAGE_POLICY.maxReferences || sessionReferences + references.length > CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession) return { status: 'quota-exceeded', persistence: 'ephemeral' }; this.ephemeralReferences.set(key, candidate); return { status: 'created', persistence: 'ephemeral' };
  }
  async savePreviewMetadata(sessionKey: StudioDigest, expectedGeneration: number, value: unknown): Promise<StudioSaveResult> {
    const parsed = parseDesignCandidateArtifactV1(value); if (!validKey(sessionKey) || !validTime(expectedGeneration) || !parsed) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const persistent = await this.persistent(async (tx) => { const parent = row(await this.request(tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE).get(sessionKey))); const artifacts = tx.objectStore(CREATIVE_STUDIO_ARTIFACTS_STORE); if (!parent || parent.session.generation !== expectedGeneration || !sameSource(parsed.source, parent.session.source) || !await candidateStoredForSession(parent.session, parsed.candidateDigest, async (digest) => this.request(artifacts.get([sessionKey, digest])))) return 'invalid' as const; const candidate: PreviewRow = Object.freeze({ key: [sessionKey, parsed.previewDigest] as [StudioDigest, StudioDigest], sessionKey, generation: expectedGeneration, digest: parsed.previewDigest, metadata: parsed, createdAt: this.now }); const store = tx.objectStore(CREATIVE_STUDIO_PREVIEWS_STORE); const existing = await this.request(store.get(candidate.key)); if (existing !== undefined) { const prior = storedPreviewRow(existing); return prior?.generation === expectedGeneration && canonicalCreativeStudioArtifactV1(prior.metadata) === canonicalCreativeStudioArtifactV1(candidate.metadata) ? 'existing' as const : 'conflict' as const; } if (await this.request(store.count()) >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviews || await this.request(store.index('bySessionKey').count(sessionKey)) >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession) return 'quota-exceeded' as const; await this.request(store.add(candidate)); return 'created' as const; });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' }; const parent = this.ephemeralSessions.get(sessionKey); if (!parent || parent.session.generation !== expectedGeneration || !sameSource(parsed.source, parent.session.source) || !await candidateStoredForSession(parent.session, parsed.candidateDigest, async (digest) => this.ephemeralArtifacts.get(this.key(sessionKey, digest)))) return { status: 'invalid', persistence: 'ephemeral' }; const candidate: PreviewRow = Object.freeze({ key: [sessionKey, parsed.previewDigest] as [StudioDigest, StudioDigest], sessionKey, generation: expectedGeneration, digest: parsed.previewDigest, metadata: parsed, createdAt: this.now }); const key = this.key(sessionKey, parsed.previewDigest), existing = this.ephemeralPreviews.get(key); if (existing) return { status: existing.generation === expectedGeneration && canonicalCreativeStudioArtifactV1(existing.metadata) === canonicalCreativeStudioArtifactV1(candidate.metadata) ? 'existing' : 'conflict', persistence: 'ephemeral' }; if (this.ephemeralPreviews.size >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviews || [...this.ephemeralPreviews.values()].filter((item) => item.sessionKey === sessionKey).length >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession) return { status: 'quota-exceeded', persistence: 'ephemeral' }; this.ephemeralPreviews.set(key, candidate); return { status: 'created', persistence: 'ephemeral' };
  }
  async listSessions(): Promise<StudioListSessionsResultV1> {
    if (this.forceEphemeral) return this.listEphemeral();
    try { const snapshot = await this.envelope.transact(CREATIVE_STUDIO_SESSIONS_STORE, 'readonly', async (tx) => { const store = tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE); return { total: await this.request(store.count()), rows: await this.request(store.getAll(undefined, CREATIVE_STUDIO_STORAGE_POLICY.maxSessions)) }; }); const values = readDenseDataArray(snapshot.rows, CREATIVE_STUDIO_STORAGE_POLICY.maxSessions); if (!values || !Number.isSafeInteger(snapshot.total) || snapshot.total < values.length) throw new Error('Invalid Creative Studio session listing.'); const sessions: StudioSessionSnapshotV1[] = []; let corruptCount = 0; for (const value of values) { const parsed = row(value); if (parsed) sessions.push(parsed); else corruptCount += 1; } sessions.sort((a, b) => b.updatedAt - a.updatedAt); return Object.freeze({ status: 'listed', sessions: Object.freeze(sessions), corruptCount, overflowCount: Math.max(0, snapshot.total - values.length), persistence: 'persistent' }); } catch { return Object.freeze({ status: 'unavailable', sessions: Object.freeze([]), corruptCount: 0, overflowCount: 0, persistence: 'persistent' }); }
  }
  async deleteSession(sessionKey: StudioDigest): Promise<Readonly<{ status: 'deleted' | 'missing' | 'unavailable'; persistence: CreativeStudioPersistence }>> {
    if (!validKey(sessionKey)) return { status: 'missing', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const persistent = await this.persistent(async (tx) => {
      const sessions = tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE);
      const exists = await this.request(sessions.get(sessionKey)) !== undefined;
      await Promise.all([this.deleteRelatedByCursor(tx, CREATIVE_STUDIO_ARTIFACTS_STORE, sessionKey), this.deleteRelatedByCursor(tx, CREATIVE_STUDIO_REFERENCES_STORE, sessionKey), this.deleteRelatedByCursor(tx, CREATIVE_STUDIO_PREVIEWS_STORE, sessionKey)]);
      if (!exists) return 'missing' as const;
      await this.request(sessions.delete(sessionKey));
      return 'deleted' as const;
    });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: 'unavailable', persistence: 'persistent' }; const existed = this.ephemeralSessions.delete(sessionKey); for (const map of [this.ephemeralArtifacts, this.ephemeralReferences, this.ephemeralPreviews]) for (const [key, value] of map) if (value.sessionKey === sessionKey) map.delete(key); return { status: existed ? 'deleted' : 'missing', persistence: 'ephemeral' };
  }
  private deleteRelatedByCursor(tx: IDBTransaction, name: string, sessionKey: StudioDigest): Promise<void> {
    const store = tx.objectStore(name);
    const request = store.index('bySessionKey').openKeyCursor(sessionKey);
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (error: unknown): void => {
        if (settled) return;
        settled = true;
        reject(error instanceof Error || error instanceof DOMException ? error : new Error('Creative Studio cursor cleanup failed.'));
      };
      request.onerror = () => fail(request.error);
      request.onsuccess = () => {
        if (settled) return;
        const cursor = request.result;
        if (!cursor) { settled = true; resolve(); return; }
        let deletion: IDBRequest<undefined>;
        try { deletion = store.delete(cursor.primaryKey); } catch (error) { fail(error); return; }
        deletion.onerror = () => fail(deletion.error);
        deletion.onsuccess = () => {
          try { cursor.continue(); } catch (error) { fail(error); }
        };
      };
    });
  }
  private async deleteRelatedInTransaction(tx: IDBTransaction, sessionKey: StudioDigest): Promise<void> { for (const name of [CREATIVE_STUDIO_ARTIFACTS_STORE, CREATIVE_STUDIO_REFERENCES_STORE, CREATIVE_STUDIO_PREVIEWS_STORE]) await this.deleteRelatedByCursor(tx, name, sessionKey); }
  private trimEphemeralSessions(): boolean { if (this.ephemeralSessions.size < CREATIVE_STUDIO_STORAGE_POLICY.maxSessions) return true; const oldest = [...this.ephemeralSessions.values()].filter((item) => terminal(item.session)).sort((a, b) => a.updatedAt - b.updatedAt)[0]; if (!oldest) return false; this.ephemeralSessions.delete(oldest.sessionKey); for (const map of [this.ephemeralArtifacts, this.ephemeralReferences, this.ephemeralPreviews]) for (const [key, value] of map) if (value.sessionKey === oldest.sessionKey) map.delete(key); return true; }
  private listEphemeral(): StudioListSessionsResultV1 { const sessions = [...this.ephemeralSessions.values()].sort((a, b) => b.updatedAt - a.updatedAt); return Object.freeze({ status: 'listed', sessions: Object.freeze(sessions), corruptCount: 0, overflowCount: 0, persistence: 'ephemeral' }); }
}
