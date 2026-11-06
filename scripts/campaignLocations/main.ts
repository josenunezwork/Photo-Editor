import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { localPath } from '../graphicsIntake/paths';
import { spawn } from 'node:child_process';
import { prepare, review, publish, verify, selectedProof } from './workflow';
import { requireThat } from './contract';

export const HELP = `Campaign Locations (local full packets)
  prepare --release RELEASE --release-approve RELEASE_SHA256 --map MAP.csv --out NEW_PLAN
  review --plan PLAN
  publish --plan PLAN --approve MAPPING_SHA256 --out NEW_DELIVERY
  verify --out DELIVERY --approve MAPPING_SHA256
  open --out DELIVERY --approve MAPPING_SHA256 --location STORE [--launch]

Review the private preview before using its mapping digest with publish.
The release pin approves existing artwork; the mapping pin approves exact routing and packet contents.
Verify requires the separately retained mapping pin. Share only a selected location's client.zip.
All output folders must be new, outside Git and source roots. No network, rendering, or recipient lookup.
`;
export async function main(args: string[]): Promise<unknown> {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return HELP;
  const [command, ...rest] = args;
  const grammar: Record<string, string[]> = { prepare: ['release', 'release-approve', 'map', 'out'], review: ['plan'],
    publish: ['plan', 'approve', 'out'], verify: ['out', 'approve'], open: ['out', 'approve', 'location'] };
  requireThat(command && Object.hasOwn(grammar, command), 'unknown-command-use-help');
  const fields = grammar[command]!, values = new Map<string, string>(); let launch = false;
  for (let index = 0; index < rest.length; index++) {
    const token = rest[index]!;
    if (token === '--launch') { requireThat(command === 'open' && !launch, 'unexpected-or-duplicate-launch'); launch = true; continue; }
    requireThat(token.startsWith('--') && fields.includes(token.slice(2)) && !values.has(token.slice(2)), 'unknown-or-duplicate-option');
    const value = rest[++index]; requireThat(value && !value.startsWith('--'), 'missing-or-empty-option'); values.set(token.slice(2), value);
  }
  requireThat(fields.every(field => values.has(field)), 'missing-required-option');
  const get = (name: string): string => values.get(name)!;
  if (command === 'open') {
    const result = await selectedProof(get('out'), get('approve'), get('location'));
    if (launch) {
      requireThat(process.platform === 'darwin' || process.platform === 'linux', 'open-proof-uri-manually-on-this-platform');
      await new Promise<void>((resolve, reject) => {
        const child = spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [result.proof], { stdio: 'ignore', shell: false });
        child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error('local-proof-opener-failed')));
      });
    }
    return result;
  }
  const result = command === 'prepare' ? await prepare(get('release'), get('release-approve'), get('map'), get('out'))
    : command === 'review' ? await review(get('plan')) : command === 'publish' ? await publish(get('plan'), get('approve'), get('out'))
      : await verify(get('out'), get('approve'));
  return { kind: command, mappingApproval: result.approval, releaseApproval: result.plan.inputs.releaseApproval,
    totals: result.plan.totals, ...(command === 'prepare' || command === 'review' ? { privatePreview: pathToFileURL(join(localPath(get(command === 'prepare' ? 'out' : 'plan')), 'preview.html')).href, humanApprovalAttested: false } : {}),
    rerenders: 0, productionProviderCost: 0 };
}
