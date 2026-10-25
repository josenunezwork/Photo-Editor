import { randomBytes } from 'node:crypto';

import { GeneralImageDockerRunner } from './generalImageWorker/dockerRunner';
import { createGeneralImageProviderBackend } from './generalImageWorker/provider';
import { createGeneralImageWorkerService } from './generalImageWorker/service';

function numberArgument(name: string, fallback: number): number {
  const index = process.argv.indexOf(name); if (index < 0) return fallback;
  const value = Number(process.argv[index + 1]); if (!Number.isSafeInteger(value) || value < 1 || value > 65535) throw new Error('Invalid ' + name + ' value.'); return value;
}
function stringArgument(name: string): string | null {
  const index = process.argv.indexOf(name); if (index < 0) return null;
  const value = process.argv[index + 1]; if (!value || value.startsWith('-')) throw new Error('Invalid ' + name + ' value.'); return value;
}
const port = numberArgument('--port', 48732);
if (port !== 48732) throw new Error('The General Image worker uses fixed port 48732.');
const dockerSocket = stringArgument('--docker-socket') ?? '/var/run/docker.sock';
const origin = stringArgument('--origin') ?? 'http://127.0.0.1:5173';
const maxCost = stringArgument('--image-cost-micros');
const imageCost = maxCost === null ? null : Number(maxCost);
if (imageCost !== null && (!Number.isSafeInteger(imageCost) || imageCost < 1 || imageCost > 100_000_000)) throw new Error('Invalid --image-cost-micros value.');
const workerId = 'gia-' + randomBytes(12).toString('hex');
const runner = new GeneralImageDockerRunner({ dockerSocket });
const backend = createGeneralImageProviderBackend({ environment: process.env, workerId, imageService: imageCost === null ? null : { maxCostMicrosPerCall: imageCost } });
const service = createGeneralImageWorkerService({ backend, runner, port, origin, workerId });
await service.listen();
process.stdout.write('General Image worker paired at ' + service.pairUri + '\n');
const stop = () => { void service.close().then(() => process.exit(0), () => { process.stderr.write('Worker cleanup is uncertain; restart to reconcile containers.\n'); process.exit(1); }); };
process.once('SIGINT', stop); process.once('SIGTERM', stop);
