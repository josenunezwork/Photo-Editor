#!/usr/bin/env node
/** Documented local production entry. No server, provider or editor state access. */
import { example } from './example.mjs';
import { prepare, run, audit } from './producer.mjs';
import { requireThat } from './core.mjs';

const usage = `Data Merge — local CSV production
  npm run data:merge -- example --font /local/font.ttf --out /new/example
  npm run data:merge -- prepare --template /example/template.json --sample /example/rows.csv --out /new/design
  npm run data:merge -- run --design /design --approve DIGEST --csv /rows.csv --out /new/run
  npm run data:merge -- audit --out /run
Inspect design/proof.png and proof.json before approving the printed digest.
Exit 0: complete; 2: held rows; 3: unfinished/interrupted; 1: refused/error.
See docs/BATCH_TOOLS.md. No network or provider calls.`;
const controller = new AbortController();
process.once('SIGINT', () => controller.abort()); process.once('SIGTERM', () => controller.abort());
try {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help') console.log(usage);
  else {
    const allowed = { example:['font','out'], prepare:['template','sample','out'], run:['design','approve','csv','out'], audit:['out'] }[command];
    requireThat(allowed, 'Unknown command; use --help');
    const options = {};
    for (let i = 0; i < args.length; i += 2) {
      const key = args[i].slice(2); requireThat(args[i].startsWith('--') && allowed.includes(key) && !(key in options) && typeof args[i + 1] === 'string', 'Unexpected, repeated or missing argument'); options[key] = args[i + 1];
    }
    requireThat(allowed.every(key => options[key]), 'Missing required argument; use --help');
    let result;
    if (command === 'example') result = await example(options.font, options.out);
    else if (command === 'prepare') result = await prepare(options.template, options.sample, options.out);
    else if (command === 'run') result = await run({ designDir:options.design, approval:options.approve, csvFile:options.csv, out:options.out, signal:controller.signal, onRow:row => console.error(`Row ${row.row} (${JSON.stringify(row.id)}): ${row.status}${row.reasons.length ? ` — ${JSON.stringify(row.reasons)}` : ''}`) });
    else result = await audit(options.out);
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.unfinished || result.failure || result.orphans?.length ? 3 : result.held ? 2 : 0;
  }
} catch (error) { console.error(`Data Merge refused: ${error.message}`); process.exitCode = 1; }
