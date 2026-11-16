import { generalImageMoney } from './generalImageMoney';

const repositoryFolder = typeof __DEV_ENGINE_REPOSITORY_FOLDER__ === 'undefined' ? null : __DEV_ENGINE_REPOSITORY_FOLDER__;

export function engineSetupCommand(folder: string | null, script: 'engine' | 'engine:doctor'): string {
  const quotedFolder = (folder ?? '/path/to/gimpshop-web').replace(/'/g, "'\\''");
  return `cd '${quotedFolder}' && npm run ${script}`;
}

export const ENGINE_CONNECTION_COPY = Object.freeze({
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
