import { generalImageMoney } from './generalImageMoney';

export const ENGINE_CONNECTION_COPY = Object.freeze({
  capacity: 'The engine has too many connections; restart it',
  replay: 'Replay engine — no real generation',
  connected: 'Image engine connected',
  working: 'Image engine working…',
  absent: 'Image engine not connected',
  showSetup: 'Set Up Image Engine…',
  setup: 'Start the optional image engine on this computer:',
  command: 'npm run engine',
  copy: 'Copy engine command',
  copied: 'Copied',
  copyFailed: 'Could not copy. Type the command above in a terminal on this computer.',
  connect: 'Connect to the Engine on This Computer',
  found: 'The image engine is running on this computer.',
  checking: 'Looking for the image engine…',
  estimate: (minutes: number | null, cost: number | null) => `${minutes === null ? 'Image engine connected' : `Image engine · about ${minutes <= 1 ? 'a minute' : `${minutes} minutes`}`}${cost === null ? '' : ` · about ${generalImageMoney(cost)}`}`,
  exceeds: 'This request’s estimated cost exceeds your spending limit. Change the limit in Engine Options before sending.',
});
