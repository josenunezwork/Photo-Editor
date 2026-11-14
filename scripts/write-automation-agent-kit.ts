import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

import { automationAgentKit } from '@/lib/automation/agent/agentKit';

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

const AUTOMATION_MANIFEST_RELATIVE_PATH = 'manifest/gimpshop-automation-tools.json';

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

function canonicalManifestGeneratedAt(text: string): string {
  const payload: unknown = JSON.parse(text);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('docs/generated/gimpshop-automation-tools.json must contain a JSON object.');
  }
  const generatedAt = (payload as { generatedAt?: unknown }).generatedAt;
  if (typeof generatedAt !== 'string' || generatedAt.length === 0) {
    throw new Error('docs/generated/gimpshop-automation-tools.json is missing generatedAt.');
  }
  return generatedAt;
}

function writeAgentKit(outDir: string | undefined): void {
  const canonicalManifestPath = resolve(
    process.cwd(),
    'docs/generated/gimpshop-automation-tools.json',
  );
  const canonicalManifest = readFileSync(canonicalManifestPath, 'utf8');
  const kit = automationAgentKit(canonicalManifestGeneratedAt(canonicalManifest), Object.hasOwn(JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')).scripts, 'catalogue:prepare'));
  const generatedManifest = kit.files.find(
    (file) => file.path === AUTOMATION_MANIFEST_RELATIVE_PATH,
  );
  if (!generatedManifest
    || generatedManifest.content + (generatedManifest.content.endsWith('\n') ? '' : '\n')
      !== canonicalManifest) {
    throw new Error(
      'docs/generated/gimpshop-automation-tools.json is stale; run npm run automation:manifest first.',
    );
  }
  const root = resolve(process.cwd(), outDir ?? './automation-agent-kit');

  mkdirSync(root, { recursive: true });
  for (const retiredPath of RETIRED_AGENT_KIT_FILES) {
    rmSync(resolveInside(root, retiredPath), { force: true });
  }
  kit.files.forEach((file) => {
    const filePath = resolveInside(root, file.path);

    mkdirSync(dirname(filePath), { recursive: true });
    if (file.path === AUTOMATION_MANIFEST_RELATIVE_PATH) {
      writeFileSync(filePath, canonicalManifest, 'utf8');
    } else {
      writeText(filePath, file.content);
    }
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
