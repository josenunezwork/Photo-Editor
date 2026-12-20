import { main } from './automationAgentKit/preflight';

process.exitCode = main(process.cwd(), process.argv.slice(2));
