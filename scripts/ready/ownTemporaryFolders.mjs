// @ts-check
import ts from 'typescript';

const LISTING = new Set(['readdir', 'readdirSync', 'opendir', 'opendirSync']);
/** Listings this reader cannot follow to a folder: a pattern, or git run in some working directory. */
const UNFOLLOWED = /\b(?:glob|globSync|ls-files|grep)\b/;
/** They can put a repository folder, or a way to one, into the test's own folder. `copyFile` and `link` take one file, under a name the test gives. */
const COPYING = new Set(['cp', 'cpSync', 'symlink', 'symlinkSync']);
/** Commands that list or copy folders, first in a command line or as an argument of their own. */
const LISTING_COMMAND = /^(?:\S*\/)?(?:find|rg|fd|ls|tree|du|tar|rsync|cp|ln|sh|bash|zsh|clone|worktree|archive)(?:\s|$)/;
/** An imported helper with such a name may list the repository by itself. */
const LISTING_HELPER = /walk|repo(?!rt)|glob|crawl|scan|(?:list|find|collect|tracked|source).*(?:file|folder|dir)/i;
const FOLDER_MODULE = /^(?:node:)?(?:fs|fs\/promises|path|path\/posix)$/;
const escapes = (/** @type {string} */ text) => text.startsWith('/') || /(?:^|\/)\.\.(?:\/|$)/.test(text);
const isAssignment = (/** @type {ts.Node} */ node) => ts.isBinaryExpression(node)
  && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment;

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

const isProcessCwd = (/** @type {ts.Identifier} */ node) => ts.isPropertyAccessExpression(node.parent) && node.parent.name === node
  && node.parent.expression.getText() === 'process';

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
 * path joins, object properties, helper functions and their arguments within the one file. Whatever cannot be followed (a
 * loop variable, a pattern, git, a copy of or link to another folder, a replaced `fs`, a test that names the repository's own folder) answers
 * false: a wrong true would hide a test that reads the repository from every change it should run for, a wrong false only
 * asks the agent to decide. What an imported helper does inside is not read; only its name is judged.
 * @param {string} source
 */
export function listsOnlyOwnTemporaryFolders(source) {
  const file = ts.createSourceFile('test.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  /** @type {Map<ts.Node, Map<string, Name>>} */
  const scopes = new Map();
  const assignedProperties = new Set();
  /** What a write to an unknown property goes to, as `o` in `o[key] = x` or `Object.assign(o, x)`. @type {ts.Expression[]} */
  const changed = [];
  /** @type {ts.CallExpression[]} */
  const listings = [];
  /** @type {ts.CallExpression[]} */
  const copies = [];
  /** Names imported from Node's file and path modules, with the name they have there; '*' is the module itself. @type {Map<string, string>} */
  const fromNode = new Map();
  let followed = true, startsCommands = false;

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
    } else if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const module = node.moduleSpecifier.text, clause = node.importClause, named = clause?.namedBindings;
      if (/child_process$/.test(module)) startsCommands = true;
      /** @type {[string, string][]} */
      const names = named && ts.isNamedImports(named) ? named.elements.map(item => [item.name.text, (item.propertyName ?? item.name).text]) : [];
      if (named && ts.isNamespaceImport(named)) names.push([named.name.text, '*']);
      if (clause?.name) names.push([clause.name.text, '*']);
      for (const [name, there] of names) {
        if (FOLDER_MODULE.test(module)) {
          fromNode.set(name, there === 'default' || there === 'promises' || there === 'posix' ? '*' : there);
          if ((COPYING.has(there) || LISTING.has(there)) && name !== there) followed = false;
        } else if (LISTING_HELPER.test(there === '*' ? name : there)) followed = false;
      }
    }
  });
  walk(file, node => {
    if (ts.isBinaryExpression(node) && isAssignment(node)) {
      const plain = node.operatorToken.kind === ts.SyntaxKind.EqualsToken;
      if (ts.isIdentifier(node.left)) lookup(node.left)?.held.push(plain ? { from: node.right, path: [] } : null);
      else if (ts.isPropertyAccessExpression(node.left)) assignedProperties.add(node.left.name.text);
      else if (ts.isElementAccessExpression(node.left) && ts.isStringLiteralLike(node.left.argumentExpression)) assignedProperties.add(node.left.argumentExpression.text);
      else if (ts.isElementAccessExpression(node.left)) changed.push(node.left.expression);
      else followed = false;
    } else if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && !ts.isVariableDeclarationList(node.initializer)) {
      if (ts.isIdentifier(node.initializer)) lookup(node.initializer)?.held.push(null);
      else followed = false;
    } else if (ts.isCallExpression(node)) {
      const name = calleeName(node), on = ts.isPropertyAccessExpression(node.expression) ? node.expression.expression.getText(file) : '';
      if (LISTING.has(name)) listings.push(node);
      if (COPYING.has(name)) copies.push(node);
      if (ts.isElementAccessExpression(node.expression)) followed = false;
      if (/^(?:Object|Reflect)$/.test(on) && /^(?:assign|define|set)/.test(name) && node.arguments[0]) changed.push(node.arguments[0]);
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) {
      if (UNFOLLOWED.test(node.text) || LISTING.has(node.text) || (startsCommands && LISTING_COMMAND.test(node.text))) followed = false;
      if (/child_process$/.test(node.text) || FOLDER_MODULE.test(node.text)) followed &&= ts.isImportDeclaration(node.parent); // loaded or replaced while running
    }
    if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) followed = false;
    if (!ts.isIdentifier(node)) return;
    if (UNFOLLOWED.test(node.text) || node.text === '__dirname' || node.text === '__filename' || node.text === 'cwd' && isProcessCwd(node)) followed = false;
    const { parent } = node;
    // The module itself handed on, or read by a name that is not known here.
    if (fromNode.get(node.text) === '*' && (!ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent.parent)) && !ts.isImportClause(parent)
      && !ts.isNamespaceImport(parent) && !ts.isImportSpecifier(parent) && !ts.isQualifiedName(parent)) followed = false;
    const call = ts.isCallExpression(parent) && parent.expression === node ? parent : undefined;
    if (call) lookup(node)?.calls.push(call);
    const method = ts.isPropertyAccessExpression(parent) && parent.name === node && ts.isCallExpression(parent.parent) && parent.parent.expression === parent;
    const declared = ts.isImportSpecifier(parent) || ((ts.isVariableDeclaration(parent) || ts.isFunctionDeclaration(parent)) && parent.name === node);
    if (call || method || declared) return;
    if (LISTING.has(node.text) || COPYING.has(node.text)) followed = false;
    const name = lookup(node);
    if (name) name.handedOn = true;
  });

  /** The name a function is called by, when it has one. @param {Fn} fn */
  const nameOf = fn => ts.isFunctionDeclaration(fn) ? fn.name && lookup(fn.name)
    : ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name) ? lookup(fn.parent.name) : undefined;

  /** Every call of a function, or none when it may also be called in a way that is not known. @param {Fn} fn @returns {ts.CallExpression[]} */
  const callersOf = fn => {
    const name = nameOf(fn);
    return name && !name.handedOn && name.fns.length === 1 && !name.calls.some(call => call.arguments.some(ts.isSpreadElement)) ? name.calls : [];
  };

  /** Objects a write to an unknown property reached, also under the other names they have. */
  const unsure = new Set();
  const doubt = (/** @type {ts.Expression | undefined} */ node) => {
    while (node && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isAsExpression(node)
      || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node))) node = node.expression;
    const name = node && ts.isIdentifier(node) ? lookup(node) : undefined;
    if (!name || unsure.has(name)) return;
    unsure.add(name);
    for (const value of name.held) {
      if (!value) continue;
      const { from } = value;
      if (!('fn' in from)) doubt(from);
      else for (const call of nameOf(from.fn)?.calls ?? []) doubt(call.arguments[from.index]);
    }
  };

  /** Whether a call goes to `name` of Node's file or path module, not to a helper or a method that is only called the same. */
  const isNodes = (/** @type {ts.CallExpression} */ call, /** @type {readonly string[]} */ names) => {
    let at = call.expression;
    if (ts.isIdentifier(at)) return names.includes(fromNode.get(at.text) ?? '');
    if (!ts.isPropertyAccessExpression(at) || !names.includes(at.name.text)) return false;
    while (ts.isPropertyAccessExpression(at)) at = at.expression;
    return ts.isIdentifier(at) && fromNode.get(at.text) === '*' && !lookup(at);
  };

  /**
   * Every text a later part of a path can be, or undefined when that is not known.
   * @param {ts.Expression} node @param {readonly unknown[]} open @returns {string[] | undefined}
   */
  const texts = (node, open) => {
    if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) return [node.text];
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return texts(node.expression, open);
    if (ts.isTemplateExpression(node)) return tail(node.head.text, node.templateSpans, open);
    if (!ts.isIdentifier(node)) return undefined;
    const name = lookup(node);
    if (!name || name.fns.length || !name.held.length || open.includes(name)) return undefined;
    const inner = [...open, name];
    const each = name.held.flatMap(value => {
      if (!value || value.path.length) return [undefined];
      const { from } = value;
      if (!('fn' in from)) return [texts(from, inner)];
      const calls = callersOf(from.fn);
      return calls.length ? calls.map(call => call.arguments[from.index] && texts(/** @type {ts.Expression} */ (call.arguments[from.index]), inner)) : [undefined];
    });
    return each.every(value => value !== undefined) ? each.flat() : undefined;
  };
  /** @param {string} start @param {readonly ts.TemplateSpan[]} spans @param {readonly unknown[]} open @returns {string[] | undefined} */
  const tail = (start, spans, open) => {
    let found = [start];
    for (const span of spans) {
      const next = texts(span.expression, open);
      if (!next || found.length * next.length > 100) return undefined;
      found = found.flatMap(before => next.map(text => before + text + span.literal.text));
    }
    return found;
  };
  const staysInside = (/** @type {string[] | undefined} */ parts) => parts !== undefined && !parts.some(escapes);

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
      if (!name || name.fns.length || open.includes(name) || (path.length && unsure.has(name))) return false;
      const inner = [...open, name];
      const held = name.held.filter(value => !(value && 'kind' in value.from && ts.isStringLiteralLike(value.from) && value.from.text === ''));
      return all(held, (/** @type {Held} */ value) => {
        if (!value) return false;
        const { from } = value, whole = [...value.path, ...path];
        if (!('fn' in from)) return own(from, whole, inner);
        return all(callersOf(from.fn), call => own(call.arguments[from.index], whole, inner));
      });
    }
    if (ts.isTemplateExpression(node)) {
      const [first, ...rest] = node.templateSpans;
      if (path.length || node.head.text !== '' || !first || !own(first.expression, [], open)) return false;
      const after = tail(first.literal.text, rest, open);
      return after !== undefined && after.every(text => text === '' || (text.startsWith('/') && !escapes(text.slice(1))));
    }
    if (!ts.isCallExpression(node)) return false;
    const [first, ...rest] = node.arguments;
    const local = ts.isIdentifier(node.expression) ? lookup(node.expression) : undefined;
    if (local) return !open.includes(local) && local.held.length === 0 && all(local.fns, fn => all(returned(fn), value => own(value, path, [...open, local])));
    if (path.length) return false;
    if (isNodes(node, ['mkdtemp', 'mkdtempSync'])) return true;
    if (isNodes(node, ['realpath', 'realpathSync'])) return own(first, [], open);
    return isNodes(node, ['join', 'resolve']) && own(first, [], open) && rest.every(part => staysInside(texts(part, [])));
  };
  for (const target of changed) doubt(target);
  /** A link's text is read from the folder the link is in. @param {ts.CallExpression} call */
  const linksInside = call => calleeName(call).startsWith('symlink') && own(call.arguments[1], [], [])
    && call.arguments[0] !== undefined && staysInside(texts(call.arguments[0], []));
  return followed && all(listings, call => own(call.arguments[0], [], []))
    && copies.every(call => own(call.arguments[0], [], []) || linksInside(call));
}
