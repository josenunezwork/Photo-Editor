import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { askOverWire, deskHostDoor, deskHostEnv, type DeskHostDoor, type FromHost, type SentQuestion, type ToHost } from './hostWire';

/** Both sides, with copies going between them as over the real channel. */
function wired(ask: (id: string, question: SentQuestion, signal: AbortSignal) => Promise<{ readonly text: string; readonly usd: number }>) {
  const sent: ToHost[] = [], door: DeskHostDoor = deskHostDoor((message) => { const one = structuredClone(message); sent.push(one); if (one.is === 'said') host.said(one); }, { ask, onRow: () => undefined });
  const host = askOverWire((message: FromHost) => { door.hear(structuredClone(message)); });
  return { door, host, sent };
}
const never = new AbortController().signal, question = { to: 'writer', about: 'program', page: 'The page', said: ['The wish'] } as const;

it('carries a question with its pictures to whoever started the host, and the answer back', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'host-wire-')), jpeg = join(folder, 'view.jpg');
  try {
    writeFileSync(jpeg, new Uint8Array([0xff, 0xd8, 7]));
    const asked: [string, SentQuestion][] = [], { host } = wired((id, one) => { asked.push([id, one]); return Promise.resolve({ text: `For ${id}`, usd: 0.02 }); });
    const answers = await Promise.all(['a', 'b'].map((id) => host.of(id)({ ...question, said: ['The wish', { jpeg }] }, never)));
    expect(answers).toEqual([{ text: 'For a', usd: 0.02 }, { text: 'For b', usd: 0.02 }]);
    // The picture itself and no path of it. Which of two goes first is not said: each reads its pictures before.
    expect(asked.sort(([one], [other]) => one.localeCompare(other))).toEqual(['a', 'b'].map((id) => [id, { ...question, said: ['The wish', { jpeg: new Uint8Array([0xff, 0xd8, 7]) }] }]));
  } finally { rmSync(folder, { recursive: true }); }
});

it('tells why no answer came, and ends the question where its job is stopped', async () => {
  await expect(wired(() => Promise.reject(new Error('The plan is used up.'))).host.of('a')(question, never)).rejects.toThrow('The plan is used up.');
  const stop = new AbortController(), ended: unknown[] = [], { host, sent } = wired((_, __, signal) => new Promise((___, fail) => { signal.addEventListener('abort', () => { ended.push(signal.reason); fail(signal.reason as Error); }); setTimeout(() => { stop.abort(new Error('Stopped.')); }); }));
  await expect(host.of('a')(question, stop.signal)).rejects.toThrow('Stopped.');
  await new Promise(setImmediate);
  // An answer that nobody waits for is not sent.
  expect([ended.length, sent]).toEqual([1, []]);
});

it('answers whoever waits once the host is gone', async () => {
  const { door } = wired(() => Promise.reject(new Error())), waits = door.call('status', {});
  door.lost();
  await expect(door.ready).rejects.toThrow('gone');
  expect([await waits, await door.call('status', {})]).toMatchObject([{ ok: false, code: 'unavailable' }, { ok: false, code: 'unavailable' }]);
});

it('lets only what the host needs of an environment through', () => {
  expect(deskHostEnv({ HOME: '/home', PATH: '/somewhere', ANTHROPIC_API_KEY: 'x', HTTPS_PROXY: 'x', TMPDIR: undefined })).toEqual({ HOME: '/home', PATH: '/usr/bin:/bin' });
});
