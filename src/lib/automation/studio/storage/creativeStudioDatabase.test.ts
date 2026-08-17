import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { CREATIVE_STUDIO_V1, digestCreativeStudioArtifactV1 } from '../contracts';
import { CreativeStudioDatabase } from './creativeStudioDatabase';

const d = 'a'.repeat(64);
function session() { return { version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: 'briefing', briefDigest: d, source: { sourceDigest: d, sourceRevision: 0 }, candidateDigests: [], selectedCandidateDigest: null, publishedReceiptDigest: null }; }
function brief() { return { version: CREATIVE_STUDIO_V1, kind: 'creative-studio-brief', objective: 'Sell', audience: 'Designers', deliverable: 'Poster', hierarchy: ['headline'], requiredCopy: ['hello'], constraints: ['clean'], acceptanceCriteria: ['legible'] }; }
describe('Creative Studio local database', () => {
  let db: CreativeStudioDatabase; let key: string;
  beforeEach(() => { key = 'b'.repeat(64); db = new CreativeStudioDatabase({ indexedDb: new IDBFactory(), databaseName: `studio-${Math.random()}`, now: () => 100 }); });
  it('uses digest CAS versions, immutable artifact bytes, and atomic deletion', async () => { expect(await db.createSession(key, session())).toMatchObject({ status: 'created', persistence: 'persistent' }); expect(await db.saveSession(key, 1, { ...session(), phase: 'directions' })).toMatchObject({ status: 'created' }); expect(await db.saveSession(key, 1, session())).toMatchObject({ status: 'conflict' }); expect(await db.saveArtifact(key, brief())).toMatchObject({ status: 'invalid' }); expect(await db.deleteSession(key)).toMatchObject({ status: 'deleted' }); expect((await db.listSessions()).sessions).toEqual([]); });
  it('refuses backward phases and immutable source or brief drift despite matching CAS', async () => { await db.createSession(key, session()); expect(await db.saveSession(key, 1, { ...session(), phase: 'directions' })).toMatchObject({ status: 'created' }); expect(await db.saveSession(key, 2, session())).toMatchObject({ status: 'invalid' }); expect(await db.saveSession(key, 2, { ...session(), phase: 'rendering', source: { sourceDigest: 'c'.repeat(64), sourceRevision: 0 } })).toMatchObject({ status: 'invalid' }); });
  it('stores reference metadata only and rejects invalid dimensions', async () => { await db.createSession(key, session()); expect(await db.saveReferenceMetadata(key, { digest: await digestCreativeStudioArtifactV1(brief()), role: 'mood', summary: 'x', width: 2, height: 2 })).toMatchObject({ status: 'created' }); expect(await db.saveReferenceMetadata(key, { digest: d, role: 'mood', summary: 'x', width: 2_049, height: 2 })).toMatchObject({ status: 'invalid' }); });
  it('does not silently replay a first durable failure into ephemeral memory', async () => { const persistent = new CreativeStudioDatabase({ openDatabase: () => { throw new Error('offline'); } }); expect(await persistent.createSession(key, session())).toEqual({ status: 'unavailable', persistence: 'persistent' }); });
});
