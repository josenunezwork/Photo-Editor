import { main } from './run/readCli';

process.exitCode = await main(process.argv.slice(2));
