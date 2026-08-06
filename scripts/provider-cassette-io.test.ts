import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { recordProviderCassetteV1 } from '../src/lib/automation/provider/providerCassette';
import {
  CASSETTE_RECORD_FLAG,
  CASSETTE_REPLAY_FLAG,
  CASSETTE_REPLAY_PLACEHOLDER_KEY,
  cassetteFileName,
  createCassetteTransport,
  parseCassetteModeArgs,
  readCassetteCorpus,
  writeCassetteToCorpus,
} from './provider-cassette-io';

const REF = { canaryId: 'agent-run-gemini-canary', scenario: 'layer-opacity' } as const;

function exchange(requestBody: string) {
  return {
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent',
    method: 'POST',
    recordedWith: REF.canaryId,
    requestBody,
    responseBody: '{"candidates":[{"finishReason":"STOP"}]}',
    status: 200,
  };
}

let root = '';

beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'cassette-corpus-')); });
afterEach(async () => { await rm(root, { force: true, recursive: true }); });

describe('cassette corpus I/O', () => {
  it('round-trips a corpus through a temp directory', async () => {
    const first = await recordProviderCassetteV1(exchange('{"turn":1}'));
    const second = await recordProviderCassetteV1(exchange('{"turn":2}'));
    await writeCassetteToCorpus(root, REF, 0, first);
    await writeCassetteToCorpus(root, REF, 1, second);

    const loaded = await readCassetteCorpus(root);
    expect(loaded.cassettes).toHaveLength(2);
    expect(loaded.cassettes.map((c) => c.requestKey)).toStrictEqual([first.requestKey, second.requestKey]);
  });

  it('reports zero for an absent directory rather than throwing', async () => {
    const loaded = await readCassetteCorpus(join(root, 'never-recorded'));
    expect(loaded.cassettes).toHaveLength(0);
    expect(loaded.paths).toHaveLength(0);
  });

  it('reports zero for an empty directory rather than throwing', async () => {
    await mkdir(join(root, 'empty'), { recursive: true });
    const loaded = await readCassetteCorpus(join(root, 'empty'));
    expect(loaded.cassettes).toHaveLength(0);
  });

  it('orders multi-round cassettes by their ordinal, not by readdir', async () => {
    const bodies = ['{"turn":1}', '{"turn":2}', '{"turn":3}'];
    const recorded = await Promise.all(bodies.map((body) => recordProviderCassetteV1(exchange(body))));
    // Write out of order on purpose; the ordinal prefix is what must decide.
    await writeCassetteToCorpus(root, REF, 2, recorded[2]!);
    await writeCassetteToCorpus(root, REF, 0, recorded[0]!);
    await writeCassetteToCorpus(root, REF, 1, recorded[1]!);

    const loaded = await readCassetteCorpus(root);
    expect(loaded.cassettes.map((c) => c.requestKey))
      .toStrictEqual(recorded.map((c) => c.requestKey));
  });

  it('writes LF with a trailing newline and no host in the payload', async () => {
    const cassette = await recordProviderCassetteV1(exchange('{"turn":1}'));
    const path = await writeCassetteToCorpus(root, REF, 0, cassette);
    const text = await readFile(path, 'utf8');
    expect(text.endsWith('\n')).toBe(true);
    expect(text).not.toContain('\r\n');
    expect(text).not.toContain('generativelanguage.googleapis.com');
  });

  it('refuses a traversal-shaped path segment', async () => {
    const cassette = await recordProviderCassetteV1(exchange('{"turn":1}'));
    await expect(writeCassetteToCorpus(root, { canaryId: '../escape', scenario: 'x' }, 0, cassette))
      .rejects.toMatchObject({ code: 'corpus-unsafe-path' });
  });

  it('refuses a non-string segment as a coded refusal, not a coerced match', async () => {
    // A bare regex test would read `undefined` as the string "undefined" and
    // pass, deferring the failure to an opaque ERR_INVALID_ARG_TYPE in join().
    const cassette = await recordProviderCassetteV1(exchange('{"turn":1}'));
    for (const scenario of [undefined, null, 7]) {
      await expect(writeCassetteToCorpus(
        root,
        { canaryId: 'canary', scenario } as unknown as { canaryId: string; scenario: string },
        0,
        cassette,
      )).rejects.toMatchObject({ code: 'corpus-unsafe-path' });
    }
  });

  it('refuses a tampered cassette on read instead of replaying it', async () => {
    const cassette = await recordProviderCassetteV1(exchange('{"turn":1}'));
    const path = await writeCassetteToCorpus(root, REF, 0, cassette);
    const parsed = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    parsed.responseBody = '{"candidates":[{"finishReason":"SAFETY"}]}';
    await writeFile(path, JSON.stringify(parsed), 'utf8');
    await expect(readCassetteCorpus(root)).rejects.toMatchObject({ code: 'cassette-digest-mismatch' });
  });

  it('names files by ordinal and key prefix', async () => {
    const cassette = await recordProviderCassetteV1(exchange('{"turn":1}'));
    expect(cassetteFileName(7, cassette)).toBe(`007-${cassette.requestKey.slice(0, 12)}.json`);
  });
});

describe('cassette transport', () => {
  const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent';
  const RESPONSE = '{"candidates":[{"finishReason":"STOP"}]}';

  function spyFetcher(): { calls: number; fetcher: typeof fetch } {
    const state = { calls: 0, fetcher: (async () => new Response('')) as typeof fetch };
    state.fetcher = (async () => { state.calls += 1; return new Response(RESPONSE, { status: 200 }); }) as typeof fetch;
    return state;
  }

  it('records what it observes without altering the response the caller sees', async () => {
    const spy = spyFetcher();
    const transport = await createCassetteTransport({ baseFetcher: spy.fetcher, mode: 'record', ref: REF, root });
    const response = await transport.transport(ENDPOINT, { body: '{"turn":1}', method: 'POST' });
    // The caller's body must still be unconsumed after the recorder cloned it.
    expect(await response.text()).toBe(RESPONSE);
    expect(await transport.flush()).toHaveLength(1);
    expect((await readCassetteCorpus(root)).cassettes).toHaveLength(1);
  });

  it('replays a recorded corpus with zero calls to the network fetcher', async () => {
    const recorder = spyFetcher();
    const record = await createCassetteTransport({ baseFetcher: recorder.fetcher, mode: 'record', ref: REF, root });
    await record.transport(ENDPOINT, { body: '{"turn":1}', method: 'POST' });
    await record.flush();

    const live = spyFetcher();
    const replay = await createCassetteTransport({ baseFetcher: live.fetcher, mode: 'replay', ref: REF, root });
    expect(replay.cassetteCount).toBe(1);
    const response = await replay.transport(ENDPOINT, { body: '{"turn":1}', method: 'POST' });
    expect(await response.text()).toBe(RESPONSE);
    expect(live.calls).toBe(0);
  });

  it('misses rather than falling through to the network on an unrecorded request', async () => {
    const recorder = spyFetcher();
    const record = await createCassetteTransport({ baseFetcher: recorder.fetcher, mode: 'record', ref: REF, root });
    await record.transport(ENDPOINT, { body: '{"turn":1}', method: 'POST' });
    await record.flush();

    const live = spyFetcher();
    const replay = await createCassetteTransport({ baseFetcher: live.fetcher, mode: 'replay', ref: REF, root });
    await expect(replay.transport(ENDPOINT, { body: '{"turn":999}', method: 'POST' }))
      .rejects.toMatchObject({ code: 'cassette-miss' });
    expect(live.calls).toBe(0);
  });

  it('replays an empty corpus as zero cassettes that can only miss', async () => {
    const live = spyFetcher();
    const replay = await createCassetteTransport({ baseFetcher: live.fetcher, mode: 'replay', ref: REF, root });
    expect(replay.cassetteCount).toBe(0);
    await expect(replay.transport(ENDPOINT, { body: '{}', method: 'POST' }))
      .rejects.toMatchObject({ code: 'cassette-miss' });
    expect(live.calls).toBe(0);
  });

  it('supplies a placeholder key only in replay, never in live or record', async () => {
    const spy = spyFetcher();
    const replay = await createCassetteTransport({ baseFetcher: spy.fetcher, mode: 'replay', ref: REF, root });
    expect(replay.apiKeyOverride).toBe(CASSETTE_REPLAY_PLACEHOLDER_KEY);
    for (const mode of ['live', 'record'] as const) {
      const other = await createCassetteTransport({ baseFetcher: spy.fetcher, mode, ref: REF, root });
      expect(other.apiKeyOverride).toBeNull();
    }
  });

  it('is the identity in live mode and records nothing', async () => {
    const spy = spyFetcher();
    const transport = await createCassetteTransport({ baseFetcher: spy.fetcher, mode: 'live', ref: REF, root });
    await transport.transport(ENDPOINT, { body: '{"turn":1}', method: 'POST' });
    expect(spy.calls).toBe(1);
    expect(await transport.flush()).toHaveLength(0);
    expect((await readCassetteCorpus(root)).cassettes).toHaveLength(0);
  });
});

describe('cassette mode flags', () => {
  it('defaults to live and strips nothing it does not own', () => {
    expect(parseCassetteModeArgs(['--live', '--allow-remote-content']))
      .toStrictEqual({ mode: 'live', rest: ['--live', '--allow-remote-content'] });
  });

  it('splits its own flags off argv for the canary grammar', () => {
    expect(parseCassetteModeArgs([CASSETTE_RECORD_FLAG, '--live']))
      .toStrictEqual({ mode: 'record', rest: ['--live'] });
    expect(parseCassetteModeArgs(['--live', CASSETTE_REPLAY_FLAG]))
      .toStrictEqual({ mode: 'replay', rest: ['--live'] });
  });

  it('refuses both flags together', () => {
    expect(parseCassetteModeArgs([CASSETTE_RECORD_FLAG, CASSETTE_REPLAY_FLAG])).toBeNull();
  });

  it('refuses a repeated flag so a typo cannot silently pick a mode', () => {
    expect(parseCassetteModeArgs([CASSETTE_RECORD_FLAG, CASSETTE_RECORD_FLAG])).toBeNull();
    expect(parseCassetteModeArgs([CASSETTE_REPLAY_FLAG, CASSETTE_REPLAY_FLAG])).toBeNull();
  });
});
