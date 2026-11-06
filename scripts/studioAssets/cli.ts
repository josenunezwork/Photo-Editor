import { reason } from '../graphicsPack/contract';
import { args } from './args';
import { COPY } from './copy';
import { runAssets, verifyAssets } from './main';

try {
  const command = args(process.argv.slice(2));
  if ('help' in command) console.log(COPY.usage);
  else {
    const report = 'verify' in command ? await verifyAssets(command.verify) : await runAssets(command.run);
    console.log(JSON.stringify({ status: report.status, delivered: report.delivered, held: report.held, skipped: report.skipped,
      verified: 'verify' in command, providerCalls: 0, providerSpend: 0 }));
  }
} catch (error) { console.error('Studio assets refused: ' + reason(error)); process.exitCode = 1; }
