import { describe, expect, it } from 'vitest';

import {
  AGENT_BRIEF_INBOX_STORAGE_KEY,
  MAX_AGENT_BRIEF_INBOX_BYTES,
  MAX_AGENT_BRIEF_INBOX_ENTRIES,
  clearAgentBriefInboxV1,
  enqueueAgentBriefV1,
  peekAgentBriefInboxHeadV1,
  readAgentBriefInboxV1,
  removeAgentBriefV1,
  type AgentBriefInboxOptionsV1,
} from './agentBriefInbox';
import { AGENT_BRIEF_GOAL_CHAR_CAP } from './agentBrief';

const NOW = 1_756_300_000_000;

interface CountingStorage extends Storage {
  readonly writes: () => number;
}

function memoryStorage(entries: Record<string, string> = {}): CountingStorage {
  const values = new Map(Object.entries(entries));
  let writes = 0;
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => { values.delete(key); },
    setItem: (key: string, value: string) => { writes += 1; values.set(key, value); },
    writes: () => writes,
  };
}

function quotaExhaustedStorage(): CountingStorage {
  const base = memoryStorage();
  return {
    ...base,
    setItem: () => { throw new DOMException('quota', 'QuotaExceededError'); },
  };
}

/** Blocked-storage browsers throw on property access, not only on getItem. */
function hostileStorage(): Storage {
  return new Proxy({} as Storage, {
    get: () => { throw new DOMException('blocked', 'SecurityError'); },
  });
}

let counter = 0;
function options(storage: Storage, extra: Partial<AgentBriefInboxOptionsV1> = {}): AgentBriefInboxOptionsV1 {
  return { storage, now: () => NOW, id: () => `brief-${(counter += 1)}`, ...extra };
}

describe('enqueueAgentBriefV1', () => {
  it('queues drafts in FIFO order and reports the waiting position', () => {
    const storage = memoryStorage();
    const first = enqueueAgentBriefV1({ origin: 'creative-studio', goalText: 'First goal' }, options(storage));
    const second = enqueueAgentBriefV1({ origin: 'run-history', goalText: 'Second goal' }, options(storage));
    expect(first).toMatchObject({ ok: true, position: 1 });
    expect(second).toMatchObject({ ok: true, position: 2 });
    const briefs = readAgentBriefInboxV1(storage);
    expect(briefs.map((brief) => brief.goalText)).toEqual(['First goal', 'Second goal']);
    expect(briefs.map((brief) => brief.origin)).toEqual(['creative-studio', 'run-history']);
    expect(peekAgentBriefInboxHeadV1(storage)?.goalText).toBe('First goal');
  });

  // Criterion 5: a full inbox refuses, and the head it would have evicted is
  // still the first brief enqueued.
  it('refuses when full and never evicts the oldest waiting brief', () => {
    const storage = memoryStorage();
    for (let index = 0; index < MAX_AGENT_BRIEF_INBOX_ENTRIES; index += 1) {
      expect(
        enqueueAgentBriefV1({ origin: 'workspace', goalText: `Goal ${index + 1}` }, options(storage)).ok,
      ).toBe(true);
    }
    const overflow = enqueueAgentBriefV1({ origin: 'workspace', goalText: 'One too many' }, options(storage));
    expect(overflow).toEqual({ ok: false, code: 'inbox-full' });
    expect(readAgentBriefInboxV1(storage)[0]!.goalText).toBe('Goal 1');
    expect(readAgentBriefInboxV1(storage)).toHaveLength(MAX_AGENT_BRIEF_INBOX_ENTRIES);
  });

  // Criterion 6: FIFO order is by sequence assigned inside the write, not by
  // the clock — three enqueues under a frozen clock keep enqueue order.
  it('keeps FIFO order under a frozen clock, by sequence rather than queuedAt', () => {
    const storage = memoryStorage();
    for (const goalText of ['Alpha', 'Beta', 'Gamma']) {
      expect(enqueueAgentBriefV1({ origin: 'workspace', goalText }, options(storage)).ok).toBe(true);
    }
    const briefs = readAgentBriefInboxV1(storage);
    expect(new Set(briefs.map((brief) => brief.queuedAt)).size).toBe(1);
    expect(briefs.map((brief) => brief.goalText)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(briefs.map((brief) => brief.sequence)).toEqual([1, 2, 3]);

    // A frozen clock alone cannot separate sequence-order from clock-order —
    // a STABLE sort by queuedAt is order-preserving on equal keys. A clock
    // running backwards (NTP correction, a bad seam) can: FIFO must follow
    // enqueue order even when a later brief carries an earlier timestamp.
    const backwards = memoryStorage();
    let tick = 3;
    for (const goalText of ['Earliest enqueued', 'Middle', 'Latest enqueued']) {
      expect(
        enqueueAgentBriefV1(
          { origin: 'workspace', goalText },
          { ...options(backwards), now: () => (tick -= 1) },
        ).ok,
      ).toBe(true);
    }
    expect(readAgentBriefInboxV1(backwards).map((brief) => brief.goalText)).toEqual([
      'Earliest enqueued',
      'Middle',
      'Latest enqueued',
    ]);
  });

  it('assigns max(sequence)+1 so removal of the head never re-issues an order', () => {
    const storage = memoryStorage();
    const first = enqueueAgentBriefV1({ origin: 'workspace', goalText: 'Alpha' }, options(storage));
    enqueueAgentBriefV1({ origin: 'workspace', goalText: 'Beta' }, options(storage));
    if (!first.ok) throw new Error('enqueue failed');
    expect(removeAgentBriefV1(first.brief.id, storage)).toEqual({ ok: true });
    const third = enqueueAgentBriefV1({ origin: 'workspace', goalText: 'Gamma' }, options(storage));
    if (!third.ok) throw new Error('enqueue failed');
    expect(third.brief.sequence).toBe(3);
    expect(readAgentBriefInboxV1(storage).map((brief) => brief.goalText)).toEqual(['Beta', 'Gamma']);
  });

  it('refuses an invalid input without writing', () => {
    const storage = memoryStorage();
    expect(enqueueAgentBriefV1({ origin: 'workspace', goalText: '   ' }, options(storage)))
      .toEqual({ ok: false, code: 'brief-invalid' });
    expect(
      enqueueAgentBriefV1(
        { origin: 'workspace', goalText: 'a'.repeat(AGENT_BRIEF_GOAL_CHAR_CAP + 1) },
        options(storage),
      ),
    ).toEqual({ ok: false, code: 'brief-invalid' });
    expect(
      enqueueAgentBriefV1(
        { origin: 'elsewhere', goalText: 'Goal' } as never,
        options(storage),
      ),
    ).toEqual({ ok: false, code: 'brief-invalid' });
    expect(storage.writes()).toBe(0);
  });

  it('the entry cap wins for plain maximum-length briefs; the byte cap never lets a document over 24 kB', () => {
    // Measured, contra the spec's §8 risk 9 arithmetic: eight plain-ASCII
    // 2 000-char goals serialize to ~17 kB WITH structure, so the ENTRY cap
    // refuses first for ordinary text. The byte cap exists for the case
    // below: JSON-escaped characters double, so escape-heavy goals cross
    // 24 kB before the eighth entry.
    const plain = memoryStorage();
    for (let index = 0; index < MAX_AGENT_BRIEF_INBOX_ENTRIES; index += 1) {
      expect(
        enqueueAgentBriefV1(
          { origin: 'workspace', goalText: 'g'.repeat(AGENT_BRIEF_GOAL_CHAR_CAP) },
          options(plain),
        ).ok,
      ).toBe(true);
    }
    expect(
      new TextEncoder().encode(plain.getItem(AGENT_BRIEF_INBOX_STORAGE_KEY)!).length,
    ).toBeLessThanOrEqual(MAX_AGENT_BRIEF_INBOX_BYTES);

    const storage = memoryStorage();
    const goalText = `escape-heavy ${'"'.repeat(AGENT_BRIEF_GOAL_CHAR_CAP - 13)}`;
    let refusedAt: number | null = null;
    for (let index = 0; index < MAX_AGENT_BRIEF_INBOX_ENTRIES; index += 1) {
      const result = enqueueAgentBriefV1({ origin: 'workspace', goalText }, options(storage));
      if (!result.ok) {
        expect(result.code).toBe('inbox-full');
        refusedAt = index;
        break;
      }
    }
    expect(refusedAt).not.toBeNull();
    expect(refusedAt).toBeLessThan(MAX_AGENT_BRIEF_INBOX_ENTRIES);
    const stored = storage.getItem(AGENT_BRIEF_INBOX_STORAGE_KEY)!;
    expect(new TextEncoder().encode(stored).length).toBeLessThanOrEqual(MAX_AGENT_BRIEF_INBOX_BYTES);
  });

  it('fails closed and visibly on quota and on blocked storage', () => {
    expect(enqueueAgentBriefV1({ origin: 'workspace', goalText: 'Goal' }, options(quotaExhaustedStorage())))
      .toEqual({ ok: false, code: 'inbox-storage-write-failed' });
    expect(enqueueAgentBriefV1({ origin: 'workspace', goalText: 'Goal' }, { storage: hostileStorage() }))
      .toEqual({ ok: false, code: 'inbox-storage-unavailable' });
    expect(enqueueAgentBriefV1({ origin: 'workspace', goalText: 'Goal' }, { storage: null }))
      .toEqual({ ok: false, code: 'inbox-storage-unavailable' });
  });

  it('refuses to write over a malformed stored document', () => {
    const storage = memoryStorage({ [AGENT_BRIEF_INBOX_STORAGE_KEY]: '{"corrupt' });
    expect(enqueueAgentBriefV1({ origin: 'workspace', goalText: 'Goal' }, options(storage)))
      .toEqual({ ok: false, code: 'inbox-unreadable' });
    expect(storage.getItem(AGENT_BRIEF_INBOX_STORAGE_KEY)).toBe('{"corrupt');
    expect(storage.writes()).toBe(0);
  });
});

describe('readAgentBriefInboxV1', () => {
  it('reads an absent key as the empty inbox and never throws on blocked storage', () => {
    expect(readAgentBriefInboxV1(memoryStorage())).toEqual([]);
    expect(readAgentBriefInboxV1(hostileStorage())).toEqual([]);
    expect(readAgentBriefInboxV1(null)).toEqual([]);
    expect(peekAgentBriefInboxHeadV1(memoryStorage())).toBeNull();
  });

  it('reading never writes: a malformed document stays on disk, read as empty', () => {
    const malformed = '{"version":"agent-brief-inbox-v1","briefs":"nope"}';
    const storage = memoryStorage({ [AGENT_BRIEF_INBOX_STORAGE_KEY]: malformed });
    expect(readAgentBriefInboxV1(storage)).toEqual([]);
    expect(peekAgentBriefInboxHeadV1(storage)).toBeNull();
    expect(storage.getItem(AGENT_BRIEF_INBOX_STORAGE_KEY)).toBe(malformed);
    expect(storage.writes()).toBe(0);
  });
});

describe('removeAgentBriefV1 and clearAgentBriefInboxV1', () => {
  it('removes exactly one brief by id and reports a missing id', () => {
    const storage = memoryStorage();
    const first = enqueueAgentBriefV1({ origin: 'workspace', goalText: 'Alpha' }, options(storage));
    enqueueAgentBriefV1({ origin: 'workspace', goalText: 'Beta' }, options(storage));
    if (!first.ok) throw new Error('enqueue failed');
    expect(removeAgentBriefV1('missing-id', storage)).toEqual({ ok: false, code: 'brief-not-found' });
    expect(removeAgentBriefV1(first.brief.id, storage)).toEqual({ ok: true });
    expect(readAgentBriefInboxV1(storage).map((brief) => brief.goalText)).toEqual(['Beta']);
  });

  it('remove refuses an unreadable document; clear is the only overwrite path', () => {
    const storage = memoryStorage({ [AGENT_BRIEF_INBOX_STORAGE_KEY]: '[]' });
    expect(removeAgentBriefV1('any', storage)).toEqual({ ok: false, code: 'inbox-unreadable' });
    expect(storage.getItem(AGENT_BRIEF_INBOX_STORAGE_KEY)).toBe('[]');
    expect(clearAgentBriefInboxV1(storage)).toEqual({ ok: true });
    expect(storage.getItem(AGENT_BRIEF_INBOX_STORAGE_KEY)).toBeNull();
    expect(clearAgentBriefInboxV1(null)).toEqual({ ok: false, code: 'inbox-storage-unavailable' });
  });
});
