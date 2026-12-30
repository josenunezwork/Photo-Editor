// Usage: npx vite-node scripts/engine-eval/replayPaidCarrierCassette.ts [--json] [--fail-on-change] <call dir | paid-responses dir>...
import { main } from './replayPaidCarrierCassetteCore';

process.exitCode = await main();
