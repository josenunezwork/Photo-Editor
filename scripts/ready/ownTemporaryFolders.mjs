// @ts-check
import ts from 'typescript';

const LISTING = new Set(['readdir', 'readdirSync', 'opendir', 'opendirSync']);
/** Listings this reader cannot follow to a folder: a pattern, or git run in some working directory. */
const UNFOLLOWED = /\b(?:glob|globSync|ls-files|grep)\b/;
const escapes = (/** @type {string} */ text) => text.startsWith('/') || /(?:^|\/)\.\.(?:\/|$)/.test(text);

/**
 * `Held` is something a name can hold: an expression or a function's argument, and the properties taken from it.
 * `handedOn`: the function is also passed as a value, so its arguments are unknown.
 * @typedef {ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression} Fn
 * @typedef {{ from: ts.Expression | { fn: Fn, index: number }, path: string[] } | null} Held
 * @typedef {{ held: Held[], fns: Fn[], calls: ts.CallExpression[], handedOn: boolean }} Name
 */

const isFunction = (/** @type {ts.Node | undefined} */ node) => node !== undefined
  && (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node));
const isScope = (/** @type {ts.Node} */ node) => ts.isSourceFile(node) || ts.isBlock(node) || ts.isFunctionLike(node)
  || ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isCatchClause(node);
const all = (/** @type {any[]} */ list, /** @type {(value: any) => boolean} */ test) => list.length > 0 && list.every(test);
const calleeName = (/** @type {ts.CallExpression} */ call) => ts.isIdentifier(call.expression) ? call.expression.text
  : ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : '';

/** @param {ts.Node} root @param {(node: ts.Node) => void} visit */
function walk(root, visit) {
  visit(root);
  ts.forEachChild(root, child => walk(child, visit));
}

/** @param {Fn} fn @returns {ts.Expression[]} */
function returned(fn) {
  if (!fn.body) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  /** @type {ts.Expression[]} */
  const found = [];
  const visit = (/** @type {ts.Node} */ node) => {
    if (ts.isReturnStatement(node) && node.expression) found.push(node.expression);
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  };
  ts.forEachChild(fn.body, visit);
  return found;
}

/**
 * Whether every folder a test lists was made by the test itself with `mkdtemp`. Values are followed through assignments,
 * path joins, object properties, helper functions and their arguments within the one file. Whatever cannot be followed (an
 * imported helper, a loop variable, a pattern, git) answers false: a wrong true would hide a test that reads the repository
 * from every change it should run for, a wrong false only asks the agent to decide.
 * @param {string} source
 */
export function listsOnlyOwnTemporaryFolders(source) {
  const file = ts.createSourceFile('test.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  /** @type {Map<ts.Node, Map<string, Name>>} */
  const scopes = new Map();
  const assignedProperties = new Set();
  /** @type {ts.CallExpression[]} */
  const listings = [];
  let followed = true;

  const declare = (/** @type {ts.Node} */ at, /** @type {string} */ name) => {
    let scope = at;
    while (!isScope(scope)) scope = scope.parent;
    const names = scopes.get(scope) ?? new Map();
    scopes.set(scope, names);
    const known = names.get(name) ?? { held: [], fns: [], calls: [], handedOn: false };
    names.set(name, known);
    return /** @type {Name} */ (known);
  };
  const lookup = (/** @type {ts.Identifier} */ node) => {
    for (let scope = node.parent; scope; scope = scope.parent) {
      const found = scopes.get(scope)?.get(node.text);
      if (found) return found;
    }
    return undefined;
  };
  const bind = (/** @type {ts.Node} */ at, /** @type {ts.BindingName} */ name, /** @type {Held} */ value) => {
    if (ts.isIdentifier(name)) { declare(at, name.text).held.push(value); return; }
    for (const element of name.elements) {
      if (!ts.isBindingElement(element)) continue;
      const key = element.propertyName ?? element.name;
      const plain = value && ts.isObjectBindingPattern(name) && !element.dotDotDotToken && !element.initializer && ts.isIdentifier(key);
      bind(at, element.name, plain ? { from: value.from, path: [...value.path, key.text] } : null);
    }
  };

  walk(file, node => {
    if (ts.isVariableDeclaration(node)) {
      if (isFunction(node.initializer) && ts.isIdentifier(node.name)) declare(node.parent, node.name.text).fns.push(/** @type {Fn} */ (node.initializer));
      else if (node.initializer) bind(node.parent, node.name, { from: node.initializer, path: [] });
      else if (ts.isVariableDeclarationList(node.parent) && ts.isVariableStatement(node.parent.parent) && ts.isIdentifier(node.name)) declare(node.parent, node.name.text);
      else bind(node.parent, node.name, null); // a loop or catch variable
    } else if (ts.isFunctionDeclaration(node) && node.name) declare(node.parent, node.name.text).fns.push(node);
    else if (ts.isParameter(node)) {
      const fn = node.parent;
      bind(fn, node.name, isFunction(fn) && !node.dotDotDotToken && !node.initializer
        ? { from: { fn: /** @type {Fn} */ (fn), index: fn.parameters.indexOf(node) }, path: [] } : null);
    } else if (ts.isImportSpecifier(node) && LISTING.has(node.propertyName?.text ?? '')) followed = false; // under another name
  });
  walk(file, node => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      if (ts.isIdentifier(node.left)) lookup(node.left)?.held.push({ from: node.right, path: [] });
      else if (ts.isPropertyAccessExpression(node.left)) assignedProperties.add(node.left.name.text);
      else if (!ts.isElementAccessExpression(node.left)) followed = false;
    } else if (ts.isCallExpression(node) && LISTING.has(calleeName(node))) listings.push(node);
    if (ts.isStringLiteralLike(node) && UNFOLLOWED.test(node.text)) followed = false;
    if (!ts.isIdentifier(node)) return;
    if (UNFOLLOWED.test(node.text)) followed = false;
    const { parent } = node;
    const call = ts.isCallExpression(parent) && parent.expression === node ? parent : undefined;
    if (call) lookup(node)?.calls.push(call);
    const method = ts.isPropertyAccessExpression(parent) && parent.name === node && ts.isCallExpression(parent.parent) && parent.parent.expression === parent;
    const declared = ts.isImportSpecifier(parent) || ((ts.isVariableDeclaration(parent) || ts.isFunctionDeclaration(parent)) && parent.name === node);
    if (call || method || declared) return;
    if (LISTING.has(node.text)) followed = false;
    const name = lookup(node);
    if (name) name.handedOn = true;
  });

  /** The name a function is called by, when it has one. @param {Fn} fn */
  const nameOf = fn => ts.isFunctionDeclaration(fn) ? fn.name && lookup(fn.name)
    : ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name) ? lookup(fn.parent.name) : undefined;

  /**
   * Whether the value at `path` inside `node` is a folder this test made, or a path below one.
   * @param {ts.Expression | undefined} node @param {readonly string[]} path @param {readonly unknown[]} open names being followed
   * @returns {boolean}
   */
  const own = (node, path, open) => {
    if (!node || open.length > 40 || path.some(name => assignedProperties.has(name))) return false;
    if (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)
      || ts.isNonNullExpression(node)) return own(node.expression, path, open);
    if (ts.isPropertyAccessExpression(node)) return own(node.expression, [node.name.text, ...path], open);
    if (ts.isObjectLiteralExpression(node)) {
      if (!path.length) return false;
      for (const property of [...node.properties].reverse()) {
        // The nearest spread from the end may hold the property; whether it does is not known, so it must be followed too.
        if (ts.isSpreadAssignment(property)) return own(property.expression, path, open);
        if (!property.name || !ts.isIdentifier(property.name)) return false;
        if (property.name.text !== path[0]) continue;
        return ts.isPropertyAssignment(property) ? own(property.initializer, path.slice(1), open)
          : ts.isShorthandPropertyAssignment(property) && own(property.name, path.slice(1), open);
      }
      return false;
    }
    if (ts.isIdentifier(node)) {
      const name = lookup(node);
      if (!name || name.fns.length || open.includes(name)) return false;
      const inner = [...open, name];
      const held = name.held.filter(value => !(value && 'kind' in value.from && ts.isStringLiteralLike(value.from) && value.from.text === ''));
      return all(held, (/** @type {Held} */ value) => {
        if (!value) return false;
        const { from } = value, whole = [...value.path, ...path];
        if (!('fn' in from)) return own(from, whole, inner);
        const caller = nameOf(from.fn);
        return caller !== undefined && !caller.handedOn && caller.fns.length === 1
          && all(caller.calls, call => !call.arguments.some(ts.isSpreadElement) && own(call.arguments[from.index], whole, inner));
      });
    }
    if (ts.isTemplateExpression(node)) {
      return !path.length && node.head.text === '' && own(node.templateSpans[0]?.expression, [], open)
        && !node.templateSpans.some(span => /\.\.(?:\/|$)/.test(span.literal.text));
    }
    if (!ts.isCallExpression(node)) return false;
    const [first, ...rest] = node.arguments;
    const local = ts.isIdentifier(node.expression) ? lookup(node.expression) : undefined;
    if (local) return !open.includes(local) && local.held.length === 0 && all(local.fns, fn => all(returned(fn), value => own(value, path, [...open, local])));
    if (path.length) return false;
    const name = calleeName(node);
    if (name === 'mkdtemp' || name === 'mkdtempSync') return true;
    if (name === 'realpath' || name === 'realpathSync') return own(first, [], open);
    return (name === 'join' || name === 'resolve') && own(first, [], open) && !rest.some(part => ts.isStringLiteralLike(part) && escapes(part.text));
  };
  return followed && all(listings, call => own(call.arguments[0], [], []));
}
