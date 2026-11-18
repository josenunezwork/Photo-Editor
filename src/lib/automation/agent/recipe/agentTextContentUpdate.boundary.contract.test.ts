import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

function staticImportsOf(path: string) {
  const source = ts.createSourceFile(path, readFileSync(resolve(process.cwd(), path), 'utf8'), ts.ScriptTarget.Latest, true);
  const staticImports: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly && ts.isStringLiteral(node.moduleSpecifier)) staticImports.push(node.moduleSpecifier.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return staticImports;
}

describe('editable text import residency', () => {
  it('keeps shared parsing independent of the Agent-pinned recipe admission graph', () => {
    const parser = staticImportsOf('src/lib/automation/agent/recipe/agentTextContentUpdate.ts');
    expect(parser).toContain('./agentRecipeActionLimits');
    expect(parser).not.toContain('./agentRecipeActions');
    expect(staticImportsOf('src/lib/automation/agent/recipe/agentRecipeActionLimits.ts')).toEqual([]);
  });
});
