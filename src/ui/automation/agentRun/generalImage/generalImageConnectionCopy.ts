export const ENGINE_CONNECTION_COPY = Object.freeze({
  connected: 'Image engine connected',
  working: 'Image engine working…',
  absent: 'The image engine is not running. Start it on this computer:',
  command: 'npm run engine',
  copy: 'Copy engine command',
  copied: 'Copied',
  connect: 'Connect to the Engine on This Computer',
  found: 'The image engine is running on this computer.',
  checking: 'Looking for the image engine…',
  estimate: (minutes: number | null, cost: number | null) => `Image engine · about ${minutes === null || minutes <= 1 ? 'a minute' : `${minutes} minutes`}${cost === null ? '' : ` · about ${new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cost / 1_000_000)}`}`,
  exceeds: 'This request’s estimated cost exceeds your spending limit. Change the limit in Engine Options before sending.',
});
