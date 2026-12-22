import { createServer } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { parseGeneralImageWorkerStatus } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_ENGINE_PROBLEM_HEADER, type GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
import type { GeneralImageProviderState } from '@/lib/automation/generalImage/providerState';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { createClaudeCliRoutingPolicy } from './claudeCliProvider';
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

const claudePolicy = createClaudeCliRoutingPolicy();

async function statusWith(extra: Readonly<{ providerState?: GeneralImageProviderState; engineProblem?: GeneralImageEngineProblem; claude?: boolean; providerReady?: boolean }>, runtimeReady = true) {
  const [port, pagePort] = [await freePort(), await freePort()];
  const origin = `http://127.0.0.1:${pagePort}`;
  const planner = extra.claude ? { provider: 'claude-cli', model: claudePolicy.routine.model, modelRouting: claudePolicy } : {};
  service = createGeneralImageWorkerService({ origin, port, token: 'a'.repeat(64), backend: {
    status: async () => ({ ...candidateFixtureStatus, imageService: null, ...planner,
      ...(extra.providerReady === false ? { providerReady: false } : {}), ...(extra.providerState ? { providerState: extra.providerState } : {}), ...(extra.engineProblem ? { engineProblem: extra.engineProblem } : {}) }),
    propose: async () => { throw new Error('No provider calls'); },
    imageEdit: async () => { throw new Error('No provider calls'); },
  }, runner: { available: async () => runtimeReady, experiment: async () => { throw new Error('No compute'); }, cancel: async () => {} } });
  await service.listen();
  const response = await fetch(`http://127.0.0.1:${port}/v1/status`, { headers: { Origin: origin, Authorization: `Bearer ${'a'.repeat(64)}` } });
  expect(response.status).toBe(200);
  const body = await response.json() as Record<string, unknown>;
  expect(body).not.toHaveProperty('engineProblem');
  expect(parseGeneralImageWorkerStatus(body)).not.toBeNull();
  return response;
}
const header = (response: Response) => response.headers.get(GENERAL_IMAGE_ENGINE_PROBLEM_HEADER);
const exposed = (response: Response) => (response.headers.get('Access-Control-Expose-Headers') ?? '').split(',').map(value => value.trim().toLowerCase());

it('says before Send that the planner’s CLI was signed out, unchecked, as an exposed header outside the exact body', async () => {
  const response = await statusWith({ claude: true, providerState: { kind: 'signed-out', since: 1_000 } });
  expect(header(response)).toBe('cli-signed-out;tool=claude-cli');
  expect(exposed(response)).toContain(GENERAL_IMAGE_ENGINE_PROBLEM_HEADER.toLowerCase());
});

it('marks as checked only what this status read checked: a missing command and a stopped sandbox', async () => {
  expect(header(await statusWith({ claude: true, providerReady: false, engineProblem: { kind: 'cli-missing' } }))).toBe('cli-missing;tool=claude-cli;checked');
  await service?.close();
  expect(header(await statusWith({ claude: true, providerReady: false, engineProblem: { kind: 'cli-updated' } }))).toBe('cli-updated;tool=claude-cli;checked');
  await service?.close();
  expect(header(await statusWith({}, false))).toBe('sandbox-down;checked');
});

it('says a remembered refused key and a used-up quota unchecked, keeping only a reset time within reach', async () => {
  const until = Date.now() + 3_600_000;
  expect(header(await statusWith({ claude: true, providerState: { kind: 'quota', since: 1_000, until } }))).toBe(`usage-limit;tool=claude-cli;until=${String(until)}`);
  await service?.close();
  expect(header(await statusWith({ claude: true, providerState: { kind: 'quota', since: 1_000, until: Date.now() + 400 * 86_400_000 } }))).toBe('usage-limit;tool=claude-cli');
  await service?.close();
  expect(header(await statusWith({ providerState: { kind: 'signed-out', since: 1_000 } }))).toBe('key-refused;tool=openai');
});

it('sends no problem header for a ready engine', async () => {
  const response = await statusWith({});
  expect(header(response)).toBeNull();
  expect(exposed(response)).not.toContain(GENERAL_IMAGE_ENGINE_PROBLEM_HEADER.toLowerCase());
});
