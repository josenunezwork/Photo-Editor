import type { EngineConnection } from './generalImageConnection';
import { generalImageMoney } from './generalImageMoney';

const repositoryFolder = typeof __DEV_ENGINE_REPOSITORY_FOLDER__ === 'undefined' ? null : __DEV_ENGINE_REPOSITORY_FOLDER__;

export function engineSetupCommand(folder: string | null, script: 'engine' | 'engine:doctor'): string {
  const quotedFolder = (folder ?? '/path/to/gimpshop-web').replace(/'/g, "'\\''");
  return `cd '${quotedFolder}' && npm run ${script}`;
}

export const ENGINE_CONNECTION_COPY = Object.freeze({
  capacity: 'The engine has too many connections; restart it',
  replay: 'Replay engine — no real generation',
  connected: 'Image engine connected',
  working: 'Image engine working…',
  absent: 'The image engine is not running on this computer.',
  interrupted: 'The connection to the image engine was interrupted. Checking again…',
  modelMissing: 'The engine is running but has no image model set up.',
  providerSetup: 'Sign in to a model provider in the engine, then check the connection again.',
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
export type EngineConnectionState = 'checking' | 'absent' | 'found' | 'model-missing' | 'connected' | 'working' | 'interrupted' | 'capacity' | 'replay';
export type EngineNextStep = 'connect' | 'setup' | 'check' | null;
export const REPLAY_ENGINE_WORKER_ID = 'replay-engine';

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
  found: { sentence: ENGINE_CONNECTION_COPY.found, next: 'connect', live: false },
  'model-missing': { sentence: ENGINE_CONNECTION_COPY.modelMissing, next: 'setup', live: false },
  connected: { sentence: ENGINE_CONNECTION_COPY.connected, next: null, live: true },
  working: { sentence: ENGINE_CONNECTION_COPY.working, next: null, live: true },
  interrupted: { sentence: ENGINE_CONNECTION_COPY.interrupted, next: 'check', live: false },
  capacity: { sentence: ENGINE_CONNECTION_COPY.capacity, next: 'check', live: false },
  replay: { sentence: ENGINE_CONNECTION_COPY.replay, next: null, live: true },
});
