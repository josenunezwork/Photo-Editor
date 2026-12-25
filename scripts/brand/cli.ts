// npm run brand                     the name and the logo of src/lib/brand.ts and brandDrawing.ts, everywhere they are copied to
// npm run brand -- --words          the name only; the icons stay
// npm run brand -- --check          changes nothing; exit 1 when a copied name is stale
// npm run brand -- --docs "Old Name" "Old short name" [--write]     README and help pages; without --write it lists the places
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renameDocs } from './docs';
import { withInlineIcon, writeIcons } from './icons';
import { brandedFiles } from './words';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const flags = new Set(args.filter(arg => arg.startsWith('--')));
const names = args.filter(arg => !arg.startsWith('--'));
const read = (file: string) => readFileSync(join(root, file), 'utf8');

const unknown = [...flags].filter(flag => !['--words', '--check', '--docs', '--write'].includes(flag));
if (unknown.length || (flags.has('--docs') ? names.length !== 2 : names.length > 0)) {
  throw new Error('Usage: npm run brand -- [--words | --check | --docs "Old Name" "Old short name" [--write]]');
}

if (flags.has('--docs')) {
  const places = renameDocs(root, { name: names[0]!, short: names[1]! }, flags.has('--write'));
  console.log(`${places.toString()} lines ${flags.has('--write') ? 'renamed' : 'would change; add --write to change them'}.`);
} else {
  const { files, stale } = brandedFiles(read);
  if (flags.has('--check')) {
    for (const line of stale) console.error(line);
    if (stale.length) { console.error('Fix: npm run brand -- --words'); process.exit(1); }
    console.log('The name is the same everywhere.');
  } else {
    for (const [file, text] of files) if (text !== read(file)) writeFileSync(join(root, file), text);
    for (const line of stale) console.log(line.replace(', should say', ', now says'));
    if (!flags.has('--words')) {
      for (const file of await writeIcons(root)) console.log(`${file}: drawn`);
      writeFileSync(join(root, 'index.html'), withInlineIcon(read('index.html')));
    }
    // Draws public/og-image.jpg from the svg, which shows the name, the logo and a picture of the README.
    if (stale.length || !flags.has('--words')) await import('../render-og-image');
  }
}
