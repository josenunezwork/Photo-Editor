// Landing step for the saved-Look digest: `vite-node scripts/methodLocalDigest/cli.ts --settle` on the merged tree.
// `--check` reports without writing. Exit 1 means the landing must stop (see settleImplementationDigest).
import { LOCAL_METHOD_IMPLEMENTATION_FILES } from '@/lib/automation/generalImage/methodLocalCatalog';
import { settleImplementationDigest } from './methodLocalDigest';

const USAGE = `usage: vite-node scripts/methodLocalDigest/cli.ts --check | --settle

  A lane that changes a file the saved-Look digest covers writes one declaration, no hashes:
    scripts/methodLocalDigest/entries/declare/<lane>.json
    { "lane": "<lane>", "files": ["src/..."], "kind": "equivalent" | "identity-change", "reason": "<evidence>" }
  --check   report what landing would do; exit 1 if it would refuse
  --settle  on the merged tree: accept equivalent bytes or bump the digest, then delete the declarations`;

const write = process.argv.includes('--settle');
if (!write && !process.argv.includes('--check')) {
  console.error(USAGE);
  process.exit(2);
}
const result = await settleImplementationDigest(process.cwd(), LOCAL_METHOD_IMPLEMENTATION_FILES, { write });
if (result.status === 'refused') {
  console.error(`method-local digest: REFUSED: ${result.reason}`);
  process.exit(1);
}
const verb = write ? 'settled' : 'would settle';
console.log(result.status === 'unchanged' ? `method-local digest: unchanged ${result.digest}`
  : result.status === 'accepted'
    ? `method-local digest: ${verb} equivalent ${result.digest} (${result.files.length} file(s); declared by ${result.lanes.join(', ') || 'legacy entries'})`
    : `method-local digest: ${verb} ${result.previous} -> ${result.digest} (declared by ${result.lanes.join(', ')})`);
