import { main } from './core/main';

process.exitCode = await main(process.argv.slice(2));
