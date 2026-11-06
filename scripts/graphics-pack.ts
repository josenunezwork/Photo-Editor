import { main } from './graphicsPack/cli';

process.exitCode = await main(process.argv.slice(2));
