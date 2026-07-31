import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import {
  automationToolCallExample,
  automationToolCallIndex,
  automationToolCallTextToAgentCommand,
  type AutomationToolCallAdapterResult,
} from '../src/lib/automation/recipe/toolCalls';

interface ParsedArgs {
  callPath?: string;
  example: boolean;
  help: boolean;
  index: boolean;
  outPath?: string;
}

function usage(): string {
  return [
    'Usage:',
    '  npm run automation:tool-call -- --example',
    '  npm run automation:tool-call -- --index',
    '  npm run automation:tool-call -- --call ./tool-call.json',
    '  npm run automation:tool-call -- --call ./tool-call.json --out ./agent-command.json',
    '',
    'Converts LLM tool-call JSON such as { "name": "gimpshop.plan_creative_brief", "arguments": { ... } }',
    'or OpenAI-style { "function": { "name": "...", "arguments": "{...}" } } into visible Agent Command JSON.',
  ].join('\n');
}

function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = { example: false, help: false, index: false };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--example') {
      parsed.example = true;
    } else if (arg === '--index') {
      parsed.index = true;
    } else if (arg === '--call') {
      parsed.callPath = argv[index + 1];
      index += 1;
    } else if (arg === '--out') {
      parsed.outPath = argv[index + 1];
      index += 1;
    } else {
      throw new Error('Unknown argument: ' + arg);
    }
  }

  return parsed;
}

function readCall(path: string | undefined): string {
  if (!path) {
    throw new Error('Tool-call path is required.');
  }

  return readFileSync(resolve(process.cwd(), path), 'utf8');
}

function writeCommand(result: AutomationToolCallAdapterResult, outPath: string | undefined): void {
  if (!outPath) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const resolvedPath = resolve(process.cwd(), outPath);

  mkdirSync(dirname(resolvedPath), { recursive: true });
  writeFileSync(resolvedPath, result.agentCommandJson + '\n', 'utf8');
  console.log(JSON.stringify({
    command: result.agentCommand.command,
    ok: result.validation.ok,
    outPath: resolvedPath,
    validation: result.validation,
  }, null, 2));
}

function run(): { exitCode: number } {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log(usage());
    return { exitCode: 0 };
  }

  const modeCount = [args.example, args.index, Boolean(args.callPath)].filter(Boolean).length;

  if (modeCount !== 1) {
    throw new Error('Choose exactly one mode.\n' + usage());
  }

  if (args.example) {
    console.log(JSON.stringify(automationToolCallExample(), null, 2));
    return { exitCode: 0 };
  }

  if (args.index) {
    console.log(JSON.stringify(automationToolCallIndex(), null, 2));
    return { exitCode: 0 };
  }

  const result = automationToolCallTextToAgentCommand(readCall(args.callPath));

  if (!result.result) {
    console.log(JSON.stringify({ errors: result.errors, ok: false }, null, 2));
    return { exitCode: 1 };
  }

  writeCommand(result.result, args.outPath);

  return { exitCode: result.result.validation.ok ? 0 : 1 };
}

try {
  const result = run();

  process.exitCode = result.exitCode;
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Automation tool-call conversion failed.');
  process.exitCode = 1;
}
