import { parseRow, parsePolicy, exactKeys, need, LIMIT } from './contract';
import { runRow, measures } from './row';
process.once('message', async (value: unknown) => {
  try {
    exactKeys(value, ['row', 'folder', 'mode', 'policy']);
    need(typeof value.folder === 'string' && (value.mode === 'prepare' || value.mode === 'verify'), 'worker-protocol');
    const result = await runRow(parseRow(value.row), value.folder, value.mode, parsePolicy(value.policy)), response = JSON.stringify({ result, measures, peakRssBytes: process.resourceUsage().maxRSS * 1024 });
    need(Buffer.byteLength(response) <= LIMIT.response, 'worker-response-limit');
    process.send?.(response, () => process.exit(0));
  } catch (error) {
    process.send?.(JSON.stringify({ error: error instanceof Error ? error.message.slice(0, 1000) : 'worker-failed' }), () => process.exit(1));
  }
});
