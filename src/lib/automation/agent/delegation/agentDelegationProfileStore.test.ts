import { describe, expect, it, vi } from 'vitest';

import {
  createAgentOperationAllowlistV1,
  grantAgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import {
  createDefaultAgentOperationPolicyV1,
  setAgentOperationPolicyClassV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import {
  applyAgentDelegationProfileV1,
  baselineAgentDelegationProfileV1,
  createAgentDelegationProfileV1,
  exportAgentDelegationProfileDocumentV1,
  parseAgentDelegationProfileDocumentTextV1,
  parseAgentDelegationProfileDocumentV1,
  serializeAgentDelegationProfileDocumentV1,
  type AgentDelegationProfileV1,
} from './agentDelegationProfile';
import {
  AGENT_DELEGATION_PROFILE_STORAGE_KEY,
  clearAgentDelegationProfilesV1,
  loadAgentDelegationProfilesV1,
  saveAgentDelegationProfilesV1,
} from './agentDelegationProfileStore';

function fakeStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  } satisfies Storage;
}

function milestonesProfile(): AgentDelegationProfileV1 {
  const edited = setAgentOperationPolicyClassV1(
    createDefaultAgentOperationPolicyV1(),
    'canvas-size',
    'ask',
  );
  if (!edited.ok) throw new Error('expected policy edit to succeed');
  const created = createAgentDelegationProfileV1({
    id: 'cautious-milestones',
    name: 'Cautious Milestones',
    trustMode: 'review-at-milestones',
    operationPolicy: edited.policy,
    planModeArmedDefault: true,
  });
  if (!created.ok) throw new Error('expected profile creation to succeed');
  return created.profile;
}

describe('loading', () => {
  it('resolves an absent key to the built-in baseline (not a degraded state)', () => {
    const result = loadAgentDelegationProfilesV1(fakeStorage());
    expect(result).toMatchObject({ status: 'ready', origin: 'built-in-baseline' });
    if (result.status !== 'ready') return;
    expect(result.profiles).toEqual([baselineAgentDelegationProfileV1()]);
  });

  it('round-trips a saved library', () => {
    const storage = fakeStorage();
    const profiles = [baselineAgentDelegationProfileV1(), milestonesProfile()];
    expect(saveAgentDelegationProfilesV1(profiles, storage)).toEqual({ ok: true });
    const loaded = loadAgentDelegationProfilesV1(storage);
    expect(loaded).toMatchObject({ status: 'ready', origin: 'stored' });
    if (loaded.status !== 'ready') return;
    expect(loaded.profiles).toEqual(profiles);
  });

  it('fails closed to a coded refusal on a dead or throwing channel', () => {
    expect(loadAgentDelegationProfilesV1(null)).toMatchObject({
      status: 'unreadable',
      code: 'profile-storage-unavailable',
    });
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
    } as unknown as Storage;
    expect(loadAgentDelegationProfilesV1(throwing)).toMatchObject({
      status: 'unreadable',
      code: 'profile-storage-unavailable',
    });
  });

  it('reading NEVER writes: a malformed stored value stays on disk byte-unchanged', () => {
    const storage = fakeStorage({ [AGENT_DELEGATION_PROFILE_STORAGE_KEY]: '{broken' });
    const setItem = vi.spyOn(storage, 'setItem');
    const removeItem = vi.spyOn(storage, 'removeItem');
    expect(loadAgentDelegationProfilesV1(storage)).toMatchObject({
      status: 'unreadable',
      code: 'profile-malformed',
    });
    expect(storage.getItem(AGENT_DELEGATION_PROFILE_STORAGE_KEY)).toBe('{broken');
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
  });

  it('surfaces the codec refusal code for a tampered stored document', () => {
    const serialized = serializeAgentDelegationProfileDocumentV1([
      baselineAgentDelegationProfileV1(),
    ]);
    const tampered = serialized.replace('"baseline"', '"tampered"');
    const storage = fakeStorage({ [AGENT_DELEGATION_PROFILE_STORAGE_KEY]: tampered });
    expect(loadAgentDelegationProfilesV1(storage)).toMatchObject({
      status: 'unreadable',
      code: 'profile-document-checksum-mismatch',
    });
    expect(storage.getItem(AGENT_DELEGATION_PROFILE_STORAGE_KEY)).toBe(tampered);
  });
});

describe('saving', () => {
  it('persists the canonical serialization under the gimpshop: erase-path key', () => {
    const storage = fakeStorage();
    const profiles = [milestonesProfile()];
    expect(saveAgentDelegationProfilesV1(profiles, storage)).toEqual({ ok: true });
    expect(AGENT_DELEGATION_PROFILE_STORAGE_KEY.startsWith('gimpshop:')).toBe(true);
    expect(storage.getItem(AGENT_DELEGATION_PROFILE_STORAGE_KEY)).toBe(
      serializeAgentDelegationProfileDocumentV1(profiles),
    );
  });

  it('refuses an over-cap or duplicate-id library BEFORE touching storage', () => {
    const storage = fakeStorage();
    const setItem = vi.spyOn(storage, 'setItem');
    const nine = Array.from({ length: 9 }, (_, index) => {
      const created = createAgentDelegationProfileV1({
        id: 'profile-' + index.toString(),
        name: 'Profile ' + index.toString(),
        trustMode: 'review-every-change',
        operationPolicy: createDefaultAgentOperationPolicyV1(),
        planModeArmedDefault: false,
      });
      if (!created.ok) throw new Error('expected profile creation to succeed');
      return created.profile;
    });
    expect(saveAgentDelegationProfilesV1(nine, storage)).toEqual({
      ok: false,
      code: 'profile-library-too-large',
    });
    const twin = baselineAgentDelegationProfileV1();
    expect(saveAgentDelegationProfilesV1([twin, twin], storage)).toEqual({
      ok: false,
      code: 'profile-duplicate-id',
    });
    expect(setItem).not.toHaveBeenCalled();
  });

  it('fails closed and visibly on quota or a dead channel, leaving the prior value standing', () => {
    const serialized = serializeAgentDelegationProfileDocumentV1([
      baselineAgentDelegationProfileV1(),
    ]);
    const storage = fakeStorage({ [AGENT_DELEGATION_PROFILE_STORAGE_KEY]: serialized });
    vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    expect(saveAgentDelegationProfilesV1([milestonesProfile()], storage)).toEqual({
      ok: false,
      code: 'profile-storage-write-failed',
    });
    expect(storage.getItem(AGENT_DELEGATION_PROFILE_STORAGE_KEY)).toBe(serialized);
    expect(saveAgentDelegationProfilesV1([milestonesProfile()], null)).toEqual({
      ok: false,
      code: 'profile-storage-unavailable',
    });
  });
});

describe('clearing', () => {
  it('removes the key rather than writing a default library', () => {
    const storage = fakeStorage({ [AGENT_DELEGATION_PROFILE_STORAGE_KEY]: 'anything' });
    const setItem = vi.spyOn(storage, 'setItem');
    expect(clearAgentDelegationProfilesV1(storage)).toEqual({ ok: true });
    expect(storage.getItem(AGENT_DELEGATION_PROFILE_STORAGE_KEY)).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
    expect(clearAgentDelegationProfilesV1(null)).toEqual({
      ok: false,
      code: 'profile-storage-unavailable',
    });
  });
});

describe('posture, never authority (the ADR 0010 persistence boundary)', () => {
  it('the codec touches no storage global across construct → serialize → parse → apply', async () => {
    // Mirror of agentOperationAllowlist.test.ts's persistence prohibition,
    // written in the file that can see the profile bytes: instrumented
    // storage globals record every read, write, and membership probe; the
    // whole pure-codec lifecycle must complete with zero touches.
    const touches: string[] = [];
    const recordingStorage = (name: string) =>
      new Proxy(Object.create(null) as Record<string, unknown>, {
        get: (_target, property) => {
          touches.push(`${name}.${String(property)}`);
          return () => undefined;
        },
        set: (_target, property) => {
          touches.push(`${name}.${String(property)}=`);
          return true;
        },
        has: (_target, property) => {
          touches.push(`${name} in ${String(property)}`);
          return false;
        },
      });
    vi.stubGlobal('localStorage', recordingStorage('localStorage'));
    vi.stubGlobal('sessionStorage', recordingStorage('sessionStorage'));
    vi.stubGlobal('indexedDB', recordingStorage('indexedDB'));
    try {
      const profiles = [baselineAgentDelegationProfileV1(), milestonesProfile()];
      const serialized = serializeAgentDelegationProfileDocumentV1(profiles);
      const parsed = parseAgentDelegationProfileDocumentTextV1(serialized);
      expect(parsed.ok).toBe(true);
      const applied = await applyAgentDelegationProfileV1(
        profiles[1]!,
        'review-every-change',
        createDefaultAgentOperationPolicyV1(),
      );
      expect(applied.authorityGranted).toBe(false);
      expect(parseAgentDelegationProfileDocumentV1(JSON.parse(serialized)).ok).toBe(true);
      expect(touches).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('no serialized profile document can carry a session grant in any spelling', async () => {
    // A live ADR 0010 grant exists in session memory while these documents
    // are produced; none of its fields may reach the serialized bytes.
    const empty = createAgentOperationAllowlistV1('doc-1', 'run-1');
    const granted = grantAgentOperationClassV1(empty, 'non-destructive-effects', {
      nowMs: () => 1_000,
    });
    if (!granted.granted) throw new Error('expected grant to succeed');

    const profiles = [baselineAgentDelegationProfileV1(), milestonesProfile()];
    const applied = await applyAgentDelegationProfileV1(
      profiles[1]!,
      'review-every-change',
      createDefaultAgentOperationPolicyV1(),
      undefined,
      { state: granted.state, scope: { documentId: 'doc-1', runId: 'run-1', nowMs: 2_000 } },
    );
    expect(applied.trustPolicyChange.availability.available).toBe(true);
    expect(applied.sessionGrants).toEqual([]);

    const documents = [
      serializeAgentDelegationProfileDocumentV1(profiles),
      serializeAgentDelegationProfileDocumentV1([profiles[0]!]),
      JSON.stringify(exportAgentDelegationProfileDocumentV1(profiles)),
      JSON.stringify(applied),
    ];
    const grantSpellings = [
      'grantedAtMs',
      'expiresAtMs',
      'gesture',
      'explicit-human-toggle',
      'in-memory-session-only',
    ];
    for (const document of documents) {
      for (const spelling of grantSpellings) {
        expect(document).not.toContain(spelling);
      }
    }
    // The structural markers say what a profile IS instead.
    expect(documents[0]).toContain('local-preference-only');
    expect(documents[0]).toContain('"carriesSessionGrants":false');
    expect(documents[0]).toContain('"authorityGranted":false');
  });
});
