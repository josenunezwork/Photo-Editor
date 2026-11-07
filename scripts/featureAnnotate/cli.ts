import { prepare, collect, verify } from './workflow';
import { demand, json } from '../productFeatures/contract';
export const HELP = `npm run studio:annotate -- prepare --photos DIR --rows CSV --font FONT --font-license TEXT --designer NAME --out NEW_DIR
npm run studio:annotate -- collect --proof DIR --draft JSON --out NEW_DIR
npm run studio:annotate -- verify --proof DIR
Local Node 24 only. New private output directories outside Git; existing parents required.
CSV: id,photo,title,feature1,feature2 (1–8 rows). Hashes calculated automatically.
No providers, output selection, producer approval or publication. See docs/FEATURE_ANNOTATION.md.`;
async function main(args: string[]) {
  demand(Number(process.versions.node.split('.')[0]) === 24, 'studio:annotate requires Node 24');
  if (!args.length || (args.length === 1 && args[0] === '--help')) { console.log(HELP); return; }
  const command = args.shift(), allowed: Record<string, string[]> = {
    prepare: ['photos', 'rows', 'font', 'font-license', 'designer', 'out'], collect: ['proof', 'draft', 'out'], verify: ['proof'],
  };
  demand(command && Object.hasOwn(allowed, command), 'unknown command'); const options = new Map<string, string>();
  while (args.length) {
    const flag = args.shift()!, key = flag.slice(2), value = args.shift();
    demand(flag.startsWith('--') && allowed[command]!.includes(key) && !options.has(key), 'unknown or duplicate option');
    demand(value && !value.startsWith('--'), 'option value required'); options.set(key, value);
  }
  const get = (key: string) => { const v = options.get(key); demand(v, `--${key} required`); return v; };
  for (const key of allowed[command]!) get(key);
  let stopped = false; const stop = () => { stopped = true; }, check = () => { demand(!stopped, 'interrupted; use a new output directory'); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  try {
    const result = command === 'prepare' ? await prepare({ photos: get('photos'), rows: get('rows'), font: get('font'), fontLicense: get('font-license'), designer: get('designer') }, get('out'), check)
      : command === 'collect' ? await collect(get('proof'), get('draft'), get('out'), check) : await verify(get('proof'), check);
    console.log(json(result));
  } finally { process.off('SIGINT', stop); process.off('SIGTERM', stop); }
}
main(process.argv.slice(2)).catch((e: unknown) => { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1; });
