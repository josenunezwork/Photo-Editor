import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { automationAgentKit, automationManifestPayload } from '@/lib/automation/agent/agentKit';
import { mcpToolCatalogPayloadV1 } from '@/lib/automation/agent/mcp/mcpToolCatalog';

const root = resolve(import.meta.dirname, '..');
const agentKitRoot = resolve(root, 'automation-agent-kit');
const manifestPath = resolve(root, 'docs/generated/gimpshop-automation-tools.json');
const mcpCatalogPath = resolve(root, 'docs/generated/mcp-tool-catalog.json');
const agentKitManifestPath = resolve(
  agentKitRoot,
  'manifest/gimpshop-automation-tools.json',
);

function expectedText(text: string): string {
  return text + (text.endsWith('\n') ? '' : '\n');
}

function jsonObject(path: string): Record<string, unknown> {
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(relative(root, path) + ' must contain a JSON object.');
  }
  return value as Record<string, unknown>;
}

function generatedAt(path: string): string {
  const value = jsonObject(path).generatedAt;
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(relative(root, path) + ' is missing generatedAt.');
  }
  return value;
}

function filesBelow(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? filesBelow(path) : [path];
  });
}

export function canonicalAutomationManifestCopyErrors(
  canonicalText: string,
  agentKitText: string | null,
): string[] {
  if (agentKitText === null || canonicalText === agentKitText) return [];
  return [
    'automation-agent-kit/manifest/gimpshop-automation-tools.json must be a byte-for-byte copy of docs/generated/gimpshop-automation-tools.json.',
  ];
}

interface CheckAutomationArtifactsOptions {
  readonly agentKitManifestText?: string | null;
  readonly runPlanningContractCheck?: boolean;
}

export function checkAutomationArtifacts(
  options: CheckAutomationArtifactsOptions = {},
): string[] {
  const errors: string[] = [];

  try {
    const manifestGeneratedAt = generatedAt(manifestPath);
    const actualManifest = readFileSync(manifestPath, 'utf8');
    const expectedManifest = JSON.stringify(automationManifestPayload(manifestGeneratedAt), null, 2) + '\n';
    if (actualManifest !== expectedManifest) {
      errors.push('docs/generated/gimpshop-automation-tools.json is stale.');
    }
    errors.push(...canonicalAutomationManifestCopyErrors(
      actualManifest,
      Object.hasOwn(options, 'agentKitManifestText')
        ? options.agentKitManifestText ?? null
        : existsSync(agentKitManifestPath) ? readFileSync(agentKitManifestPath, 'utf8') : null,
    ));

    // The MCP tool list is generated from the same command manifest by the same
    // command. Compared through its own generatedAt round-trip so a stale commit
    // is a failure while a fresh regeneration is byte-identical.
    if (!existsSync(mcpCatalogPath)) {
      errors.push('docs/generated/mcp-tool-catalog.json is missing.');
    } else {
      const mcpGeneratedAt = generatedAt(mcpCatalogPath);
      const actualMcpCatalog = readFileSync(mcpCatalogPath, 'utf8');
      const expectedMcpCatalog = JSON.stringify(mcpToolCatalogPayloadV1(mcpGeneratedAt), null, 2) + '\n';
      if (actualMcpCatalog !== expectedMcpCatalog) {
        errors.push('docs/generated/mcp-tool-catalog.json is stale.');
      }
    }

    const summaryPath = resolve(agentKitRoot, 'agent-kit-summary.json');
    const kit = automationAgentKit(generatedAt(summaryPath), Object.hasOwn(jsonObject(resolve(root, 'package.json')).scripts as object, 'catalogue:prepare'));
    const expectedPaths = new Set(kit.files.map((file) => file.path));
    // This deterministic, metadata-only matrix is intentionally adjacent to the
    // generated kit rather than a prompt/artifact snapshot. Invoke its CLI
    // checker in a fresh vite-node process so this check uses the exact same
    // module graph as its explicit regeneration command.
    const planningContractRelativePath = 'validation/planning-contract-report.json';
    expectedPaths.add(planningContractRelativePath);
    // Invoke vite-node directly with the env var set programmatically: the npm
    // script's POSIX env-prefix (and a shell-less `npm` spawn) cannot run on
    // Windows, while this form is behavior-identical on POSIX CI.
    if (options.runPlanningContractCheck !== false) {
      const planningContractCheck = spawnSync(
        'npx',
        ['vite-node', 'scripts/evaluate-planning-contracts.ts', '--check'],
        { cwd: root, encoding: 'utf8', shell: true, env: { ...process.env, PLANNING_CONTRACT_CLI: '1' } },
      );
      if (planningContractCheck.status !== 0) {
        errors.push((planningContractCheck.stderr || planningContractCheck.stdout || 'Planning contract report parity check failed.').trim());
      }
    }

    for (const file of kit.files) {
      const path = resolve(agentKitRoot, file.path);
      if (!existsSync(path)) {
        errors.push('automation-agent-kit/' + file.path + ' is missing.');
        continue;
      }
      if (readFileSync(path, 'utf8') !== expectedText(file.content)) {
        errors.push('automation-agent-kit/' + file.path + ' is stale.');
      }
    }

    for (const path of filesBelow(agentKitRoot)) {
      const child = relative(agentKitRoot, path).split(sep).join('/');
      if (!expectedPaths.has(child)) {
        errors.push('automation-agent-kit/' + child + ' is retired or unexpected.');
      }
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : 'Automation artifact parity check failed.');
  }

  return errors;
}

export function main(
  write: (line: string) => void = console.log,
  writeError: (line: string) => void = console.error,
): number {
  const errors = checkAutomationArtifacts();
  if (errors.length > 0) {
    writeError('Automation artifact parity check failed:');
    for (const error of [...new Set(errors)]) writeError('- ' + error);
    writeError('Regenerate with npm run automation:manifest and npm run automation:agent-kit.');
    return 1;
  }
  write('Automation generated artifacts match their source contracts.');
  return 0;
}

export function isCliInvocation(
  moduleUrl: string = import.meta.url,
  argv: readonly string[] = process.argv,
  lifecycleEvent: string | undefined = process.env.npm_lifecycle_event,
): boolean {
  const entryPath = argv[1];
  if (entryPath === undefined) return false;
  return resolve(entryPath) === fileURLToPath(moduleUrl)
    || (
      /^vite-node(?:\.[a-z]+)?$/iu.test(basename(entryPath))
      && lifecycleEvent === 'automation:artifacts:check'
    );
}

if (isCliInvocation()) process.exitCode = main();
