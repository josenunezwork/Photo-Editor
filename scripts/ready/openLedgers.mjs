// @ts-check
import ts from 'typescript';

const OPENS = /^open\w*Ledger$/;
const CLOSES = /clos/i;
const calleeName = (/** @type {ts.CallExpression} */ call) => ts.isIdentifier(call.expression) ? call.expression.text
  : ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : '';

/** Whether `scope` itself declares `name`, so that the name means something else inside it. @param {ts.Node} scope @param {string} name */
function declares(scope, name) {
  if (ts.isFunctionLike(scope)) return scope.parameters.some(item => ts.isIdentifier(item.name) && item.name.text === name);
  return ts.isBlock(scope) && scope.statements.some(item => ts.isVariableStatement(item)
    && item.declarationList.declarations.some(({ name: declared }) => ts.isIdentifier(declared) && declared.text === name));
}

/** Whether `name` is closed below `node`: `name.close()`, or `name` given to a helper that says it closes or put in a list whose entries the file closes. @param {ts.Node} node @param {string} name @returns {boolean} */
function closed(node, name) {
  if (ts.isCallExpression(node)) {
    const to = node.expression;
    if (ts.isPropertyAccessExpression(to) && to.name.text === 'close' && ts.isIdentifier(to.expression) && to.expression.text === name) return true;
    if (CLOSES.test(calleeName(node)) && node.arguments.some(item => ts.isIdentifier(item) && item.text === name)) return true;
    if (ts.isPropertyAccessExpression(to) && to.name.text === 'push' && ts.isIdentifier(to.expression) && node.arguments.some(item => ts.isIdentifier(item) && item.text === name)
      && new RegExp(`\\b${to.expression.text}\\b[^;]*\\.close\\(`).test(node.getSourceFile().text)) return true;
  }
  return ts.forEachChild(node, child => !declares(child, name) && closed(child, name)) ?? false;
}

/**
 * The spending ledgers a test opens under a name that is never closed where that name is known. Only ledgers: most other
 * `open…` helpers of the tests hold no file. One that is returned or handed on without a name is not judged.
 * @param {string} source
 */
export function unclosedLedgers(source) {
  const file = ts.createSourceFile('test.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  /** @type {{ name: string, line: number }[]} */
  const found = [];
  const visit = (/** @type {ts.Node} */ node) => {
    ts.forEachChild(node, visit);
    if (!ts.isCallExpression(node) || !OPENS.test(calleeName(node))) return;
    /** @type {ts.Node} */
    let at = node.parent;
    while (ts.isAwaitExpression(at) || ts.isParenthesizedExpression(at)) at = at.parent;
    const declared = ts.isVariableDeclaration(at) && ts.isIdentifier(at.name) ? at.name.text : '';
    const assigned = ts.isBinaryExpression(at) && ts.isIdentifier(at.left) ? at.left.text : '';
    if (!declared && !assigned) return;
    if (declared && (ts.getCombinedNodeFlags(at) & ts.NodeFlags.AwaitUsing) === ts.NodeFlags.AwaitUsing) return;
    /** @type {ts.Node} */
    let scope = at;
    while (!ts.isSourceFile(scope) && (assigned || !ts.isBlock(scope))) scope = scope.parent;
    if (!closed(scope, declared || assigned)) found.push({ name: declared || assigned, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1 });
  };
  visit(file);
  return found;
}
