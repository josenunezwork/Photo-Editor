import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * The layering contract, proven to fail closed for `import()`.
 *
 * `no-restricted-imports` inspects `ImportDeclaration`s only. A *literal dynamic* import of the UI
 * from a lower layer therefore walked straight through the layering block in `eslint.config.js`,
 * and two of them did: `agentBriefProjectHandoff` and `projectContextHandoff` each owned a
 * `React.lazy` loader for a component that imported the contract module back. GR1 moved both
 * loaders up into UI-owned lazy entries and added `no-restricted-syntax` selectors that see the
 * dynamic form; this file is what stops the selectors silently ceasing to match — a typo, an AST
 * rename, an ESLint upgrade — which is the exact failure mode the rule exists to prevent.
 *
 * It also pins the flat-config composition. `no-restricted-syntax` is now configured twice, and
 * flat config REPLACES a rule's options rather than merging them, so the lower-layer block has to
 * repeat the record-guard selectors and both of their exemptions. Those assertions live here
 * because nothing else would notice the repeat going missing.
 */
let eslint: ESLint;
beforeAll(() => {
  eslint = new ESLint({ cwd: process.cwd() });
});

async function violations(code: string, filePath: string, rule: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath, warnIgnored: false });
  return (result?.messages ?? []).filter((message) => message.ruleId === rule).length;
}

const SYNTAX = 'no-restricted-syntax';
const IMPORTS = 'no-restricted-imports';

const loader = (specifier: string): string =>
  `export function load() {\n  return import('${specifier}');\n}\n`;

const LOWER_LAYERS = [
  'src/lib/automation/agent/brief/probe.ts',
  'src/lib/shell/probe.ts',
  'src/engine/probe.ts',
  'src/model/probe.ts',
  'src/tools/probe.ts',
];

describe('the layering rule, for dynamic imports', () => {
  it.each(LOWER_LAYERS)('rejects a literal `import(\'@/ui/…\')` in %s', async (filePath) => {
    expect(await violations(loader('@/ui/automation/agentRun/AgentProjectBriefEditor'), filePath, SYNTAX)).toBe(1);
  });

  it('rejects the two exact specifiers GR1 removed, at their own paths', async () => {
    // Regression pins, not hypotheticals: these are the imports that were live and unseen.
    expect(await violations(
      loader('@/ui/automation/agentRun/AgentProjectBriefEditor'),
      'src/lib/automation/agent/brief/agentBriefProjectHandoff.ts',
      SYNTAX,
    )).toBe(1);
    expect(await violations(
      loader('@/ui/automation/agentRun/creative/partner/context/ProjectContextReturnAdapter'),
      'src/lib/shell/projectContextHandoff.ts',
      SYNTAX,
    )).toBe(1);
  });

  it('rejects a dynamic import of the automation runtime, the other banned upper layer', async () => {
    expect(await violations(loader('@/automationRuntime/creativePartner/host'), 'src/lib/probe.ts', SYNTAX)).toBe(1);
    expect(await violations(loader('@/automationRuntime'), 'src/lib/probe.ts', SYNTAX)).toBe(1);
  });

  it('rejects the backtick spelling, which would otherwise be a one-character bypass', async () => {
    const code = 'export function load() {\n  return import(`@/ui/panels/LayersPanel`);\n}\n';
    expect(await violations(code, 'src/lib/probe.ts', SYNTAX)).toBe(1);
  });

  it('rejects a parent-relative dynamic climb into the UI', async () => {
    // The alias is the house style, so `../../ui/x` is the obvious way around an `@/`-only regex.
    expect(await violations(loader('../../ui/panels/LayersPanel'), 'src/lib/shell/probe.ts', SYNTAX)).toBe(1);
    expect(await violations(loader('../../../src/ui/panels/LayersPanel'), 'src/lib/shell/probe.ts', SYNTAX)).toBe(1);
  });

  it('permits dynamic imports that stay inside or below the current layer', async () => {
    expect(await violations(loader('@/lib/library/libraryDb'), 'src/lib/probe.ts', SYNTAX)).toBe(0);
    expect(await violations(loader('@/state/editorStore'), 'src/lib/probe.ts', SYNTAX)).toBe(0);
    expect(await violations(loader('./sibling'), 'src/lib/probe.ts', SYNTAX)).toBe(0);
  });

  it('does not fire on a prefix that merely starts with the banned segment', async () => {
    // `ui` and `automationRuntime` are directory names, not substrings; a future `@/uiKit` or
    // `@/automationRuntimeSpec` must not be swept up by a rule that meant the directories.
    expect(await violations(loader('@/uiKit/Button'), 'src/lib/probe.ts', SYNTAX)).toBe(0);
    expect(await violations(loader('@/automationRuntimeSpec/x'), 'src/lib/probe.ts', SYNTAX)).toBe(0);
  });

  it('does not fire in the UI itself, where lazy loading belongs', async () => {
    expect(await violations(
      loader('@/ui/automation/agentRun/AgentProjectBriefEditor'),
      'src/ui/projects/agentProjectBriefEditorLazyEntry.ts',
      SYNTAX,
    )).toBe(0);
    expect(await violations(loader('@/ui/panels/LayersPanel'), 'src/automationRuntime/probe.ts', SYNTAX)).toBe(0);
  });

  it('leaves the static form to `no-restricted-imports`, which already covered it', async () => {
    // Two rules, one contract. The syntax selectors exist only for the hole, so a static import
    // must still be caught by exactly the rule that always caught it.
    const code = "import { X } from '@/ui/panels/LayersPanel';\nexport const x = X;\n";
    expect(await violations(code, 'src/lib/probe.ts', SYNTAX)).toBe(0);
    expect(await violations(code, 'src/lib/probe.ts', IMPORTS)).toBeGreaterThanOrEqual(1);
  });
});

describe('the flat-config composition the layering selectors share a rule with', () => {
  const DECLARATION = 'function isPlainRecord(value: unknown): value is Record<string, unknown> {\n'
    + "  return value !== null && typeof value === 'object' && !Array.isArray(value);\n}\n"
    + 'export const used = isPlainRecord;\n';

  it('still bans a local record guard in every lower layer', async () => {
    // The lower-layer block reconfigures `no-restricted-syntax`, which REPLACES the repo-wide
    // record-guard options for these files. If it ever stops repeating them, this goes to 0 and
    // the whole `src/lib` + `src/engine` + `src/model` + `src/tools` tree silently loses the
    // vocabulary guard — with every other test in the repo still green.
    for (const filePath of LOWER_LAYERS) {
      expect(await violations(DECLARATION, filePath, SYNTAX)).toBe(1);
    }
  });

  it('still exempts the two modules that ARE the record-guard vocabulary', async () => {
    // Both live under `src/lib`, so the lower-layer block has to repeat their exemption too.
    expect(await violations(DECLARATION, 'src/lib/automation/guards.ts', SYNTAX)).toBe(0);
    expect(await violations(
      DECLARATION.split('isPlainRecord').join('isRecord'),
      'src/lib/guards.ts',
      SYNTAX,
    )).toBe(0);
  });
});
