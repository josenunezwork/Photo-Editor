import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import {
  PROJECT_CAPABILITY_AUTHORING,
  type ProjectCapabilityAuthoringRecipient,
  type ProjectCapabilityAuthoringTurnRequest,
} from '@/lib/automation/generalImage/capabilityAuthoringProtocol';
import {
  createAgyCliCapabilityAuthor,
  createCodexCliCapabilityAuthor,
  createOpenAICapabilityAuthor,
  type CapabilityAuthorTransport,
} from './capabilityAuthoringProvider';
import { installFakeAgyCli } from './methodAuthoringFakeCli';
import { installedPlannerProfile } from './engineSettings';
import { createGeneralImageWorkerService, type GeneralImageWorkerServiceOptions } from './service';

const origin = 'http://127.0.0.1:53000';
const token = 'b'.repeat(64);
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const VALID_SOURCE = 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }';

function makeTurnRequest(overrides: Partial<ProjectCapabilityAuthoringTurnRequest> = {}): ProjectCapabilityAuthoringTurnRequest {
  return {
    version: PROJECT_CAPABILITY_AUTHORING.version,
    runId: randomUUID(),
    taskDigest: 'c'.repeat(64),
    attempt: 1,
    maxAttempts: 4,
    recipient: 'openai',
    capMicros: PROJECT_CAPABILITY_AUTHORING.capMicros,
    confirmed: true,
    shareThumbnails: false,
    languageVersion: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    languageReference: 'Language: capability-js-v1',
    task: {
      kind: 'verdict',
      sentence: 'Hold sheets of numbers and loose mounting kits.',
      outputKind: 'verdict',
      useSetSummary: false,
    },
    samples: [
      {
        photoId: 'sample-1',
        width: 1000,
        height: 1000,
        expected: { kind: 'verdict', pass: true, allowedReasonCodes: [] },
      },
      {
        photoId: 'sample-2',
        width: 1000,
        height: 1000,
        expected: { kind: 'verdict', pass: false, allowedReasonCodes: [3] },
      },
    ],
    previousAttempt: null,
    ...overrides,
  };
}

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const address = probe.address();
    probe.close(() => typeof address === 'object' && address ? resolve(address.port) : reject(new Error('No local port')));
  });
});

function paid(result: Awaited<ReturnType<CapabilityAuthorTransport['dispatch']>>) {
  return vi.fn<CapabilityAuthorTransport['dispatch']>(async (_turn, _signal, onPaidDispatch) => {
    await onPaidDispatch?.();
    return result;
  });
}

async function withService(
  capabilityAuthor: GeneralImageWorkerServiceOptions['capabilityAuthor'],
  check: (helpers: {
    readonly status: (override?: Record<string, string>) => Promise<Response>;
    readonly post: (value: unknown, override?: Record<string, string>, signal?: AbortSignal) => Promise<Response>;
    readonly receipt: (id: string, override?: Record<string, string>) => Promise<Response>;
  }) => Promise<void>,
  stateDirectory?: string,
) {
  const temporary = stateDirectory === undefined;
  const capabilityAuthoringDirectory = stateDirectory ?? await mkdtemp(join(tmpdir(), 'capability-author-test-'));
  const port = await freePort();
  const options: GeneralImageWorkerServiceOptions = {
    origin,
    token,
    port,
    capabilityAuthor,
    capabilityAuthoringDirectory,
    backend: {} as GeneralImageWorkerServiceOptions['backend'],
    runner: { close: async () => undefined } as unknown as GeneralImageWorkerServiceOptions['runner'],
  };
  const service = createGeneralImageWorkerService(options);
  await service.listen();
  try {
    const url = `http://127.0.0.1:${port}/v1/${PROJECT_CAPABILITY_AUTHORING.path}`;
    const headers = { Origin: origin, Authorization: `Bearer ${token}` };
    await check({
      status: override => fetch(url, { headers: { ...headers, ...override } }),
      post: (value, override, signal) => fetch(url, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', ...override },
        body: JSON.stringify(value),
        signal,
      }),
      receipt: (id, override) => fetch(`${url}/receipt/${encodeURIComponent(id)}`, {
        headers: { ...headers, ...override },
      }),
    });
  } finally {
    await service.close();
    if (temporary) await rm(capabilityAuthoringDirectory, { recursive: true, force: true });
  }
}

it('reports the actual configured recipient on GET /v1/capability/author and never hard-codes openai', async () => {
  for (const recipient of ['openai', 'codex-cli', 'agy-cli'] as const satisfies readonly ProjectCapabilityAuthoringRecipient[]) {
    const dispatch = paid({ proposal: { source: VALID_SOURCE, setReducerSource: null }, actualMicros: 0 });
    await withService({ recipient, model: 'test-model', reserveMicros: 1_000, dispatch }, async ({ status }) => {
      const response = await status();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        version: PROJECT_CAPABILITY_AUTHORING.version,
        ready: true,
        recipient,
        model: 'test-model',
      });
    });
  }
});

it('stages opted-in thumbnails using filenames accepted by the Codex CLI runner', async () => {
  const root = await mkdtemp(join(tmpdir(), 'capability-thumbnails-'));
  try {
    const path = join(root, 'codex-fixture');
    await writeFile(path, `#!${process.execPath}
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('codex-cli 0.169.0');
} else {
  const images = args.flatMap((arg, index) => arg === '--image' ? [args[index + 1]] : []);
  assert.deepEqual(images.map(image => path.basename(image)), ['image-01.png', 'image-02.png']);
  assert.equal(fs.readFileSync(images[0]).toString('base64'), '${TINY_PNG.split(',')[1]}');
  fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify({ source: ${JSON.stringify(VALID_SOURCE)}, setReducerSource: null }));
}
`, { mode: 0o700 });
    const [bytes, sha256, versionLine] = (await installedPlannerProfile('codex-cli', path, { PATH: process.env.PATH })).split(':');
    const author = createCodexCliCapabilityAuthor({ executablePath: path,
      executableProfile: { bytes: Number(bytes), sha256: sha256!, versionLine: versionLine!, version: '0.169.0' } });
    const dispatched = vi.fn(async () => {});
    const result = await author.dispatch(makeTurnRequest({
      recipient: 'codex-cli', shareThumbnails: true,
      sampleThumbnails: ['sample-1', 'sample-2'].map(photoId => ({ photoId, width: 1, height: 1, dataUrl: TINY_PNG })),
    }), new AbortController().signal, dispatched);
    expect(dispatched).toHaveBeenCalledOnce();
    expect(result.proposal).toEqual({ source: VALID_SOURCE, setReducerSource: null });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('parses a capability proposal from the real ACP transcript of an agy turn', async () => {
  const root = await mkdtemp(join(tmpdir(), 'capability-agy-'));
  try {
    const cli = await installFakeAgyCli(root);
    await cli.setAnswer(JSON.stringify({ source: VALID_SOURCE, setReducerSource: null }));
    const author = createAgyCliCapabilityAuthor({ executablePath: cli.path, executableProfile: { version: 'custom', ...cli.profile }, model: 'gemini-test-low' });
    const result = await author.dispatch(makeTurnRequest({ recipient: 'agy-cli' }), new AbortController().signal, async () => {});
    expect(result.proposal).toEqual({ source: VALID_SOURCE, setReducerSource: null });
    await cli.setAnswer('TOOL');
    const refused = await author.dispatch(makeTurnRequest({ recipient: 'agy-cli' }), new AbortController().signal, async () => {});
    expect(refused.proposal).toBeNull();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('rejects unconfirmed requests, bad origin/auth, wrong recipient, heldOut fields, and thumbnails when opt-in is off', async () => {
  const dispatch = paid({ proposal: { source: VALID_SOURCE, setReducerSource: null }, actualMicros: 10_000 });
  await withService({ recipient: 'openai', model: 'test', reserveMicros: 350_000, dispatch }, async ({ post }) => {
    expect((await post(makeTurnRequest(), { Origin: 'http://127.0.0.1:53001' })).status).toBe(403);
    expect((await post(makeTurnRequest(), { Authorization: '' })).status).toBe(403);

    const invalidCases: unknown[] = [
      { ...makeTurnRequest(), confirmed: false },
      { ...makeTurnRequest(), recipient: 'agy-cli' },
      { ...makeTurnRequest(), capMicros: PROJECT_CAPABILITY_AUTHORING.capMicros + 1 },
      { ...makeTurnRequest(), heldOut: [{ photoId: 'h1' }] },
      { ...makeTurnRequest({ shareThumbnails: false }), sampleThumbnails: [{ photoId: 'sample-1', width: 64, height: 64, dataUrl: TINY_PNG }] },
      { ...makeTurnRequest({ maxAttempts: 5 }) },
    ];
    for (const payload of invalidCases) {
      const res = await post(payload);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ status: 'invalid' });
    }
    expect(dispatch).not.toHaveBeenCalled();
  });
});

it('enforces single-use runId across worker restarts, binds turns to taskDigest, and persists receipt before dispatch', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'capability-author-restart-'));
  const runId = randomUUID();
  const taskDigest = 'd'.repeat(64);
  const receiptFile = join(directory, runId, 'receipt.json');
  const observedBeforeDispatch: unknown[] = [];

  const dispatch = vi.fn<CapabilityAuthorTransport['dispatch']>(async (_turn, _signal, onPaidDispatch) => {
    observedBeforeDispatch.push(JSON.parse(await readFile(receiptFile, 'utf8')));
    await onPaidDispatch?.();
    return { proposal: { source: VALID_SOURCE, setReducerSource: null }, actualMicros: 42_000, model: 'gpt-6.2-sol' };
  });

  const author: CapabilityAuthorTransport = {
    recipient: 'openai',
    model: 'gpt-6.2-sol',
    reserveMicros: PROJECT_CAPABILITY_AUTHORING.reserveMicros,
    dispatch,
  };

  try {
    await withService(author, async ({ post, receipt }) => {
      const turn1 = makeTurnRequest({ runId, taskDigest, attempt: 1 });
      const res1 = await (await post(turn1)).json();
      expect(res1).toEqual({
        status: 'proposed',
        source: VALID_SOURCE,
        model: 'gpt-6.2-sol',
        spend: { calls: 1, actualMicros: 42_000, unsettledMicros: 0 },
      });

      // Receipt was persisted with the reservation BEFORE upstream dispatch.
      expect(observedBeforeDispatch).toHaveLength(1);
      expect(observedBeforeDispatch[0]).toMatchObject({
        calls: 0,
        ledger: { calls: [{ ordinal: 1, status: 'reserved', reservedMicros: 350_000, chargedMicros: 350_000 }] },
      });

      // Receipt never stores prompt text or thumbnails.
      const storedRaw = await readFile(receiptFile, 'utf8');
      expect(storedRaw).not.toContain(turn1.task.sentence);
      expect(storedRaw).not.toContain('data:image/');

      // Replaying turn 1 returns already-started without calling dispatch again.
      expect(await (await post(turn1)).json()).toMatchObject({ status: 'already-started' });

      // Attempting turn 2 with a different taskDigest is refused as task-mismatch.
      const mismatchedTurn2 = makeTurnRequest({
        runId,
        taskDigest: 'e'.repeat(64),
        attempt: 2,
        previousAttempt: null,
      });
      expect(await (await post(mismatchedTurn2)).json()).toMatchObject({ status: 'task-mismatch' });

      // Valid turn 2 succeeds and settles cumulative spend.
      const turn2 = makeTurnRequest({
        runId,
        taskDigest,
        attempt: 2,
        previousAttempt: {
          attempt: 1,
          outcome: 'score-failed',
          sampleScores: [
            {
              photoId: 'sample-1',
              passed: true,
              score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null },
              fuelUsed: 500,
              usedBytes: 2,
            },
          ],
        },
      });
      expect(await (await post(turn2)).json()).toEqual({
        status: 'proposed',
        source: VALID_SOURCE,
        model: 'gpt-6.2-sol',
        spend: { calls: 2, actualMicros: 84_000, unsettledMicros: 0 },
      });

      expect(await (await receipt(runId)).json()).toEqual({
        active: false,
        spend: { calls: 2, actualMicros: 84_000, unsettledMicros: 0 },
      });
    }, directory);

    // After worker restart, runId cannot be replayed and receipt remains readable.
    await withService(author, async ({ post, receipt }) => {
      expect(await (await receipt(runId)).json()).toEqual({
        active: false,
        spend: { calls: 2, actualMicros: 84_000, unsettledMicros: 0 },
      });
      expect(await (await post(makeTurnRequest({ runId, taskDigest, attempt: 1 }))).json()).toMatchObject({
        status: 'already-started',
      });
      expect(dispatch).toHaveBeenCalledTimes(2);
    }, directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('enforces spending cap reservations and halts on overage', async () => {
  const dispatch = paid({ proposal: { source: VALID_SOURCE, setReducerSource: null }, actualMicros: 50_000 });
  await withService({ recipient: 'openai', model: 'test', reserveMicros: 350_000, dispatch }, async ({ post }) => {
    const runId = randomUUID();
    const taskDigest = 'f'.repeat(64);
    // Cap of 700_000 covers exactly 2 reservations of 350_000 each.
    const capMicros = 700_000;
    expect(await (await post(makeTurnRequest({ runId, taskDigest, attempt: 1, capMicros }))).json()).toMatchObject({
      status: 'proposed',
      spend: { calls: 1, actualMicros: 50_000, unsettledMicros: 0 },
    });
    expect(await (await post(makeTurnRequest({ runId, taskDigest, attempt: 2, capMicros, previousAttempt: null }))).json()).toMatchObject({
      status: 'proposed',
      spend: { calls: 2, actualMicros: 100_000, unsettledMicros: 0 },
    });
    // Turn 3 would exceed total reserved cap (3 * 350_000 > 700_000) -> refused before dispatch!
    expect(await (await post(makeTurnRequest({ runId, taskDigest, attempt: 3, capMicros, previousAttempt: null }))).json()).toEqual({
      status: 'cap-exceeded',
      spend: { calls: 2, actualMicros: 100_000, unsettledMicros: 0 },
    });
    expect(dispatch).toHaveBeenCalledTimes(2);
  });
});

it('createOpenAICapabilityAuthor sends zero images when shareThumbnails is false and has zero image-generation tools', async () => {
  const bodies: unknown[] = [];
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const href = String(url);
    if (href.endsWith('/models')) {
      return new Response(JSON.stringify({ data: [{ id: 'gpt-6.2-sol' }] }), { status: 200 });
    }
    bodies.push(JSON.parse(String(init?.body ?? 'null')));
    if (href.endsWith('/input_tokens')) {
      return new Response(JSON.stringify({ input_tokens: 400 }), { status: 200 });
    }
    return new Response(JSON.stringify({
      model: 'gpt-6.2-sol',
      status: 'completed',
      service_tier: 'default',
      output_text: JSON.stringify({ source: VALID_SOURCE, setReducerSource: null }),
      usage: { input_tokens: 400, output_tokens: 120, input_tokens_details: { cached_tokens: 0 } },
    }), { status: 200 });
  });

  await withService(createOpenAICapabilityAuthor({ key: 'test-key', fetcher }), async ({ post }) => {
    const res = await (await post(makeTurnRequest({ shareThumbnails: false }))).json();
    expect(res).toMatchObject({
      status: 'proposed',
      source: VALID_SOURCE,
      model: 'gpt-6.2-sol',
    });
    expect(res.spend.calls).toBe(1);
    expect(res.spend.actualMicros).toBeGreaterThan(0);
    expect(res.spend.unsettledMicros).toBe(0);
  });

  // Verify zero input_image parts and zero tools / image_generation authority on the wire.
  const responseCall = bodies.at(-1) as { input: Array<{ content: Array<{ type: string }> }>; tools?: unknown };
  expect(responseCall.tools).toBeUndefined();
  expect(responseCall.input[0]!.content.some(part => part.type === 'input_image')).toBe(false);
});
