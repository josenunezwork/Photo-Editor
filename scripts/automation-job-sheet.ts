import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

import {
  automationJobSheetExample,
  automationJobSheetFromUnknown,
  automationJobSheetReadme,
  automationJobSheetRun,
  type AutomationJobSheet,
} from '../src/lib/automation/recipe/jobSheets';

interface ParsedArgs {
  configPath?: string;
  example: boolean;
  help: boolean;
  outDir?: string;
}

function usage(): string {
  return [
    'Usage:',
    '  npm run automation:job-sheet -- --example',
    '  npm run automation:job-sheet -- --config ./automation-job-sheet.json',
    '  npm run automation:job-sheet -- --config ./automation-job-sheet.json --out-dir ./automation-handoff-queue',
    '',
    'The job sheet emits one validated automation bundle folder per job.',
    'Each bundle contains README.md, agent-command.json, handoff.md, handoff.json, and validation.json.',
  ].join('\n');
}

function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = { example: false, help: false };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--example') {
      parsed.example = true;
    } else if (arg === '--config') {
      parsed.configPath = argv[index + 1];
      index += 1;
    } else if (arg === '--out-dir') {
      parsed.outDir = argv[index + 1];
      index += 1;
    } else {
      throw new Error('Unknown argument: ' + arg);
    }
  }

  return parsed;
}

function readJobSheet(path: string | undefined): AutomationJobSheet {
  if (!path) {
    throw new Error('Provide --config or use --example.\n' + usage());
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(readFileSync(resolve(process.cwd(), path), 'utf8'));
  } catch (error) {
    throw new Error(error instanceof Error ? 'Automation job sheet could not be read: ' + error.message : 'Automation job sheet could not be read.');
  }

  const result = automationJobSheetFromUnknown(parsed);

  if (!result.sheet) {
    throw new Error('Automation job sheet is invalid:\n' + result.errors.join('\n'));
  }

  return result.sheet;
}

function resolveInside(root: string, child: string): string {
  const resolved = resolve(root, child);
  const relativePath = relative(root, resolved);

  if (relativePath.startsWith('..') || relativePath.includes('..' + sep) || relativePath === '..') {
    throw new Error('Refusing to write outside output directory: ' + child);
  }

  return resolved;
}

function writeText(path: string, text: string): void {
  writeFileSync(path, text + (text.endsWith('\n') ? '' : '\n'), 'utf8');
}

function writeJobSheet(sheet: AutomationJobSheet, outDir: string | undefined): void {
  const run = automationJobSheetRun(sheet);

  if (!run.ok) {
    throw new Error('Automation job sheet could not be built:\n' + run.errors.join('\n'));
  }

  const root = resolve(process.cwd(), outDir ?? sheet.outputDir ?? './automation-handoff-queue');

  mkdirSync(root, { recursive: true });
  run.bundles.forEach((bundleResult) => {
    const bundleRoot = resolveInside(root, bundleResult.bundleDir);

    mkdirSync(bundleRoot, { recursive: true });
    bundleResult.bundle.files.forEach((file) => {
      writeText(resolveInside(bundleRoot, file.path), file.content);
    });
  });

  writeText(resolveInside(root, 'README.md'), automationJobSheetReadme(sheet, run));
  writeText(resolveInside(root, 'job-sheet-summary.json'), JSON.stringify(run.manifest, null, 2));

  console.log(JSON.stringify({
    bundles: run.manifest.jobs.map((job) => job.bundleDir),
    directory: root,
    jobCount: run.manifest.jobCount,
    ok: true,
  }, null, 2));
}

try {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log(usage());
  } else if (args.example) {
    console.log(JSON.stringify(automationJobSheetExample(), null, 2));
  } else {
    writeJobSheet(readJobSheet(args.configPath), args.outDir);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Automation job sheet command failed.');
  process.exitCode = 1;
}
