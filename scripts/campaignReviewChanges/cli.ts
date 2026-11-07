import { main } from './workflow';
process.exitCode = await main(process.argv.slice(2));
