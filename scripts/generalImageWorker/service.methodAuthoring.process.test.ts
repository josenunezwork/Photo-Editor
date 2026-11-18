import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import * as jpeg from 'jpeg-js';
import { expect, it, vi } from 'vitest';
import { PROJECT_METHOD_AUTHORING, type ProjectMethodAuthoringRequest } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { handBuiltMethodVersion, HAND_BUILT_DEFAULTS } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import type { MethodAuthorTransport } from './methodAuthoring';
import { createOpenAIMethodAuthor } from './methodAuthoringProvider';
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
    onPaidDispatch?.();
    return result;
  });
}

async function withService(methodAuthor: GeneralImageWorkerServiceOptions['methodAuthor'], check: (post: (value: unknown, override?: Record<string, string>) => Promise<Response>) => Promise<void>) {
  const port = await freePort();
  const service = createGeneralImageWorkerService({ origin, token, port, methodAuthor,
    backend: {} as GeneralImageWorkerServiceOptions['backend'], runner: { close: async () => undefined } as GeneralImageWorkerServiceOptions['runner'] });
  await service.listen();
  try {
    const url = `http://127.0.0.1:${port}/v1/${PROJECT_METHOD_AUTHORING.path}`;
    await check((value, override) => fetch(url, { method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...override }, body: JSON.stringify(value) }));
  } finally { await service.close(); }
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
    expect(await stream(await post(request(1_200_000)))).toEqual([{ call: 1 }, { call: 2 },
      { result: { status: 'cap-exceeded', spend: { calls: 2, actualMicros: 16000, unsettledMicros: 0 } } }]);
    expect(dispatch).toHaveBeenCalledTimes(2);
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
  const catalog = await import('./methodAuthoring').then(({ installedMethodAuthoringCatalog }) => installedMethodAuthoringCatalog());
  const residual = catalog.checks.find(check => check.metric === 'background-residual')!;
  return { ...definition, artifact: { ...definition.artifact, checks: [...definition.artifact.checks,
    { ...residual, required: true, scope: 'background', unit: 'channel-rms', maximum: 4 }] } };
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
    onPaidDispatch?.();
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
