import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Exact repository-relative paths only. Any exception needs a governing-spec reason.
// Equality below also rejects stale entries once a file stops bypassing the helper.
const DIRECT_BROWSER_LAUNCH_ALLOWLIST: readonly string[] = [];

function browserTestPaths(directory = 'src'): string[] {
  return readdirSync(resolve(process.cwd(), directory), { withFileTypes: true }).flatMap(entry => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return browserTestPaths(path);
    return /\.browser\.test\.ts[^/]*$/.test(entry.name) ? [path] : [];
  }).sort();
}

function bypassesModuleBrowser(source: string, path: string): boolean {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const isPlaywright = (node: ts.Node): boolean => ts.isStringLiteral(node)
    && /^(?:@playwright\/test|playwright(?:-core)?)(?:\/|$)/.test(node.text);
  let bypass = false;
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && isPlaywright(node.moduleSpecifier)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      // Type-only Page/Browser imports remain valid. Reject chromium aliases and
      // runtime namespaces/defaults, which could otherwise rename the launch path.
      if (bindings && ts.isNamedImports(bindings)
        && bindings.elements.some(binding => (binding.propertyName ?? binding.name).text === 'chromium')) bypass = true;
      if (clause && !clause.isTypeOnly && (clause.name || (bindings && ts.isNamespaceImport(bindings)))) bypass = true;
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if ((ts.isPropertyAccessExpression(callee) && callee.name.text === 'launch'
        && ts.isIdentifier(callee.expression) && callee.expression.text === 'chromium')
        || (ts.isElementAccessExpression(callee) && ts.isIdentifier(callee.expression)
          && callee.expression.text === 'chromium' && ts.isStringLiteral(callee.argumentExpression)
          && callee.argumentExpression.text === 'launch')) bypass = true;
      if ((callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require'))
        && node.arguments.some(isPlaywright)) bypass = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return bypass;
}

describe('module-browser tests use the reviewed Chromium helper', () => {
  it('scans the whole source tree, including new untracked browser tests, with no unreviewed bypass', () => {
    const paths = browserTestPaths();
    expect(paths.length).toBeGreaterThan(0);
    const bypasses = paths.filter(path => bypassesModuleBrowser(readFileSync(resolve(process.cwd(), path), 'utf8'), path));
    expect(bypasses).toEqual(DIRECT_BROWSER_LAUNCH_ALLOWLIST);
  });

  it.each([
    'chromium.launch({ headless: true });',
    'chromium /* renderer bypass */ . launch();',
    'chromium["launch"]();',
    'import { chromium as browserType } from "@playwright/test";',
    'import * as playwright from "@playwright/test";',
    'const { chromium } = await import("playwright");',
    'const { chromium } = require("playwright-core");',
  ])('rejects a direct launch path: %s', source => {
    expect(bypassesModuleBrowser(source, 'scratch.browser.test.ts')).toBe(true);
  });

  it('permits the helper and browser types', () => {
    const source = `import { startModuleBrowser } from '@/test/moduleBrowser';
import { type Browser, type Page } from '@playwright/test';
import type { LaunchOptions } from '@playwright/test';
const host = await startModuleBrowser();`;
    expect(bypassesModuleBrowser(source, 'scratch.browser.test.tsx')).toBe(false);
  });
});
