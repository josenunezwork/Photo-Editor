// Landing step for the saved-Look digest: `vite-node scripts/methodLocalDigest/cli.ts --settle` on the merged tree.
// `--check` reports without writing. Exit 1 means the landing must stop (see settleImplementationDigest).
import { LOCAL_METHOD_IMPLEMENTATION_FILES } from '../../src/lib/automation/generalImage/methodLocalCatalog';
import { settleImplementationDigest } from './methodLocalDigest';

const write = process.argv.includes('--settle');
if (!write && !process.argv.includes('--check')) {
  console.error('usage: vite-node scripts/methodLocalDigest/cli.ts --check | --settle');
  process.exit(2);
}
const result = await settleImplementationDigest(process.cwd(), LOCAL_METHOD_IMPLEMENTATION_FILES, { write });
if (result.status === 'refused') {
  console.error(`method-local digest: REFUSED: ${result.reason}`);
  process.exit(1);
}
console.log(result.status === 'unchanged'
  ? `method-local digest: unchanged ${result.digest}`
  : `method-local digest: ${write ? 'settled' : 'would settle'} ${result.previous} -> ${result.digest} (declared by ${result.lanes.join(', ')})`);
