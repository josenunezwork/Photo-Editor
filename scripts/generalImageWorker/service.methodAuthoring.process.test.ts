import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as jpeg from 'jpeg-js';
import { expect, it, vi } from 'vitest';
import { PROJECT_METHOD_AUTHORING, type ProjectMethodAuthoringRequest } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { handBuiltMethodVersion, HAND_BUILT_DEFAULTS } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import type { MethodAuthorTransport } from './methodAuthoring';
import { installFakeAgyCli } from './methodAuthoringFakeCli';
import { createOpenAIMethodAuthor } from './methodAuthoringProvider';
import { createConfiguredMethodAuthor } from './methodAuthoringSelect';
import { createGeneralImageWorkerService, type GeneralImageWorkerServiceOptions } from './service';

const origin = 'http://127.0.0.1:53000';
const token = 'a'.repeat(64);
const samples = [1, 2, 3].map(index => ({ id: `sample-${index}`, role: 'sample' as const, width: 2, height: 2,
  dataUrl: `data:image/jpeg;base64,${Buffer.from(jpeg.encode({ width: 2, height: 2, data: Buffer.alloc(16, index * 80) }, 85).data).toString('base64')}` }));
const request = (capMicros = PROJECT_METHOD_AUTHORING.capMicros): ProjectMethodAuthoringRequest => ({
  version: PROJECT_METHOD_AUTHORING.version, runId: randomUUID(), samples, request: 'Centre the products on white', recipient: 'openai', capMicros, confirmed: true,
});
const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const address = probe.address();
    probe.close(() => typeof address === 'object' && address ? resolve(address.port) : reject(new Error('No local port')));
  });
});

function paid(result: Awaited<ReturnType<MethodAuthorTransport['dispatch']>>) {
  return vi.fn<MethodAuthorTransport['dispatch']>(async (_admission, _samples, _signal, onPaidDispatch) => {
    await onPaidDispatch?.();
    return result;
  });
}

function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

async function withService(methodAuthor: GeneralImageWorkerServiceOptions['methodAuthor'], check: (
  post: (value: unknown, override?: Record<string, string>, signal?: AbortSignal) => Promise<Response>,
  receipt: (id: string, override?: Record<string, string>) => Promise<Response>,
  status: () => Promise<unknown>,
) => Promise<void>, stateDirectory?: string) {
  const temporary = stateDirectory === undefined;
  const methodAuthoringDirectory = stateDirectory ?? await mkdtemp(join(tmpdir(), 'method-author-test-'));
  const port = await freePort();
  const options = { origin, token, port, methodAuthor, methodAuthoringDirectory,
    backend: {} as GeneralImageWorkerServiceOptions['backend'], runner: { close: async () => undefined } as unknown as GeneralImageWorkerServiceOptions['runner'] };
  const service = createGeneralImageWorkerService(options);
  await service.listen();
  try {
    const url = `http://127.0.0.1:${port}/v1/${PROJECT_METHOD_AUTHORING.path}`;
    const headers = { Origin: origin, Authorization: `Bearer ${token}` };
    await check(
      (value, override, signal) => fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', ...override }, body: JSON.stringify(value), signal }),
      (id, override) => fetch(`${url}/receipt/${encodeURIComponent(id)}`, { headers: { ...headers, ...override } }),
      async () => (await fetch(url, { headers })).json() as Promise<unknown>,
    );
  } finally {
    await service.close();
    if (temporary) await rm(methodAuthoringDirectory, { recursive: true, force: true });
  }
}

async function stream(response: Response): Promise<unknown[]> {
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('application/x-ndjson');
  return (await response.text()).trim().split('\n').map(line => JSON.parse(line) as unknown);
}

it('does not send anything without confirmation, exact pairing and origin, the displayed recipient, and sample-only input', async () => {
  const dispatch = paid({ method: null, actualMicros: 1234 });
  await withService({ recipient: 'openai', model: 'test', reserveMicros: 500_000, dispatch }, async post => {
    expect((await post(request(), { Origin: 'http://127.0.0.1:53001' })).status).toBe(403);
    expect((await post(request(), { Authorization: '' })).status).toBe(403);
    for (const invalid of [{ confirmed: false }, { recipient: 'gemini' }, { capMicros: 2_000_001 }, { allPhotos: samples }, { samples: [...samples, { ...samples[0], id: 'sample-4', role: 'reference' }] }]) {
      const body = await (await post({ ...request(), ...invalid })).text();
      expect(dispatch).not.toHaveBeenCalled();
      expect(JSON.parse(body)).toMatchObject({ status: 'invalid' });
    }
    expect(dispatch).not.toHaveBeenCalled();
  });
});

it('streams at most four paid attempts and cannot replay a confirmed run', async () => {
  const dispatch = paid({ method: null, actualMicros: 1200 });
  await withService({ recipient: 'openai', model: 'test', reserveMicros: 500_000, dispatch }, async post => {
    const confirmed = request();
    expect(await stream(await post(confirmed))).toEqual([{ call: 1 }, { call: 2 }, { call: 3 }, { call: 4 },
      { result: { status: 'proposal-rejected', spend: { calls: 4, actualMicros: 4800, unsettledMicros: 0 } } }]);
    expect(await (await post(confirmed)).json()).toMatchObject({ status: 'already-started' });
    expect(dispatch).toHaveBeenCalledTimes(4);
    for (const [, sent] of dispatch.mock.calls) expect(sent).toEqual(samples);
  });
});

it('refuses another reservation when the remaining confirmed cap cannot cover it', async () => {
  const dispatch = paid({ method: null, actualMicros: 8000 });
  await withService({ recipient: 'openai', model: 'test', reserveMicros: 500_000, dispatch }, async post => {
    expect(await stream(await post(request(1_200_000 as never)))).toEqual([{ call: 1 }, { call: 2 },
      { result: { status: 'cap-exceeded', spend: { calls: 2, actualMicros: 16000, unsettledMicros: 0 } } }]);
    expect(dispatch).toHaveBeenCalledTimes(2);
  });
});

it('durably reserves each attempt before dispatch, settles it, and recovers without replay after a restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'method-author-test-'));
  const confirmed = request();
  const file = join(directory, confirmed.runId, 'receipt.json');
  const beforeDispatch: unknown[] = [];
  const afterAdmission: unknown[] = [];
  const dispatch = vi.fn<MethodAuthorTransport['dispatch']>(async (_admission, _samples, _signal, onPaidDispatch) => {
    beforeDispatch.push(await readFile(file, 'utf8').then(JSON.parse).catch(() => null));
    await onPaidDispatch?.();
    afterAdmission.push(await readFile(file, 'utf8').then(JSON.parse).catch(() => null));
    return { method: null, actualMicros: null };
  });
  dispatch.mockImplementationOnce(async (_admission, _samples, _signal, onPaidDispatch) => {
    beforeDispatch.push(await readFile(file, 'utf8').then(JSON.parse).catch(() => null));
    await onPaidDispatch?.();
    afterAdmission.push(await readFile(file, 'utf8').then(JSON.parse).catch(() => null));
    return { method: null, actualMicros: 1234 };
  });
  const author = { recipient: 'openai' as const, model: 'test', reserveMicros: 500_000, dispatch };
  const spend = { calls: 2, actualMicros: 1234, unsettledMicros: 500_000 };
  try {
    await withService(author, async post => {
      expect((await stream(await post(confirmed))).at(-1)).toEqual({ result: { status: 'provider-failed', spend } });
      expect(beforeDispatch).toMatchObject([
        { ledger: { calls: [{ status: 'reserved', chargedMicros: 500_000 }] } },
        { ledger: { calls: [{ status: 'actual', chargedMicros: 1234 }, { status: 'reserved', chargedMicros: 500_000 }] } },
      ]);
      expect(afterAdmission).toMatchObject([{ calls: 1 }, { calls: 2 }]);
      const stored = await readFile(file, 'utf8');
      expect(JSON.parse(stored)).toMatchObject({ calls: 2, ledger: { calls: [{ status: 'actual' }, { status: 'uncertain' }] } });
      expect(stored).not.toContain(confirmed.request);
      expect(stored).not.toContain(confirmed.samples[0]!.dataUrl);
    }, directory);
    await withService(author, async (post, receipt) => {
      expect((await receipt(confirmed.runId, { Authorization: '' })).status).toBe(403);
      expect((await receipt(confirmed.runId, { Origin: 'http://127.0.0.1:53001' })).status).toBe(403);
      expect((await receipt('../receipt.json')).status).toBe(404);
      expect(await (await receipt(confirmed.runId)).json()).toEqual({ active: false, spend });
      expect(await (await post(confirmed)).json()).toMatchObject({ status: 'already-started' });
      expect(dispatch).toHaveBeenCalledTimes(2);
    }, directory);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it('refuses to dispatch when the reservation cannot be committed to the receipt', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'method-author-test-'));
  const dispatch = paid({ method: null, actualMicros: 1234 });
  try {
    const blockedDirectory = join(directory, 'blocked');
    await writeFile(blockedDirectory, '');
    await withService({ recipient: 'openai', model: 'test', reserveMicros: 500_000, dispatch }, async post => {
      expect(await (await post(request())).json()).toMatchObject({ status: 'unavailable', spend: { calls: 0, actualMicros: 0, unsettledMicros: 0 } });
      expect(dispatch).not.toHaveBeenCalled();
    }, blockedDirectory);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it('distinguishes a claimed run with no receipt from a receipt that cannot be read', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'method-author-test-'));
  const { runId } = request();
  try {
    await mkdir(join(directory, runId));
    await withService(undefined, async (_post, receipt) => {
      const missing = await receipt(runId);
      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({ code: 'not-found' });
      await writeFile(join(directory, runId, 'receipt.json'), '{');
      const unreadable = await receipt(runId);
      expect(unreadable.status).toBe(502);
      expect(await unreadable.json()).toEqual({ code: 'worker-failed' });
    }, directory);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it('recovers a paid call on disconnect and counts only committed dispatches', async () => {
  const preflight = latch();
  const dispatchAllowed = latch();
  const dispatched = latch();
  const dispatch = vi.fn<MethodAuthorTransport['dispatch']>(async (_admission, _samples, signal, onPaidDispatch) => {
    preflight.resolve();
    await dispatchAllowed.promise;
    await onPaidDispatch?.();
    dispatched.resolve();
    await new Promise<void>(resolve => {
      if (signal.aborted) resolve();
      else signal.addEventListener('abort', () => resolve(), { once: true });
    });
    throw new Error('Connection lost');
  });
  const confirmed = request();
  const controller = new AbortController();
  await withService({ recipient: 'openai', model: 'test', reserveMicros: 500_000, dispatch }, async (post, receipt) => {
    const response = post(confirmed, undefined, controller.signal);
    const paid = { calls: 1, actualMicros: 0, unsettledMicros: 500_000 };
    try {
      await preflight.promise;
      const before = await (await receipt(confirmed.runId)).json();
      dispatchAllowed.resolve();
      await dispatched.promise;
      await response;
      expect(await (await receipt(confirmed.runId)).json()).toEqual({ active: true, spend: paid });
      expect(before).toEqual({ active: true, spend: { calls: 0, actualMicros: 0, unsettledMicros: 0 } });
    } finally {
      dispatchAllowed.resolve();
      controller.abort();
      await response.then(sent => sent.text()).catch(() => undefined);
    }
    await vi.waitFor(async () => {
      expect(await (await receipt(confirmed.runId)).json()).toEqual({ active: false, spend: paid });
    });
    expect(dispatch).toHaveBeenCalledOnce();
  });
});

it.each([
  { actualMicros: 510_000, status: 'cap-exceeded', charged: 510_000, reserved: 0 },
  { actualMicros: null, status: 'provider-failed', charged: 0, reserved: 500_000 },
])('ends the run when usage is unconfirmed or above the reservation ($status)', async ({ actualMicros, status, charged, reserved }) => {
  const dispatch = paid({ method: null, actualMicros });
  await withService({ recipient: 'openai', model: 'test', reserveMicros: 500_000, dispatch }, async post => {
    expect(await stream(await post(request()))).toEqual([{ call: 1 }, { result: { status, spend: { calls: 1, actualMicros: charged, unsettledMicros: reserved } } }]);
    expect(dispatch).toHaveBeenCalledOnce();
  });
});

async function localProposal() {
  const { definition } = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Sample proposal', request: 'Centre products' });
  if (definition.schema !== 'general-image-method-v6') throw new Error('Fixture must be v6.');
  // Browser proof uses a stricter residual threshold than the hand-built method.
  const checks = definition.artifact.checks.map(check => check.metric === 'background-residual'
    ? { ...check, maximum: 4 }
    : check);
  return { ...definition, artifact: { ...definition.artifact, checks } };
}

it('returns only a validated inert method and its settled receipt', async () => {
  const method = await localProposal();
  const dispatch = paid({ method, actualMicros: 1234, model: 'test-model' });
  await withService({ recipient: 'openai', model: 'test', reserveMicros: 500_000, dispatch }, async post => {
    expect(await stream(await post(request()))).toEqual([{ call: 1 }, { result: { status: 'authored', method, model: 'test-model', spend: { calls: 1, actualMicros: 1234, unsettledMicros: 0 } } }]);
    expect(dispatch).toHaveBeenCalledOnce();
  });
});

it('requires browser-supported proof limits, subject separation, and fixed check thresholds', async () => {
  const method = await localProposal();
  const artifact = method.artifact;
  const proposals = [
    { ...artifact, limits: { ...artifact.limits, pixels: 1_000_000 } },
    { ...artifact, subjectPrompt: 'bottle' },
    { ...artifact, checks: artifact.checks.map(check => check.metric === 'source-preservation' ? { ...check, maximum: 1 } : check) },
    { ...artifact, checks: artifact.checks.map(check => check.metric === 'subject-fill' ? { ...check, tolerance: { parameter: 'margin' } } : check) },
  ];
  const dispatch = vi.fn<MethodAuthorTransport['dispatch']>(async (_admission, _samples, _signal, onPaidDispatch) => {
    await onPaidDispatch?.();
    return { method: { ...method, artifact: proposals.shift() }, actualMicros: 1000 };
  });
  await withService({ recipient: 'openai', model: 'test', reserveMicros: 500_000, dispatch }, async post => {
    expect((await stream(await post(request()))).at(-1)).toEqual({ result: { status: 'proposal-rejected', spend: { calls: 4, actualMicros: 4000, unsettledMicros: 0 } } });
  });
});

it('never counts an unpaid preflight refusal as a paid call and reports no charge', async () => {
  const fetcher = vi.fn(async (url: string | URL | Request) => {
    if (String(url).endsWith('/models')) return Response.json({ data: ['gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-luna'].map(id => ({ id })) });
    if (String(url).endsWith('/input_tokens')) return Response.json({ input_tokens: 64_001 });
    throw new Error('Unexpected paid request');
  });
  await withService(createOpenAIMethodAuthor({ key: 'test', fetcher }), async post => {
    expect(await (await post(request())).json()).toEqual({ status: 'cap-exceeded', spend: { calls: 0, actualMicros: 0, unsettledMicros: 0 } });
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

const statusVersion = PROJECT_METHOD_AUTHORING.version;

it.each([
  ['no author', undefined, { version: statusVersion, ready: false }],
  ['an author outside the allowed recipients', { recipient: 'gemini', model: 'test', reserveMicros: 1000, dispatch: vi.fn() }, { version: statusVersion, ready: false }],
  ['the OpenAI author', { recipient: 'openai', model: 'test', reserveMicros: 500_000, dispatch: vi.fn() }, { version: statusVersion, ready: true }],
  ['the Antigravity author', { recipient: 'agy-cli', model: 'test', reserveMicros: 1000, dispatch: vi.fn() }, { version: statusVersion, ready: true, recipient: 'agy-cli' }],
  ['the Codex author', { recipient: 'codex-cli', model: 'test', reserveMicros: 1000, dispatch: vi.fn() }, { version: statusVersion, ready: true, recipient: 'codex-cli' }],
] as const)('reports authoring status for %s', async (_name, author, expected) => {
  await withService(author as GeneralImageWorkerServiceOptions['methodAuthor'], async (_post, _receipt, status) => {
    expect(await status()).toEqual(expected);
  });
});

it.each([
  ['agy-cli', 'openai'], ['agy-cli', 'codex-cli'], ['openai', 'agy-cli'], ['codex-cli', 'openai'],
] as const)('refuses a %s engine a request confirmed for %s without sending or claiming the run', async (configured, confirmed) => {
  const dispatch = paid({ method: await localProposal(), actualMicros: 0, model: 'test-model' });
  const reserveMicros = configured === 'openai' ? 500_000 : 1000;
  await withService({ recipient: configured, model: 'test', reserveMicros, dispatch }, async (post, receipt) => {
    const sent = { ...request(), recipient: confirmed };
    expect(await (await post(sent)).json()).toEqual({ status: 'unavailable', spend: { calls: 0, actualMicros: 0, unsettledMicros: 0 } });
    expect(dispatch).not.toHaveBeenCalled();
    expect((await receipt(sent.runId)).status).toBe(404);
    // The refused confirmation left no claim: the same run ID confirmed for the configured recipient still runs.
    expect((await stream(await post({ ...sent, recipient: configured }))).at(-1)).toMatchObject({ result: { status: 'authored' } });
    expect(dispatch).toHaveBeenCalledOnce();
  });
});

it('a worker whose planner is the Antigravity CLI reports authoring ready and authors a look through it at no charge', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'method-author-agy-'));
  try {
    const cli = await installFakeAgyCli(root);
    const method = await localProposal();
    await cli.setAnswer(JSON.stringify(method));
    const author = await createConfiguredMethodAuthor({ plannerProvider: 'agy-cli', plannerExecutable: cli.path, plannerExecutableProfile: cli.profile, model: 'gemini-test-low' }, {});
    expect(author).toMatchObject({ recipient: 'agy-cli', model: 'gemini-test-low' });
    await withService(author, async (post, _receipt, status) => {
      expect(await status()).toEqual({ version: statusVersion, ready: true, recipient: 'agy-cli' });
      expect(await cli.turns()).toHaveLength(0);
      expect(await stream(await post({ ...request(), recipient: 'agy-cli' }))).toEqual([{ call: 1 },
        { result: { status: 'authored', method, model: 'gemini-test-low', spend: { calls: 1, actualMicros: 0, unsettledMicros: 0 } } }]);
      const turns = await cli.turns();
      expect(turns).toHaveLength(1);
      expect(turns[0]!.images).toEqual(samples.map(sample => sample.dataUrl.split(',')[1]));
      expect(turns[0]!.model).toBe('gemini-test-low');
    });
  } finally { await rm(root, { recursive: true, force: true }); }
}, 30_000);

it('selects the look author by the configured planner and leaves it off without a usable one', async () => {
  expect(await createConfiguredMethodAuthor({ plannerProvider: 'openai' }, {})).toBeUndefined();
  expect(await createConfiguredMethodAuthor({ plannerProvider: 'openai' }, { OPENAI_API_KEY: 'test' })).toMatchObject({ recipient: 'openai', reserveMicros: PROJECT_METHOD_AUTHORING.reserveMicros });
  expect(await createConfiguredMethodAuthor({ plannerProvider: 'codex-cli', model: 'gpt-test' }, { OPENAI_API_KEY: 'test' })).toMatchObject({ recipient: 'codex-cli', model: 'gpt-test', reserveMicros: 1000 });
  expect(await createConfiguredMethodAuthor({ plannerProvider: 'agy-cli' }, {})).toMatchObject({ recipient: 'agy-cli', reserveMicros: 1000 });
  for (const plannerProvider of ['gemini', 'claude-cli'] as const) expect(await createConfiguredMethodAuthor({ plannerProvider }, { OPENAI_API_KEY: 'test' })).toBeUndefined();
});
