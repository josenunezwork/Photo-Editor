import { COPY } from './copy';
import { demand } from './contract';
import { createChanges, verifyChanges } from './workflow';

export async function main(args: readonly string[]): Promise<number> {
  try {
    if (args.length === 1 && args[0] === '--help') { console.log(COPY.usage); return 0; }
    const values = new Map<string, string>(); let verify = false;
    for (let index = 0; index < args.length; index++) {
      const key = args[index];
      if (key === '--verify') { demand(!verify, 'duplicate-verify'); verify = true; continue; }
      demand(['--previous', '--current', '--out'].includes(key) && !values.has(key), 'unknown-or-duplicate-option');
      const value = args[++index];
      demand(value && !value.startsWith('--'), 'missing-option-value'); values.set(key, value);
    }
    demand(values.has('--out') && (verify ? values.size === 1 : values.size === 3), 'invalid-options');
    const report = verify ? await verifyChanges(values.get('--out')!) : await createChanges({ previous: values.get('--previous')!, current: values.get('--current')!, out: values.get('--out')! });
    console.log(verify ? COPY.verified : COPY.created);
    console.log(JSON.stringify({ included: report.included.length, removals: report.removals.length, noOp: report.noOp }));
    return 0;
  } catch (error) {
    console.error(COPY.failed, error instanceof Error ? error.message : 'unknown-error');
    return 1;
  }
}
