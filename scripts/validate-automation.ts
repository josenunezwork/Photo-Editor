import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  validateAutomationBriefText,
  validateAutomationCommandText,
  validateAutomationJobSheetText,
  validateAutomationManifestContract,
  validateAutomationRecipeText,
  type AutomationValidationReport,
} from '../src/lib/automation/recipe/validation';

interface ParsedArgs {
  briefPath?: string;
  commandPath?: string;
  help: boolean;
  jobSheetPath?: string;
  manifest: boolean;
  recipePath?: string;
}

function usage(): string {
  return [
    'Usage:',
    '  npm run automation:validate -- --manifest',
    '  npm run automation:validate -- --recipe path/to/recipe.json',
    '  npm run automation:validate -- --command path/to/agent-command.json',
    '  npm run automation:validate -- --job-sheet path/to/automation-job-sheet.json',
    '  npm run automation:validate -- --brief path/to/creative-brief.json',
    '',
    'Prints a JSON validation report and exits with code 1 when invalid.',
  ].join('\n');
}

function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = { help: false, manifest: false };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--manifest') {
      parsed.manifest = true;
    } else if (arg === '--recipe') {
      parsed.recipePath = argv[index + 1];
      index += 1;
    } else if (arg === '--brief') {
      parsed.briefPath = argv[index + 1];
      index += 1;
    } else if (arg === '--command') {
      parsed.commandPath = argv[index + 1];
      index += 1;
    } else if (arg === '--job-sheet') {
      parsed.jobSheetPath = argv[index + 1];
      index += 1;
    } else {
      throw new Error('Unknown argument: ' + arg);
    }
  }

  return parsed;
}

function readTextFile(path: string | undefined, label: string): string {
  if (!path) {
    throw new Error(label + ' path is required.');
  }

  return readFileSync(resolve(process.cwd(), path), 'utf8');
}

function run(): AutomationValidationReport {
  const args = parseArgs(process.argv.slice(2));
  const modeCount = [args.manifest, Boolean(args.recipePath), Boolean(args.commandPath), Boolean(args.jobSheetPath), Boolean(args.briefPath)].filter(Boolean).length;

  if (args.help) {
    return { errors: [], ok: true, summary: usage() };
  }

  if (modeCount !== 1) {
    throw new Error('Choose exactly one validation mode.\n' + usage());
  }

  if (args.manifest) {
    return validateAutomationManifestContract();
  }

  if (args.recipePath) {
    return validateAutomationRecipeText(readTextFile(args.recipePath, 'Recipe'));
  }

  if (args.briefPath) {
    return validateAutomationBriefText(readTextFile(args.briefPath, 'Creative brief'));
  }

  if (args.jobSheetPath) {
    return validateAutomationJobSheetText(readTextFile(args.jobSheetPath, 'Job sheet'));
  }

  return validateAutomationCommandText(readTextFile(args.commandPath, 'Command'));
}

try {
  const report = run();

  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Automation validation failed.');
  process.exitCode = 1;
}
