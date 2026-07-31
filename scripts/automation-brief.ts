import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

import {
  automationCreativeBriefExample,
  automationCreativeBriefFromUnknown,
  automationJobSheetFromCreativeBrief,
  type AutomationCreativeBrief,
} from '../src/lib/automation/recipe/briefs';
import { automationJobSheetReadme, automationJobSheetRun } from '../src/lib/automation/recipe/jobSheets';

interface ParsedArgs {
  bundleDir?: string;
  configPath?: string;
  example: boolean;
  help: boolean;
  outPath?: string;
}

function usage(): string {
  return [
    'Usage:',
    '  npm run automation:brief -- --example',
    '  npm run automation:brief -- --config ./creative-brief.json',
    '  npm run automation:brief -- --config ./creative-brief.json --out ./automation-job-sheet.json',
    '  npm run automation:brief -- --config ./creative-brief.json --bundle-dir ./automation-handoff-queue',
    '',
    'Plans a compact creative brief into the existing automation job-sheet format.',
    'Use --bundle-dir to emit the full validated handoff queue in one step.',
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
    } else if (arg === '--out') {
      parsed.outPath = argv[index + 1];
      index += 1;
    } else if (arg === '--bundle-dir') {
      parsed.bundleDir = argv[index + 1];
      index += 1;
    } else {
      throw new Error('Unknown argument: ' + arg);
    }
  }

  return parsed;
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
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text + (text.endsWith('\n') ? '' : '\n'), 'utf8');
}

function readBrief(path: string | undefined): AutomationCreativeBrief {
  if (!path) {
    throw new Error('Provide --config or use --example.\n' + usage());
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(readFileSync(resolve(process.cwd(), path), 'utf8'));
  } catch (error) {
    throw new Error(error instanceof Error ? 'Creative brief could not be read: ' + error.message : 'Creative brief could not be read.');
  }

  const result = automationCreativeBriefFromUnknown(parsed);

  if (!result.brief) {
    throw new Error('Creative brief is invalid:\n' + result.errors.join('\n'));
  }

  return result.brief;
}

function writeJobSheet(text: string, outPath: string | undefined): void {
  if (!outPath) {
    console.log(text);
    return;
  }

  const resolved = resolve(process.cwd(), outPath);

  writeText(resolved, text);
  console.log('Wrote ' + resolved);
}

function writeBundles(brief: AutomationCreativeBrief, bundleDir: string): void {
  const plan = automationJobSheetFromCreativeBrief(brief);
  const sheet = {
    ...plan.sheet,
    outputDir: bundleDir,
  };
  const run = automationJobSheetRun(sheet);

  if (!run.ok) {
    throw new Error('Creative brief could not emit bundles:\n' + run.errors.join('\n'));
  }

  const root = resolve(process.cwd(), bundleDir);

  mkdirSync(root, { recursive: true });
  run.bundles.forEach((bundleResult) => {
    const bundleRoot = resolveInside(root, bundleResult.bundleDir);

    mkdirSync(bundleRoot, { recursive: true });
    bundleResult.bundle.files.forEach((file) => {
      writeText(resolveInside(bundleRoot, file.path), file.content);
    });
  });
  writeText(resolveInside(root, 'README.md'), automationJobSheetReadme(sheet, run));
  writeText(resolveInside(root, 'automation-job-sheet.json'), JSON.stringify(sheet, null, 2));
  writeText(resolveInside(root, 'creative-brief.json'), JSON.stringify(brief, null, 2));
  writeText(resolveInside(root, 'creative-brief-plan.json'), JSON.stringify(plan, null, 2));
  writeText(resolveInside(root, 'job-sheet-summary.json'), JSON.stringify(run.manifest, null, 2));

  console.log(JSON.stringify({
    bundles: run.manifest.jobs.map((job) => job.bundleDir),
    directory: root,
    jobCount: run.manifest.jobCount,
    ok: true,
    warnings: plan.warnings,
  }, null, 2));
}

try {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log(usage());
  } else if (args.example) {
    console.log(JSON.stringify(automationCreativeBriefExample(), null, 2));
  } else {
    const brief = readBrief(args.configPath);
    const plan = automationJobSheetFromCreativeBrief(brief);

    if (args.bundleDir) {
      writeBundles(brief, args.bundleDir);
    } else {
      writeJobSheet(JSON.stringify(plan.sheet, null, 2), args.outPath);
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Automation brief command failed.');
  process.exitCode = 1;
}
