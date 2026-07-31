import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

import { automationAgentKit } from '../src/lib/automation/agent/agentKit';

interface ParsedArgs {
  help: boolean;
  outDir?: string;
}

/** Retired browser-provider artifacts from the pre-v2 kit. Removing these
 * exact known paths prevents a regenerated folder from retaining unsafe,
 * no-longer-advertised snippets beside the v2 manifest. */
const RETIRED_AGENT_KIT_FILES = [
  'browser/openai-edit-preflight.js',
  'browser/openai-live-ai-edit-smoke.js',
  'browser/openai-run-ai-edit.js',
  'examples/openai-edit-agent-command.json',
] as const;

function usage(): string {
  return [
    'Usage:',
    '  npm run automation:agent-kit',
    '  npm run automation:agent-kit -- --out-dir ./automation-agent-kit',
    '',
    'Writes a portable local folder for LLMs and browser agents: prompt, playbook, schemas, examples, and validation commands.',
  ].join('\n');
}

function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = { help: false };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--out-dir') {
      parsed.outDir = argv[index + 1];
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
  writeFileSync(path, text + (text.endsWith('\n') ? '' : '\n'), 'utf8');
}

function writeAgentKit(outDir: string | undefined): void {
  const kit = automationAgentKit();
  const root = resolve(process.cwd(), outDir ?? './automation-agent-kit');

  mkdirSync(root, { recursive: true });
  for (const retiredPath of RETIRED_AGENT_KIT_FILES) {
    rmSync(resolveInside(root, retiredPath), { force: true });
  }
  kit.files.forEach((file) => {
    const filePath = resolveInside(root, file.path);

    mkdirSync(dirname(filePath), { recursive: true });
    writeText(filePath, file.content);
  });

  console.log(JSON.stringify({
    directory: root,
    fileCount: kit.files.length,
    files: kit.files.map((file) => file.path),
    ok: true,
  }, null, 2));
}

try {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log(usage());
  } else {
    writeAgentKit(args.outDir);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Automation agent kit command failed.');
  process.exitCode = 1;
}
