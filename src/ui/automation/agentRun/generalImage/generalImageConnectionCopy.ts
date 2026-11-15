import { generalImageMoney } from './generalImageMoney';

export const ENGINE_CONNECTION_COPY = Object.freeze({
  connected: 'Image engine connected',
  working: 'Image engine working…',
  absent: 'For scene changes and object removal, start the optional image engine on this computer:',
  command: 'npm run engine',
  copy: 'Copy engine command',
  copied: 'Copied',
  copyFailed: 'Could not copy. Type the command above in a terminal on this computer.',
  connect: 'Connect to the Engine on This Computer',
  found: 'The image engine is running on this computer.',
  checking: 'Looking for the image engine…',
  estimate: (minutes: number | null, cost: number | null) => `Image engine · about ${minutes === null || minutes <= 1 ? 'a minute' : `${minutes} minutes`}${cost === null ? '' : ` · about ${generalImageMoney(cost)}`}`,
  exceeds: 'This request’s estimated cost exceeds your spending limit. Change the limit in Engine Options before sending.',
});
