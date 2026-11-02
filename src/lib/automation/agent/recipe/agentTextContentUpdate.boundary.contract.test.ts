import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

function moduleEdges(path: string) {
  const source = ts.createSourceFile(path, readFileSync(resolve(process.cwd(), path), 'utf8'), ts.ScriptTarget.Latest, true);
  const staticImports: string[] = [];
  const dynamicImports: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly && ts.isStringLiteral(node.moduleSpecifier)) staticImports.push(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) dynamicImports.push(node.arguments[0].text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { staticImports, dynamicImports };
}

describe('editable text import residency', () => {
  it('keeps shared parsing independent of the Agent-pinned recipe admission graph', () => {
    const parser = moduleEdges('src/lib/automation/agent/recipe/agentTextContentUpdate.ts');
    expect(parser.staticImports).toContain('./agentRecipeActionLimits');
    expect(parser.staticImports).not.toContain('./agentRecipeActions');
    expect(moduleEdges('src/lib/automation/agent/recipe/agentRecipeActionLimits.ts').staticImports).toEqual([]);
  });

  it('keeps the dispatched native executor dependency dynamic', () => {
    const dispatcher = moduleEdges('src/lib/automation/agent/local/agentLocalToolExecution.ts');
    const executor = '@/lib/automation/agent/recipe/agentTextContentUpdateExecution';
    expect(dispatcher.staticImports).not.toContain(executor);
    expect(dispatcher.dynamicImports.filter(path => path === executor)).toHaveLength(1);
  });
});
