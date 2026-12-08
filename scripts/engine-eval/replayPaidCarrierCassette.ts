// Command-line entry for the $0 paid carrier cassette replay; the logic lives in replayPaidCarrierCassetteCore.ts, which importers use.
// Usage: npx vite-node scripts/engine-eval/replayPaidCarrierCassette.ts [--json] [--fail-on-change] <call dir | paid-responses dir>...
import { main } from './replayPaidCarrierCassetteCore';

process.exitCode = await main();
