import { createServer } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { parseGeneralImageWorkerStatus } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_NEWER_MODELS_HEADER, GENERAL_IMAGE_PROVIDER_STATE_HEADER, type GeneralImageProviderState } from '@/lib/automation/generalImage/providerState';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { createGeneralImageWorkerService, type GeneralImageWorkerService } from './service';

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    server.close(() => resolve(port));
  });
});

let service: GeneralImageWorkerService | null = null;
afterEach(async () => { await service?.close(); service = null; });

async function statusWith(providerState: GeneralImageProviderState | undefined, newerModels?: readonly string[]) {
  const [port, pagePort] = [await freePort(), await freePort()];
  const origin = `http://127.0.0.1:${pagePort}`;
  service = createGeneralImageWorkerService({ origin, port, token: 'a'.repeat(64), backend: {
    status: async () => ({ ...candidateFixtureStatus, imageService: null, ...(providerState ? { providerState } : {}), ...(newerModels ? { newerModels } : {}) }),
    propose: async () => { throw new Error('No provider calls'); },
    imageEdit: async () => { throw new Error('No provider calls'); },
  }, runner: { available: async () => true, experiment: async () => { throw new Error('No compute'); }, cancel: async () => {} } });
  await service.listen();
  const response = await fetch(`http://127.0.0.1:${port}/v1/status`, { headers: { Origin: origin, Authorization: `Bearer ${'a'.repeat(64)}` } });
  expect(response.status).toBe(200);
  return { response, body: await response.json() as Record<string, unknown> };
}

it('sends the provider state as an exposed header and never in the exact status body', async () => {
  const { response, body } = await statusWith({ kind: 'halted', since: 1_000, until: 61_000 });
  expect(body).not.toHaveProperty('providerState');
  expect(parseGeneralImageWorkerStatus(body)).not.toBeNull();
  expect(response.headers.get(GENERAL_IMAGE_PROVIDER_STATE_HEADER)).toBe('halted;since=1000;until=61000');
  const exposed = (response.headers.get('Access-Control-Expose-Headers') ?? '').split(',').map(value => value.trim().toLowerCase());
  expect(exposed).toContain(GENERAL_IMAGE_PROVIDER_STATE_HEADER.toLowerCase());
});

it('sends no provider state header when the backend reports none', async () => {
  const { response, body } = await statusWith(undefined);
  expect(parseGeneralImageWorkerStatus(body)).not.toBeNull();
  expect(response.headers.get(GENERAL_IMAGE_PROVIDER_STATE_HEADER)).toBeNull();
  expect(response.headers.get('Access-Control-Expose-Headers') ?? '').not.toContain(GENERAL_IMAGE_PROVIDER_STATE_HEADER);
});

it('sends newer models as an exposed header, never in the exact status body, and drops a name that is not a plain id', async () => {
  const { response, body } = await statusWith(undefined, ['gemini-5-carbon', 'gemini-nano-banana-4']);
  expect(body).not.toHaveProperty('newerModels');
  expect(parseGeneralImageWorkerStatus(body)).not.toBeNull();
  expect(response.headers.get(GENERAL_IMAGE_NEWER_MODELS_HEADER)).toBe('gemini-5-carbon,gemini-nano-banana-4');
  expect((response.headers.get('Access-Control-Expose-Headers') ?? '')).toContain(GENERAL_IMAGE_NEWER_MODELS_HEADER);
  await service?.close();
  expect((await statusWith(undefined, ['bad name'])).response.headers.get(GENERAL_IMAGE_NEWER_MODELS_HEADER)).toBeNull();
});
