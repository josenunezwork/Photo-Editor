/**
 * Whether a line treats each photo of its folder by itself, so that one which cannot be opened may be missing. A line can reach a photo by its place in
 * more ways than anybody can list, and with one missing it would change another photo than the one meant. So this names the few forms in which no
 * place can play a part, and all else is none of them. It reads the program as code: `photos` in a text or a comment is no photo.
 */
import ts from 'typescript';

/** Steps of a set that do the same to each of it, and take nothing by its place. */
const EACH_ALIKE: ReadonlySet<string> = new Set(['each', 'forEach', 'same', 'save', 'sheet']);
/** Names that lead to the photos, to what is kept between them, or around these rules. `arguments` would be the number of a photo. */
const NOT_INSIDE: ReadonlySet<string> = new Set(['photos', 'files', 'photo', 'found', 'own', 'keep', 'kept', 'recipe', 'recipes', 'arguments', 'globalThis', 'self', 'window', 'eval', 'Function', 'Object', 'Reflect']);
/** Given one for each photo, in their order. */
const BY_PLACE: ReadonlySet<string> = new Set(['labels']);

/** A name that stands for a value, and not for a part of something. */
function isUse(node: ts.Node): node is ts.Identifier {
  if (!ts.isIdentifier(node)) return false;
  const { parent } = node;
  return !(ts.isPropertyAccessExpression(parent) && parent.name === node) && !(ts.isPropertyAssignment(parent) && parent.name === node);
}
const some = (node: ts.Node, is: (one: ts.Node) => boolean): boolean => is(node) || (ts.forEachChild(node, (child) => some(child, is) || undefined) ?? false);

/** What stands inside sees one photo and nothing of the others, and leaves nothing behind for the next. `own`: what the photo is called there. */
function isByItself(node: ts.Node, own: ReadonlySet<string>): boolean {
  const isWithin = (one: ts.Node, names: ReadonlySet<string>): boolean => {
    if (isUse(one)) return names.has(one.text) || !NOT_INSIDE.has(one.text);
    if (one.kind === ts.SyntaxKind.ThisKeyword || ts.isFunctionDeclaration(one) || ts.isFunctionExpression(one) || ts.isMethodDeclaration(one) || ts.isAccessor(one) || ts.isClassLike(one)) return false;
    // A `var` in a loop is one for all its turns.
    if (ts.isVariableDeclarationList(one) && !(one.flags & ts.NodeFlags.BlockScoped)) return false;
    // A number is asked for by a second name, and by names taken apart.
    if (ts.isArrowFunction(one)) {
      const [first, ...more] = one.parameters;
      if (more.length || (first && (!ts.isIdentifier(first.name) || first.dotDotDotToken))) return false;
      return isWithin(one.body, first && ts.isIdentifier(first.name) ? new Set([...names, first.name.text]) : names);
    }
    if (ts.isPropertyAssignment(one) && BY_PLACE.has(one.name.getText().replaceAll(/['"]/gu, ''))) return false;
    if (ts.isShorthandPropertyAssignment(one) || ts.isSpreadAssignment(one)) return false;
    // A part of something that is there for all of them could count them.
    if (ts.isBinaryExpression(one) && one.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && one.operatorToken.kind <= ts.SyntaxKind.LastAssignment && !ts.isIdentifier(one.left)) return false;
    if ((ts.isPrefixUnaryExpression(one) || ts.isPostfixUnaryExpression(one)) && (one.operator === ts.SyntaxKind.PlusPlusToken || one.operator === ts.SyntaxKind.MinusMinusToken) && !ts.isIdentifier(one.operand)) return false;
    return !(ts.forEachChild(one, (child) => !isWithin(child, names) || undefined) ?? false);
  };
  return isWithin(node, own);
}

/** `photos.same(…).each((one) => …)` and the like: every step one of `EACH_ALIKE`. */
function isChainOfAll(node: ts.Expression): boolean {
  if (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node)) return isChainOfAll(node.expression);
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || !EACH_ALIKE.has(node.expression.name.text)) return false;
  const { expression: from, name } = node.expression, [work] = node.arguments;
  // A function that is only named here is not seen.
  if (['each', 'forEach'].includes(name.text) && !(work && (ts.isArrowFunction(work) || ts.isStringLiteralLike(work)))) return false;
  return node.arguments.every((one) => isByItself(one, new Set())) && ((ts.isIdentifier(from) && from.text === 'photos') || isChainOfAll(from));
}

/** `photos`, or what code measured of each of them, a row a photo: `await photos.facts`. */
function isAllOfThem(node: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(node)) return isAllOfThem(node.expression);
  if (ts.isAwaitExpression(node)) return ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'facts' && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'photos';
  return ts.isIdentifier(node) && node.text === 'photos';
}
/** `for (const one of photos) …` with steps and names of its own alone. */
function isLoopOverAll(node: ts.Statement): boolean {
  if (!ts.isForOfStatement(node) || !isAllOfThem(node.expression) || !ts.isVariableDeclarationList(node.initializer)) return false;
  const name = node.initializer.declarations[0]?.name, all = ts.isBlock(node.statement) ? node.statement.statements : [node.statement];
  return name !== undefined && ts.isIdentifier(name) && all.every((one) => (ts.isExpressionStatement(one) || ts.isVariableStatement(one)) && isByItself(one, new Set([name.text])));
}

/** The whole program has to be one such step or loop: what stands beside it could count. One that names its photos, like open('mug.jpg'), takes none by its place. */
export function treatsAlike(line: string): boolean {
  const source = ts.createSourceFile('line.js', line, ts.ScriptTarget.Latest, true), { parseDiagnostics } = source as ts.SourceFile & { readonly parseDiagnostics: readonly ts.Diagnostic[] };
  if (parseDiagnostics.length) return false;
  if (!some(source, (one) => isUse(one) && NOT_INSIDE.has(one.text))) return true;
  const [only, ...more] = source.statements.filter((one) => !ts.isEmptyStatement(one));
  if (!only || more.length) return false;
  return isLoopOverAll(only) || ((ts.isExpressionStatement(only) || ts.isReturnStatement(only)) && only.expression !== undefined && isChainOfAll(only.expression));
}
