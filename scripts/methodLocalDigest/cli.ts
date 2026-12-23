// Landing step for the saved-Look fingerprints: `vite-node scripts/methodLocalDigest/cli.ts --settle` on the merged tree.
// `--check` reports without writing. Exit 1 means the landing must stop (see settleImplementationDigest).
import { LOCAL_METHOD_IMPLEMENTATION_FILES } from '@/lib/automation/generalImage/methodLocalCatalog';
import { readBaseFingerprintTexts, settleImplementationDigest } from './methodLocalDigest';

const USAGE = `usage: vite-node scripts/methodLocalDigest/cli.ts --check | --settle

  A lane that changes a file the saved-Look fingerprints cover writes one declaration, no hashes:
    scripts/methodLocalDigest/entries/declare/<lane>.json
    { "lane": "<lane>", "files": ["src/..."], "kind": "equivalent" | "identity-change", "reason": "<evidence>" }
  --check   report what landing would do; exit 1 if it would refuse
  --settle  on the merged tree: fingerprint the merged bytes, delete the declarations, write a receipt
  fingerprints.json and fingerprints-receipt.json are written only by --settle; a lane that edits them is refused`;

const write = process.argv.includes('--settle');
if (!write && !process.argv.includes('--check')) {
  console.error(USAGE);
  process.exit(2);
}
const result = await settleImplementationDigest(process.cwd(), LOCAL_METHOD_IMPLEMENTATION_FILES, { write, bases: readBaseFingerprintTexts(process.cwd()) });
if (result.status === 'refused') {
  console.error(`method-local digest: REFUSED: ${result.reason}`);
  process.exit(1);
}
const verb = write ? 'settled' : 'would settle';
console.log(result.status === 'unchanged' ? 'method-local digest: unchanged'
  : `method-local digest: ${verb} ${result.files.length} file(s), ${result.movedParts.length ? `moving ${result.movedParts.join(', ')}` : 'no fingerprint moves'}`
    + ` (declared by ${result.lanes.join(', ') || 'content accepted before'})`);
