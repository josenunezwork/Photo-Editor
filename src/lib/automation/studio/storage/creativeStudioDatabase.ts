/** Local-only, bounded Creative Studio persistence. */
import {
  canonicalCreativeStudioArtifactV1,
  digestCreativeStudioArtifactV1,
  parseBrandPolicyV1,
  parseCreativeDirectionV1,
  parseCreativeStudioBriefV1,
  parseDesignCandidateSpecV1,
  parseReferenceBoardV1,
  parseCreativeStudioSessionV1,
  parseDesignCandidateArtifactV1,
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
export const CREATIVE_STUDIO_DB_VERSION = 1;
export const CREATIVE_STUDIO_SESSIONS_STORE = 'sessions';
export const CREATIVE_STUDIO_ARTIFACTS_STORE = 'artifacts';
export const CREATIVE_STUDIO_REFERENCES_STORE = 'references';
export const CREATIVE_STUDIO_PREVIEWS_STORE = 'previews';
export const CREATIVE_STUDIO_STORAGE_POLICY = Object.freeze({ maxSessions: 20, maxArtifactsPerSession: 64, maxArtifacts: 512, maxArtifactCanonicalBytes: 64 * 1_024, maxArtifactCanonicalBytesTotal: 4 * 1_024 * 1_024, maxPreviewsPerSession: 8, maxPreviews: 64, maxReferencesPerSession: 24, maxReferences: 480 });
export const CREATIVE_STUDIO_STORAGE_KIND_ADMISSION_V1 = Object.freeze({
  'creative-studio-brief': 'canonical-artifact',
  'brand-policy': 'canonical-artifact',
  'reference-board': 'reference-metadata-only',
  'creative-direction': 'canonical-artifact',
  'design-candidate-spec': 'canonical-artifact',
  'design-candidate-artifact': 'preview-metadata-only',
  'design-critique': 'canonical-artifact',
  'studio-task-graph': 'canonical-artifact',
  'studio-decision': 'canonical-artifact',
  'studio-receipt': 'canonical-artifact',
  'creative-studio-session': 'session-row-only',
} as const);
const DIGEST = /^[a-f0-9]{64}$/u;
const EMBEDDED_PAYLOAD_SCHEME = /(^|[\s"'(=])(?:blob|data):/iu;
const EMBEDDED_BASE64_MARKER = /(?:^|[;,\s])base64,/iu;
const EMBEDDED_IMAGE_BASE64_MAGIC = /(^|[\s"'(=])(?:iVBORw0KGgo|\/9j\/|R0lGOD(?:lh|dh)|UklGR)[A-Za-z0-9+/=]{8}/u;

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
interface SessionRow extends StudioSessionSnapshotV1 { readonly kind: 'creative-studio-session-row-v1'; }
interface ArtifactRow { readonly key: [StudioDigest, StudioDigest]; readonly sessionKey: StudioDigest; readonly digest: StudioDigest; readonly canonical: string; readonly createdAt: number; }
/** Metadata only. ADR 0035 does not authorize durable reference pixels. */
interface ReferenceRow { readonly key: [StudioDigest, StudioDigest]; readonly sessionKey: StudioDigest; readonly digest: StudioDigest; readonly role: ReferenceBoardItemV1['role']; readonly width: number; readonly height: number; readonly createdAt: number; }
interface PreviewRow { readonly key: [StudioDigest, StudioDigest]; readonly sessionKey: StudioDigest; readonly digest: StudioDigest; readonly metadata: unknown; readonly createdAt: number; }

function validKey(value: unknown): value is StudioDigest { return typeof value === 'string' && DIGEST.test(value); }
function validTime(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0; }
function compositeKey(value: unknown, sessionKey: StudioDigest, digest: StudioDigest): [StudioDigest, StudioDigest] | null {
  const values = readDenseDataArray(value, 2);
  return values?.length === 2 && values[0] === sessionKey && values[1] === digest ? [sessionKey, digest] : null;
}
function row(value: unknown): SessionRow | null {
  const candidate = readExactDataRecord(value, { required: ['kind', 'sessionKey', 'version', 'session', 'createdAt', 'updatedAt'] });
  const session = candidate && parseCreativeStudioSessionV1(candidate.session);
  return candidate && candidate.kind === 'creative-studio-session-row-v1' && validKey(candidate.sessionKey) && typeof candidate.version === 'number' && Number.isSafeInteger(candidate.version) && candidate.version >= 1 && validTime(candidate.createdAt) && validTime(candidate.updatedAt) && session
    ? Object.freeze({ kind: 'creative-studio-session-row-v1', sessionKey: candidate.sessionKey, version: candidate.version, session, createdAt: candidate.createdAt, updatedAt: candidate.updatedAt }) : null;
}
function parsedArtifact(value: unknown) {
  return parseCreativeStudioBriefV1(value)
    ?? parseBrandPolicyV1(value)
    ?? parseReferenceBoardV1(value)
    ?? parseCreativeDirectionV1(value)
    ?? parseDesignCandidateSpecV1(value)
    ?? parseDesignCandidateArtifactV1(value)
    ?? parseDesignCritiqueV1(value)
    ?? parseStudioTaskGraphV1(value)
    ?? parseStudioDecisionV1(value)
    ?? parseStudioReceiptV1(value)
    ?? parseCreativeStudioSessionV1(value);
}
function containsEmbeddedPayloadString(value: unknown): boolean {
  if (typeof value === 'string') return EMBEDDED_PAYLOAD_SCHEME.test(value) || EMBEDDED_BASE64_MARKER.test(value) || EMBEDDED_IMAGE_BASE64_MAGIC.test(value);
  if (Array.isArray(value)) return value.some(containsEmbeddedPayloadString);
  if (!value || typeof value !== 'object') return false;
  return Object.values(value).some(containsEmbeddedPayloadString);
}
function artifact(value: unknown): unknown | null {
  const parsed = parsedArtifact(value);
  if (!parsed || CREATIVE_STUDIO_STORAGE_KIND_ADMISSION_V1[parsed.kind] !== 'canonical-artifact' || containsEmbeddedPayloadString(parsed)) return null;
  try { canonicalCreativeStudioArtifactV1(parsed); return parsed; } catch { return null; }
}
function storedArtifactRow(value: unknown): ArtifactRow | null {
  const candidate = readExactDataRecord(value, { required: ['key', 'sessionKey', 'digest', 'canonical', 'createdAt'] });
  if (!candidate || !validKey(candidate.sessionKey) || !validKey(candidate.digest) || !compositeKey(candidate.key, candidate.sessionKey, candidate.digest) || typeof candidate.canonical !== 'string' || !validTime(candidate.createdAt)) return null;
  try {
    const parsed = JSON.parse(candidate.canonical) as unknown;
    if (!artifact(parsed) || canonicalCreativeStudioArtifactV1(parsed) !== candidate.canonical) return null;
  } catch { return null; }
  return Object.freeze({ key: [candidate.sessionKey, candidate.digest] as [StudioDigest, StudioDigest], sessionKey: candidate.sessionKey, digest: candidate.digest, canonical: candidate.canonical, createdAt: candidate.createdAt });
}
function storedReferenceRow(value: unknown): ReferenceRow | null {
  const candidate = readExactDataRecord(value, { required: ['key', 'sessionKey', 'digest', 'role', 'width', 'height', 'createdAt'] });
  if (!candidate || !validKey(candidate.sessionKey) || !validKey(candidate.digest) || !compositeKey(candidate.key, candidate.sessionKey, candidate.digest) || !validTime(candidate.createdAt)) return null;
  const parsed = parseReferenceMetadata({ digest: candidate.digest, role: candidate.role, summary: 'stored locally', width: candidate.width, height: candidate.height });
  return parsed && canPersistReference(parsed) ? Object.freeze({ key: [candidate.sessionKey, candidate.digest] as [StudioDigest, StudioDigest], sessionKey: candidate.sessionKey, digest: candidate.digest, role: parsed.role, width: parsed.width, height: parsed.height, createdAt: candidate.createdAt }) : null;
}
function storedPreviewRow(value: unknown): PreviewRow | null {
  const candidate = readExactDataRecord(value, { required: ['key', 'sessionKey', 'digest', 'metadata', 'createdAt'] });
  if (!candidate || !validKey(candidate.sessionKey) || !validKey(candidate.digest) || !compositeKey(candidate.key, candidate.sessionKey, candidate.digest) || !validTime(candidate.createdAt)) return null;
  const metadata = parseDesignCandidateArtifactV1(candidate.metadata);
  return metadata && metadata.previewDigest === candidate.digest ? Object.freeze({ key: [candidate.sessionKey, candidate.digest] as [StudioDigest, StudioDigest], sessionKey: candidate.sessionKey, digest: candidate.digest, metadata, createdAt: candidate.createdAt }) : null;
}
function canPersistReference(reference: ReferenceBoardItemV1): boolean { return validKey(reference.digest) && reference.width >= 1 && reference.width <= 2_048 && reference.height >= 1 && reference.height <= 2_048; }
function parseReferenceMetadata(value: unknown): ReferenceBoardItemV1 | null {
  const board = parseReferenceBoardV1({ version: 'creative-studio-v1', kind: 'reference-board', references: [value] });
  return board?.references[0] ?? null;
}
function terminal(session: CreativeStudioSessionV1): boolean {
  return session.phase === 'published' || session.phase === 'cancelled' || session.phase === 'failed';
}
function relatedStoreLimit(name: string): number {
  if (name === CREATIVE_STUDIO_ARTIFACTS_STORE) return CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession;
  if (name === CREATIVE_STUDIO_REFERENCES_STORE) return CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession;
  if (name === CREATIVE_STUDIO_PREVIEWS_STORE) return CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession;
  throw new TypeError('Unknown Creative Studio related store.');
}
function artifactMatchesSession(session: CreativeStudioSessionV1, value: unknown, digest: StudioDigest): boolean {
  const brief = parseCreativeStudioBriefV1(value);
  if (brief) return true; // Bound by digest below.
  const candidate = parseDesignCandidateSpecV1(value);
  if (candidate) return candidate.briefDigest === session.briefDigest && candidate.source.sourceDigest === session.source.sourceDigest && candidate.source.sourceRevision === session.source.sourceRevision;
  const preview = parseDesignCandidateArtifactV1(value);
  if (preview) return preview.source.sourceDigest === session.source.sourceDigest && preview.source.sourceRevision === session.source.sourceRevision && session.candidateDigests.includes(preview.candidateDigest);
  const decision = parseStudioDecisionV1(value);
  if (decision) return session.candidateDigests.includes(decision.candidateDigest);
  // Brand, reference, direction, critique, task graph and receipt are closed
  // parser-admitted metadata; none can carry a live identity or authority.
  return Boolean(parseBrandPolicyV1(value) || parseReferenceBoardV1(value) || parseCreativeDirectionV1(value) || parseDesignCritiqueV1(value) || parseStudioTaskGraphV1(value) || parseStudioReceiptV1(value));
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
    const time = this.now; const candidate: SessionRow = Object.freeze({ kind: 'creative-studio-session-row-v1', sessionKey, version: 1, session: parsed, createdAt: time, updatedAt: time });
    const persistent = await this.persistent(async (tx) => { const store = tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE); const existing = await this.request(store.get(sessionKey)); if (existing !== undefined) return row(existing)?.session && canonicalCreativeStudioArtifactV1(row(existing)!.session) === canonicalCreativeStudioArtifactV1(parsed) ? 'existing' as const : 'conflict' as const; const count = await this.request(store.count()); if (!Number.isSafeInteger(count) || count < 0 || count > CREATIVE_STUDIO_STORAGE_POLICY.maxSessions) return 'invalid' as const; if (count === CREATIVE_STUDIO_STORAGE_POLICY.maxSessions) { const raw = readDenseDataArray(await this.request(store.getAll(undefined, CREATIVE_STUDIO_STORAGE_POLICY.maxSessions + 1)), CREATIVE_STUDIO_STORAGE_POLICY.maxSessions + 1); if (!raw || raw.length !== count) return 'invalid' as const; const rows = raw.map(row).filter((item): item is SessionRow => item !== null).filter((item) => terminal(item.session)).sort((a, b) => a.updatedAt - b.updatedAt); const evicted = rows[0]; if (!evicted) return 'invalid' as const; await this.request(store.delete(evicted.sessionKey)); await this.deleteRelatedInTransaction(tx, evicted.sessionKey); } await this.request(store.add(candidate)); return 'created' as const; });
    if (persistent) return { status: persistent, persistence: 'persistent' };
    if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' };
    const existing = this.ephemeralSessions.get(sessionKey); if (existing) return { status: canonicalCreativeStudioArtifactV1(existing.session) === canonicalCreativeStudioArtifactV1(parsed) ? 'existing' : 'conflict', persistence: 'ephemeral' };
    if (!this.trimEphemeralSessions()) return { status: 'invalid', persistence: 'ephemeral' }; this.ephemeralSessions.set(sessionKey, candidate); return { status: 'created', persistence: 'ephemeral' };
  }
  async saveSession(sessionKey: StudioDigest, expectedVersion: number, session: unknown): Promise<StudioSaveResult> {
    const parsed = parseCreativeStudioSessionV1(session); if (!validKey(sessionKey) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || !parsed) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const save = (current: SessionRow | undefined): SessionRow | 'conflict' | 'invalid' => {
      if (!current || current.version !== expectedVersion) return 'conflict';
      if (current.session.source.sourceDigest !== parsed.source.sourceDigest || current.session.source.sourceRevision !== parsed.source.sourceRevision || current.session.briefDigest !== parsed.briefDigest) return 'invalid';
      return transitionCreativeStudioSessionV1(current.session, parsed.phase, { candidateDigests: parsed.candidateDigests, selectedCandidateDigest: parsed.selectedCandidateDigest, publishedReceiptDigest: parsed.publishedReceiptDigest }) ? Object.freeze({ ...current, version: current.version + 1, session: parsed, updatedAt: this.now }) : 'invalid';
    };
    const persistent = await this.persistent(async (tx) => { const store = tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE); const next = save(row(await this.request(store.get(sessionKey))) ?? undefined); if (next === 'conflict' || next === 'invalid') return next; await this.request(store.put(next)); return 'created' as const; });
    if (persistent) return { status: persistent, persistence: 'persistent' };
    if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' }; const next = save(this.ephemeralSessions.get(sessionKey)); if (next === 'conflict' || next === 'invalid') return { status: next, persistence: 'ephemeral' }; this.ephemeralSessions.set(sessionKey, next); return { status: 'created', persistence: 'ephemeral' };
  }
  async saveArtifact(sessionKey: StudioDigest, value: unknown): Promise<StudioSaveResult> {
    const parsed = artifact(value); if (!validKey(sessionKey) || !parsed) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const digest = await digestCreativeStudioArtifactV1(parsed); const canonical = canonicalCreativeStudioArtifactV1(parsed); if (new TextEncoder().encode(canonical).byteLength > CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactCanonicalBytes) return { status: 'quota-exceeded', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' }; const candidate: ArtifactRow = Object.freeze({ key: [sessionKey, digest] as [StudioDigest, StudioDigest], sessionKey, digest, canonical, createdAt: this.now });
    const persistent = await this.persistent(async (tx) => { const stored = row(await this.request(tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE).get(sessionKey))); if (!stored || !artifactMatchesSession(stored.session, parsed, digest)) return 'invalid' as const; if (parseCreativeStudioBriefV1(parsed) && digest !== stored.session.briefDigest) return 'invalid' as const; const store = tx.objectStore(CREATIVE_STUDIO_ARTIFACTS_STORE); const existing = await this.request(store.get(candidate.key)); if (existing !== undefined) return storedArtifactRow(existing)?.canonical === candidate.canonical ? 'existing' as const : 'conflict' as const; const all = readDenseDataArray(await this.request(store.getAll(undefined, CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts + 1)), CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts + 1); if (!all) return 'invalid' as const; const storedRows = all.map(storedArtifactRow); if (storedRows.some((item) => item === null)) return 'invalid' as const; const totalBytes = storedRows.reduce((sum, item) => sum + new TextEncoder().encode(item!.canonical).byteLength, 0); if (await this.request(store.count()) >= CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts || await this.request(store.index('bySessionKey').count(sessionKey)) >= CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession || totalBytes + new TextEncoder().encode(candidate.canonical).byteLength > CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactCanonicalBytesTotal) return 'quota-exceeded' as const; await this.request(store.add(candidate)); return 'created' as const; });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' };
    const parent = this.ephemeralSessions.get(sessionKey); if (!parent || !artifactMatchesSession(parent.session, parsed, digest) || (parseCreativeStudioBriefV1(parsed) && digest !== parent.session.briefDigest)) return { status: 'invalid', persistence: 'ephemeral' }; const key = this.key(sessionKey, digest), existing = this.ephemeralArtifacts.get(key); if (existing) return { status: existing.canonical === candidate.canonical ? 'existing' : 'conflict', persistence: 'ephemeral' }; const candidateBytes = new TextEncoder().encode(candidate.canonical).byteLength; const totalBytes = [...this.ephemeralArtifacts.values()].reduce((sum, item) => sum + new TextEncoder().encode(item.canonical).byteLength, 0); if (this.ephemeralArtifacts.size >= CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts || [...this.ephemeralArtifacts.values()].filter((item) => item.sessionKey === sessionKey).length >= CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession || totalBytes + candidateBytes > CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactCanonicalBytesTotal) return { status: 'quota-exceeded', persistence: 'ephemeral' }; this.ephemeralArtifacts.set(key, candidate); return { status: 'created', persistence: 'ephemeral' };
  }
  async loadArtifact(sessionKey: StudioDigest, digest: StudioDigest): Promise<StudioArtifactReadResult> {
    const persistence: CreativeStudioPersistence = this.forceEphemeral ? 'ephemeral' : 'persistent';
    if (!validKey(sessionKey) || !validKey(digest)) return { status: 'missing', artifact: null, persistence };
    const decode = async (value: unknown): Promise<StudioArtifactReadResult> => {
      if (value === undefined) return { status: 'missing', artifact: null, persistence };
      const stored = storedArtifactRow(value);
      if (!stored || stored.sessionKey !== sessionKey || stored.digest !== digest) return { status: 'corrupt', artifact: null, persistence };
      try {
        const parsed = JSON.parse(stored.canonical) as unknown;
        if (await digestCreativeStudioArtifactV1(parsed) !== digest) return { status: 'corrupt', artifact: null, persistence };
        return { status: 'loaded', artifact: parsed, persistence };
      } catch { return { status: 'corrupt', artifact: null, persistence }; }
    };
    if (this.forceEphemeral) return decode(this.ephemeralArtifacts.get(this.key(sessionKey, digest)));
    try {
      const value = await this.envelope.transact(CREATIVE_STUDIO_ARTIFACTS_STORE, 'readonly', async (tx) => this.request(tx.objectStore(CREATIVE_STUDIO_ARTIFACTS_STORE).get([sessionKey, digest])));
      return decode(value);
    } catch { return { status: 'unavailable', artifact: null, persistence: 'persistent' }; }
  }
  async saveReferenceMetadata(sessionKey: StudioDigest, reference: unknown): Promise<StudioSaveResult> {
    const parsedReference = parseReferenceMetadata(reference);
    if (!validKey(sessionKey) || !parsedReference || !canPersistReference(parsedReference)) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const candidate: ReferenceRow = Object.freeze({ key: [sessionKey, parsedReference.digest] as [StudioDigest, StudioDigest], sessionKey, digest: parsedReference.digest, role: parsedReference.role, width: parsedReference.width, height: parsedReference.height, createdAt: this.now });
    const persistent = await this.persistent(async (tx) => { if (!row(await this.request(tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE).get(sessionKey)))) return 'invalid' as const; const store = tx.objectStore(CREATIVE_STUDIO_REFERENCES_STORE); const existing = await this.request(store.get(candidate.key)); if (existing !== undefined) { const prior = storedReferenceRow(existing); return prior && prior.role === candidate.role && prior.width === candidate.width && prior.height === candidate.height ? 'existing' as const : 'conflict' as const; } if (await this.request(store.count()) >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferences || await this.request(store.index('bySessionKey').count(sessionKey)) >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession) return 'quota-exceeded' as const; await this.request(store.add(candidate)); return 'created' as const; });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' }; if (!this.ephemeralSessions.has(sessionKey)) return { status: 'invalid', persistence: 'ephemeral' }; const key = this.key(sessionKey, parsedReference.digest), existing = this.ephemeralReferences.get(key); if (existing) return { status: existing.role === candidate.role && existing.width === candidate.width && existing.height === candidate.height ? 'existing' : 'conflict', persistence: 'ephemeral' }; if (this.ephemeralReferences.size >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferences || [...this.ephemeralReferences.values()].filter((item) => item.sessionKey === sessionKey).length >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession) return { status: 'quota-exceeded', persistence: 'ephemeral' }; this.ephemeralReferences.set(key, candidate); return { status: 'created', persistence: 'ephemeral' };
  }
  async savePreviewMetadata(sessionKey: StudioDigest, value: unknown): Promise<StudioSaveResult> {
    const parsed = parseDesignCandidateArtifactV1(value); if (!validKey(sessionKey) || !parsed) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const candidate: PreviewRow = Object.freeze({ key: [sessionKey, parsed.previewDigest] as [StudioDigest, StudioDigest], sessionKey, digest: parsed.previewDigest, metadata: parsed, createdAt: this.now });
    const persistent = await this.persistent(async (tx) => { const parent = row(await this.request(tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE).get(sessionKey))); if (!parent || parsed.source.sourceDigest !== parent.session.source.sourceDigest || parsed.source.sourceRevision !== parent.session.source.sourceRevision || !parent.session.candidateDigests.includes(parsed.candidateDigest)) return 'invalid' as const; const store = tx.objectStore(CREATIVE_STUDIO_PREVIEWS_STORE); const existing = await this.request(store.get(candidate.key)); if (existing !== undefined) { const prior = storedPreviewRow(existing); return prior && canonicalCreativeStudioArtifactV1(prior.metadata) === canonicalCreativeStudioArtifactV1(candidate.metadata) ? 'existing' as const : 'conflict' as const; } if (await this.request(store.count()) >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviews || await this.request(store.index('bySessionKey').count(sessionKey)) >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession) return 'quota-exceeded' as const; await this.request(store.add(candidate)); return 'created' as const; });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' }; if (!this.ephemeralSessions.has(sessionKey)) return { status: 'invalid', persistence: 'ephemeral' }; const key = this.key(sessionKey, parsed.previewDigest), existing = this.ephemeralPreviews.get(key); if (existing) return { status: canonicalCreativeStudioArtifactV1(existing.metadata) === canonicalCreativeStudioArtifactV1(candidate.metadata) ? 'existing' : 'conflict', persistence: 'ephemeral' }; if (this.ephemeralPreviews.size >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviews || [...this.ephemeralPreviews.values()].filter((item) => item.sessionKey === sessionKey).length >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession) return { status: 'quota-exceeded', persistence: 'ephemeral' }; this.ephemeralPreviews.set(key, candidate); return { status: 'created', persistence: 'ephemeral' };
  }
  async listSessions(): Promise<StudioListSessionsResultV1> {
    if (this.forceEphemeral) return this.listEphemeral();
    try { const snapshot = await this.envelope.transact(CREATIVE_STUDIO_SESSIONS_STORE, 'readonly', async (tx) => { const store = tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE); return { total: await this.request(store.count()), rows: await this.request(store.getAll(undefined, CREATIVE_STUDIO_STORAGE_POLICY.maxSessions)) }; }); const values = readDenseDataArray(snapshot.rows, CREATIVE_STUDIO_STORAGE_POLICY.maxSessions); if (!values || !Number.isSafeInteger(snapshot.total) || snapshot.total < values.length) throw new Error('Invalid Creative Studio session listing.'); const sessions: StudioSessionSnapshotV1[] = []; let corruptCount = 0; for (const value of values) { const parsed = row(value); if (parsed) sessions.push(parsed); else corruptCount += 1; } sessions.sort((a, b) => b.updatedAt - a.updatedAt); return Object.freeze({ status: 'listed', sessions: Object.freeze(sessions), corruptCount, overflowCount: Math.max(0, snapshot.total - values.length), persistence: 'persistent' }); } catch { return Object.freeze({ status: 'unavailable', sessions: Object.freeze([]), corruptCount: 0, overflowCount: 0, persistence: 'persistent' }); }
  }
  async deleteSession(sessionKey: StudioDigest): Promise<Readonly<{ status: 'deleted' | 'missing' | 'unavailable'; persistence: CreativeStudioPersistence }>> {
    if (!validKey(sessionKey)) return { status: 'missing', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const remove = async (tx: IDBTransaction, name: string): Promise<void> => {
      const store = tx.objectStore(name);
      const index = store.index('bySessionKey');
      // The exact scalar query is applied to the bySessionKey index; this
      // cannot enumerate rows belonging to another session key.
      const limit = relatedStoreLimit(name);
      const keys = await this.request(index.getAllKeys(sessionKey, limit + 1));
      if (keys.length > limit) throw new Error('Creative Studio related rows exceed their per-session limit.');
      for (const key of keys) await this.request(store.delete(key));
    };
    const persistent = await this.persistent(async (tx) => {
      const sessions = tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE);
      const exists = await this.request(sessions.get(sessionKey)) !== undefined;
      await Promise.all([remove(tx, CREATIVE_STUDIO_ARTIFACTS_STORE), remove(tx, CREATIVE_STUDIO_REFERENCES_STORE), remove(tx, CREATIVE_STUDIO_PREVIEWS_STORE)]);
      if (!exists) return 'missing' as const;
      await this.request(sessions.delete(sessionKey));
      return 'deleted' as const;
    });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: 'unavailable', persistence: 'persistent' }; const existed = this.ephemeralSessions.delete(sessionKey); for (const map of [this.ephemeralArtifacts, this.ephemeralReferences, this.ephemeralPreviews]) for (const [key, value] of map) if (value.sessionKey === sessionKey) map.delete(key); return { status: existed ? 'deleted' : 'missing', persistence: 'ephemeral' };
  }
  private async deleteRelatedInTransaction(tx: IDBTransaction, sessionKey: StudioDigest): Promise<void> { for (const name of [CREATIVE_STUDIO_ARTIFACTS_STORE, CREATIVE_STUDIO_REFERENCES_STORE, CREATIVE_STUDIO_PREVIEWS_STORE]) { const store = tx.objectStore(name); const limit = relatedStoreLimit(name); const keys = await this.request(store.index('bySessionKey').getAllKeys(sessionKey, limit + 1)); if (keys.length > limit) throw new Error('Creative Studio related rows exceed their per-session limit.'); for (const key of keys) await this.request(store.delete(key)); } }
  private trimEphemeralSessions(): boolean { if (this.ephemeralSessions.size < CREATIVE_STUDIO_STORAGE_POLICY.maxSessions) return true; const oldest = [...this.ephemeralSessions.values()].filter((item) => terminal(item.session)).sort((a, b) => a.updatedAt - b.updatedAt)[0]; if (!oldest) return false; this.ephemeralSessions.delete(oldest.sessionKey); for (const map of [this.ephemeralArtifacts, this.ephemeralReferences, this.ephemeralPreviews]) for (const [key, value] of map) if (value.sessionKey === oldest.sessionKey) map.delete(key); return true; }
  private listEphemeral(): StudioListSessionsResultV1 { const sessions = [...this.ephemeralSessions.values()].sort((a, b) => b.updatedAt - a.updatedAt); return Object.freeze({ status: 'listed', sessions: Object.freeze(sessions), corruptCount: 0, overflowCount: 0, persistence: 'ephemeral' }); }
}
