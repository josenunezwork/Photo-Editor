import { reason } from '../graphicsPack/contract';
import { HELP, catalogSummary, plannedSummary, summary, withheldSummary } from './copy';
import { prepare, type Options } from './prepare';

export function parseArgs(args: string[]): Options {
  const [mode, root, ...rest] = args;
  if ((mode !== 'folder' && mode !== 'batch' && mode !== 'catalog') || !root || root.startsWith('--')) throw new Error('use folder ROOT, batch ROOT or catalog RUN; see --help');
  const options: Options = { mode, root, out: '', sizes: [], approvedSrgbWhite: false, allowHeld: false };
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    if (flag === '--approved-srgb-white' && !options.approvedSrgbWhite) options.approvedSrgbWhite = true;
    else if (flag === '--allow-held' && !options.allowHeld) options.allowHeld = true;
    else if ((flag === '--size' || (flag === '--out' && !options.out)) && rest[i + 1] && !rest[i + 1]!.startsWith('--')) {
      const value = rest[++i]!;
      if (flag === '--size') options.sizes.push(value); else options.out = value;
    } else throw new Error('unknown, repeated or missing argument: ' + flag);
  }
  if (!options.out || !options.sizes.length) throw new Error('--out and at least one --size are required');
  return options;
}

export async function main(args: string[], log: (text: string) => void = console.log): Promise<number> {
  if (!args.length || (args.length === 1 && args[0] === '--help')) { log(HELP); return 0; }
  try {
    const result = await prepare(parseArgs(args));
    if (result.catalog) log(`${catalogSummary(result.catalog.completed, result.catalog.held)}\nCatalog approval: ${result.catalog.approval}`);
    log(`${plannedSummary(result.planned, result.eligible, result.predictedWithheld)}\n${result.withheld.map(withheldSummary).join('\n')}${result.withheld.length ? '\n' : ''}${result.csv ? summary(result.csv.completed, result.csv.held, result.csv.unfinished) + '\n' : ''}Review: ${result.out}/review.txt\nManifest: ${result.out}/manifest.json\nManifest SHA-256: ${result.manifestSha256}`);
    return result.held || result.predictedWithheld ? 2 : 0;
  } catch (error) { log('Graphics preparation refused: ' + reason(error)); return 1; }
}
