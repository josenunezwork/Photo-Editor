import { args } from './args';
import { category } from './contract';
import { COPY } from './copy';
import { normalize, verify } from './main';

try {
  if (process.argv[2]?.startsWith('appearance-')) {
    const { appearanceCommand } = await import('./appearanceArgs');
    console.log(JSON.stringify(await appearanceCommand(process.argv.slice(2))));
  } else {
  const command = args(process.argv.slice(2));
  if ('help' in command) console.log(COPY.usage);
  else {
    const report = 'verify' in command ? await verify(command.verify) : await normalize(command.run);
    console.log(JSON.stringify({ status: report.status, delivered: report.delivered, held: report.held, skipped: report.skipped,
      newlyAdmitted: report.newlyAdmitted, alreadyEligible: report.alreadyEligible, verified: 'verify' in command, providerCalls: 0 }));
  }
  }
} catch (error) { console.error(COPY.refused + category(error)); process.exitCode = 1; }
