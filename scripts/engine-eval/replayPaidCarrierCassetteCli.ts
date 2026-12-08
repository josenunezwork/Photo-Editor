// Command-line entry for the $0 paid carrier cassette replay; the logic and its usage line live in replayPaidCarrierCassette.ts.
// Usage: npx vite-node scripts/engine-eval/replayPaidCarrierCassetteCli.ts [--json] [--fail-on-change] <call dir | paid-responses dir>...
import { main } from './replayPaidCarrierCassette';

process.exitCode = await main();
