import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/automation/generalImage/workerOrigin';
import type { EngineConnection } from './generalImageConnection';
import { generalImageMoney } from './generalImageMoney';

const repositoryFolder = typeof __DEV_ENGINE_REPOSITORY_FOLDER__ === 'undefined' ? null : __DEV_ENGINE_REPOSITORY_FOLDER__;

export function engineSetupCommand(folder: string | null, script: 'engine' | 'engine:doctor', origin: string | null = typeof window === 'undefined' ? null : window.location.origin): string {
  const quotedFolder = (folder ?? '/path/to/gimpshop-web').replace(/'/g, "'\\''");
  const page = origin === null ? null : new URL(origin);
  if (page && (!['http:', 'https:'].includes(page.protocol) || page.origin !== origin)) throw Error('Invalid editor origin.');
  const port = new URL(GENERAL_IMAGE_WORKER_ORIGIN).port;
  return `cd '${quotedFolder}' && npm run ${script}${page ? ` -- --origin '${page.origin.replace(/'/g, "'\\''")}'${port === '48732' ? '' : ` --port ${port}`}` : ''}`;
}

export const ENGINE_CONNECTION_COPY = Object.freeze({
  capacity: 'The engine has too many connections; restart it',
  replay: 'Replay engine — no real generation',
  connected: 'Image engine connected',
  working: 'Image engine working…',
  absent: 'Could not reach the image engine on this computer. Start it, then check the connection again.',
  originRefused: 'An image engine is running but refuses this page’s origin. Restart it with the command below to allow this editor address.',
  interrupted: 'The connection to the image engine was interrupted. Checking again…',
  connectionLost: 'The connection to the image engine was interrupted.',
  modelMissing: 'The engine is running but has no image model set up.',
  providerSetup: 'Sign in to a model provider in the engine, then check the connection again.',
  imageServiceOff: 'The planner is connected, but the image service is disabled. It cannot generate or fill photo content.',
  imageServiceSetup: 'To enable it, choose an image provider with --image-provider openai (with the OpenAI planner) or --image-provider gemini, and add --image-cost-micros <your per-request ceiling in micro-dollars> to the start command. One dollar is 1000000 micro-dollars. Restart the engine, then check the connection. Sending a photo still requires your choice and a spending limit in the editor.',
  checkAgain: 'Check Connection',
  showSetup: 'Set Up Image Engine…',
  setup: 'Start the optional image engine on this computer:',
  prerequisites: 'You need a running container runtime (such as Docker) and a model provider sign-in. These commands run from your GIMPshop Web repository folder.',
  repositoryLocation: repositoryFolder === null ? 'Replace /path/to/gimpshop-web with your repository folder’s location.' : null,
  command: engineSetupCommand(repositoryFolder, 'engine'),
  doctor: 'For connection or model setup problems:',
  doctorCommand: engineSetupCommand(repositoryFolder, 'engine:doctor'),
  copyDoctor: 'Copy engine doctor command',
  copy: 'Copy engine command',
  copied: 'Copied',
  copyFailed: 'Could not copy. Type the command above in a terminal on this computer.',
  connect: 'Connect to the Engine on This Computer',
  found: 'The image engine is running on this computer.',
  checking: 'Looking for the image engine…',
  estimate: (minutes: number | null, cost: number | null) => `${minutes === null ? 'Image engine connected' : `Image engine · about ${minutes <= 1 ? 'a minute' : `${minutes} minutes`}`}${cost === null ? '' : ` · about ${generalImageMoney(cost)}`}`,
  exceeds: 'This request’s estimated cost exceeds your spending limit. Change the limit in Engine Options before sending.',
});

/** The single engine state model: what the indicator says and which next step it offers. */
export type EngineConnectionState = 'checking' | 'absent' | 'origin-refused' | 'found' | 'model-missing' | 'connected' | 'working' | 'interrupted' | 'capacity' | 'replay';
export type EngineNextStep = 'connect' | 'setup' | 'check' | null;
export const REPLAY_ENGINE_WORKER_ID = 'replay-engine';

export function engineImageServiceOff(connection: EngineConnection): boolean {
  return connection.phase === 'connected' && connection.worker !== null && connection.worker.workerId !== REPLAY_ENGINE_WORKER_ID
    && connection.worker.providerReady && connection.worker.imageService === null;
}

export function engineConnectionState(connection: EngineConnection, working: boolean): EngineConnectionState {
  if (connection.phase === 'interrupted' || connection.phase === 'capacity') return connection.phase;
  if (connection.phase !== 'connected') return connection.phase;
  if (connection.worker?.workerId === REPLAY_ENGINE_WORKER_ID) return 'replay';
  if (connection.worker !== null && !connection.worker.providerReady) return 'model-missing';
  return working ? 'working' : 'connected';
}

export const ENGINE_CONNECTION_STATES: Readonly<Record<EngineConnectionState, Readonly<{ sentence: string; next: EngineNextStep; live: boolean }>>> = Object.freeze({
  checking: { sentence: ENGINE_CONNECTION_COPY.checking, next: null, live: false },
  absent: { sentence: ENGINE_CONNECTION_COPY.absent, next: 'setup', live: false },
  'origin-refused': { sentence: ENGINE_CONNECTION_COPY.originRefused, next: 'setup', live: false },
  found: { sentence: ENGINE_CONNECTION_COPY.found, next: 'connect', live: false },
  'model-missing': { sentence: ENGINE_CONNECTION_COPY.modelMissing, next: 'setup', live: false },
  connected: { sentence: ENGINE_CONNECTION_COPY.connected, next: null, live: true },
  working: { sentence: ENGINE_CONNECTION_COPY.working, next: null, live: true },
  interrupted: { sentence: ENGINE_CONNECTION_COPY.interrupted, next: 'check', live: false },
  capacity: { sentence: ENGINE_CONNECTION_COPY.capacity, next: 'check', live: false },
  replay: { sentence: ENGINE_CONNECTION_COPY.replay, next: null, live: true },
});
