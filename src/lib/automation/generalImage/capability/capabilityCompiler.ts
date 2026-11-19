/**
 * Zero-dependency recursive-descent parser, static verifier, and canonical AST emitter for
 * `capability-js-v1`.
 *
 * Untrusted capability source is lexed from printable ASCII, parsed into a closed AST with bounded
 * nesting depth, checked for lexical scope and receiver-kind property rules, alpha-renamed so every
 * user binding emits as `u_<n>`, and re-emitted from the AST with canonical spacing, explicit
 * semicolons, braced blocks, and parenthesised sub-expressions. Token glue, HTML/block comment
 * openers, and automatic semicolon insertion tricks cannot survive AST emission.
 *
 * Fail direction: any non-ASCII character, forbidden literal or operator, undeclared or `_`-prefixed
 * identifier, disallowed receiver property, member mutation, deep nesting, or unbraced block throws
 * `CapabilityCompileError` with a 1-based line number and a plain-English reason.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityWorkerSource.ts` wraps the emitted
 * functions in an isolated factory closure with zero runtime names in lexical scope.
 */
import {
  CAPABILITY_HARD_CEILINGS,
  CAPABILITY_STD_REVISION,
  CAPABILITY_STD_REVISION_V1,
  utf8ByteLength,
  type CapabilityStdRevision,
} from './capabilityProtocol';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Language Tables and AST Types               — Ceilings, forbidden/allowed tables, AST types, and CapabilityCompileError.
//   2. Lexer                                       — Punctuation tables, printable-ASCII checks, and tokenizeCapabilitySource.
//   3. Recursive-Descent Parser and Scope Verifier — Lexical scope, property allow-lists, expression/statement/if-chain parsers.
//   4. Static Call-Graph Acyclicity Check          — Iterative call-graph extraction and 3-color DFS rejecting recursion cycles.
//   5. Canonical Emitter and AST Normalization     — Depth-bounded JS emission, AST normalization, and compileCapabilityUnit.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Language Tables and AST Types ──────────────────────────────────────────────────────────────────────────────

export const MAX_CAPABILITY_AST_DEPTH = 64;
export const MAX_CAPABILITY_ELSE_IF_CHAIN = 256;
const MAX_CAPABILITY_EMIT_DEPTH = MAX_CAPABILITY_AST_DEPTH + 8;

export const FORBIDDEN_IDENTIFIERS: ReadonlySet<string> = new Set([
  'var',
  'import', 'export', 'eval', 'Function', 'AsyncFunction', 'GeneratorFunction', 'AsyncGeneratorFunction',
  'async', 'await', 'yield', 'class', 'extends', 'new', 'this', 'super', 'with', 'debugger', 'delete',
  'try', 'catch', 'finally', 'throw', 'void', 'in', 'instanceof', 'typeof', 'switch', 'case', 'default',
  'arguments', 'undefined', 'NaN', 'Infinity',
  'constructor', '__proto__', 'prototype', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__',
  'globalThis', 'self', 'window', 'document', 'frames', 'top', 'parent',
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'Request', 'Response', 'Headers', 'URL', 'URLSearchParams', 'Blob',
  'BroadcastChannel', 'MessageChannel', 'MessagePort', 'Worker', 'SharedWorker', 'ServiceWorker', 'importScripts',
  'indexedDB', 'IDBFactory', 'IDBDatabase', 'caches', 'Cache', 'CacheStorage', 'localStorage', 'sessionStorage', 'cookieStore',
  'navigator', 'location', 'origin', 'Origin', 'history', 'performance', 'Date', 'crypto', 'SubtleCrypto',
  'Atomics', 'SharedArrayBuffer', 'ArrayBuffer', 'DataView', 'Uint8Array', 'Uint8ClampedArray', 'Int8Array',
  'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array',
  'WebAssembly', 'OffscreenCanvas', 'FontFace', 'ImageDecoder', 'createImageBitmap', 'FileReader', 'FileReaderSync', 'FormData',
  'Proxy', 'Reflect', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'RegExp',
  'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'EvalError', 'URIError', 'AggregateError',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'FinalizationRegistry', 'Promise', 'Iterator', 'Intl', 'JSON', 'Math',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask', 'requestAnimationFrame',
  'postMessage', 'onmessage', 'onmessageerror', 'onerror', 'close', 'addEventListener', 'removeEventListener', 'dispatchEvent',
  'structuredClone', 'atob', 'btoa', 'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURI', 'decodeURI', 'encodeURIComponent', 'decodeURIComponent',
  'process', 'Buffer', 'require', 'module', 'exports', '__dirname', '__filename', 'global', 'console',
]);

export const ALLOWED_KEYWORDS: ReadonlySet<string> = new Set([
  'function', 'const', 'let', 'if', 'else', 'for', 'while', 'return', 'break', 'continue', 'true', 'false',
]);

export type CapabilityValueKind =
  | 'photo'
  | 'rasters'
  | 'std'
  | 'typedarray'
  | 'components'
  | 'number'
  | 'boolean'
  | 'void'
  | 'function'
  | 'any';

const PHOTO_VALUE_PROPERTIES: Readonly<Record<string, CapabilityValueKind>> = {
  width: 'number',
  height: 'number',
  rgba: 'typedarray',
};

const RASTERS_VALUE_PROPERTIES: Readonly<Record<string, CapabilityValueKind>> = {
  count: 'number',
  width: 'number',
  height: 'number',
  rgba: 'typedarray',
};

const COMPONENTS_VALUE_PROPERTIES: Readonly<Record<string, CapabilityValueKind>> = {
  count: 'number',
  labels: 'typedarray',
  pixels: 'typedarray',
  minX: 'typedarray',
  minY: 'typedarray',
  maxX: 'typedarray',
  maxY: 'typedarray',
  touchesFrame: 'typedarray',
};

const TYPEDARRAY_VALUE_PROPERTIES: Readonly<Record<string, CapabilityValueKind>> = {
  length: 'number',
};

const TYPEDARRAY_METHOD_RETURNS: Readonly<Record<string, CapabilityValueKind>> = {
  fill: 'typedarray',
  set: 'void',
  subarray: 'typedarray',
};

const STD_V1_METHOD_RETURNS: Readonly<Record<string, CapabilityValueKind>> = {
  u8: 'typedarray',
  i32: 'typedarray',
  f32: 'typedarray',
  f64: 'typedarray',
  min: 'number',
  max: 'number',
  abs: 'number',
  floor: 'number',
  ceil: 'number',
  round: 'number',
  sqrt: 'number',
  imul: 'number',
  clamp: 'number',
  dilate: 'typedarray',
  erode: 'typedarray',
  labelComponents: 'components',
  distanceTransformSq: 'typedarray',
  fill: 'typedarray',
  set: 'void',
  subarray: 'typedarray',
};

const STD_METHOD_RETURNS: Readonly<Record<string, CapabilityValueKind>> = {
  ...STD_V1_METHOD_RETURNS,
  boxFilter: 'typedarray',
  rgbToLuma: 'typedarray',
  thresholdAbove: 'typedarray',
  thresholdBelow: 'typedarray',
  notMask: 'typedarray',
  andMask: 'typedarray',
  orMask: 'typedarray',
  iouMasks: 'number',
  alignPatchSad: 'typedarray',
};

const ALL_VALUE_PROPERTIES: Readonly<Record<string, CapabilityValueKind>> = {
  ...PHOTO_VALUE_PROPERTIES,
  ...RASTERS_VALUE_PROPERTIES,
  ...COMPONENTS_VALUE_PROPERTIES,
  ...TYPEDARRAY_VALUE_PROPERTIES,
};

const ALL_V1_METHOD_RETURNS: Readonly<Record<string, CapabilityValueKind>> = {
  ...STD_V1_METHOD_RETURNS,
  ...TYPEDARRAY_METHOD_RETURNS,
};

const ALL_METHOD_RETURNS: Readonly<Record<string, CapabilityValueKind>> = {
  ...STD_METHOD_RETURNS,
  ...TYPEDARRAY_METHOD_RETURNS,
};

const ALLOWED_V1_DOT_PROPERTIES: ReadonlySet<string> = new Set([
  ...Object.keys(ALL_VALUE_PROPERTIES),
  ...Object.keys(ALL_V1_METHOD_RETURNS),
]);

export const ALLOWED_DOT_PROPERTIES: ReadonlySet<string> = new Set([
  ...Object.keys(ALL_VALUE_PROPERTIES),
  ...Object.keys(ALL_METHOD_RETURNS),
]);

export type CapabilityUnaryOp = '+' | '-' | '!' | '~';
export type CapabilityUpdateOp = '++' | '--';
export type CapabilityBinaryOp =
  | '*' | '/' | '%'
  | '+' | '-'
  | '<<' | '>>' | '>>>'
  | '<' | '<=' | '>' | '>='
  | '===' | '!=='
  | '&' | '^' | '|'
  | '&&' | '||';
export type CapabilityAssignOp =
  | '=' | '+=' | '-=' | '*=' | '/=' | '%='
  | '&=' | '|=' | '^=' | '<<=' | '>>=' | '>>>=';

const ASSIGN_OPS: ReadonlySet<string> = new Set<CapabilityAssignOp>([
  '=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=', '>>>=',
]);

export interface CapabilityToken {
  readonly kind: 'ident' | 'number' | 'punct';
  readonly value: string;
  readonly line: number;
}

export interface CapabilityParamAst {
  readonly originalName: string;
  readonly emittedName: string;
  readonly line: number;
}

export interface CapabilityVarDeclaratorAst {
  readonly originalName: string;
  readonly emittedName: string;
  readonly init: CapabilityExprAst | null;
  readonly line: number;
}

export type CapabilityExprAst =
  | { readonly kind: 'NumberLiteral'; readonly raw: string; readonly value: number; readonly line: number }
  | { readonly kind: 'BooleanLiteral'; readonly value: boolean; readonly line: number }
  | { readonly kind: 'IdentExpr'; readonly originalName: string; readonly emittedName: string; readonly line: number }
  | { readonly kind: 'MemberExpr'; readonly object: CapabilityExprAst; readonly property: string; readonly line: number }
  | { readonly kind: 'IndexExpr'; readonly object: CapabilityExprAst; readonly index: CapabilityExprAst; readonly line: number }
  | {
      readonly kind: 'CallExpr';
      readonly callee:
        | { readonly kind: 'IdentExpr'; readonly originalName: string; readonly emittedName: string; readonly line: number }
        | { readonly kind: 'MemberExpr'; readonly object: CapabilityExprAst; readonly property: string; readonly line: number };
      readonly args: readonly CapabilityExprAst[];
      readonly line: number;
    }
  | { readonly kind: 'UnaryExpr'; readonly operator: CapabilityUnaryOp; readonly argument: CapabilityExprAst; readonly line: number }
  | {
      readonly kind: 'UpdateExpr';
      readonly operator: CapabilityUpdateOp;
      readonly prefix: boolean;
      readonly argument:
        | { readonly kind: 'IdentExpr'; readonly originalName: string; readonly emittedName: string; readonly line: number }
        | { readonly kind: 'IndexExpr'; readonly object: CapabilityExprAst; readonly index: CapabilityExprAst; readonly line: number };
      readonly line: number;
    }
  | {
      readonly kind: 'BinaryExpr';
      readonly operator: CapabilityBinaryOp;
      readonly left: CapabilityExprAst;
      readonly right: CapabilityExprAst;
      readonly line: number;
    }
  | {
      readonly kind: 'ConditionalExpr';
      readonly test: CapabilityExprAst;
      readonly consequent: CapabilityExprAst;
      readonly alternate: CapabilityExprAst;
      readonly line: number;
    }
  | {
      readonly kind: 'AssignExpr';
      readonly operator: CapabilityAssignOp;
      readonly target:
        | { readonly kind: 'IdentExpr'; readonly originalName: string; readonly emittedName: string; readonly line: number }
        | { readonly kind: 'IndexExpr'; readonly object: CapabilityExprAst; readonly index: CapabilityExprAst; readonly line: number };
      readonly value: CapabilityExprAst;
      readonly line: number;
    };

export interface CapabilityBlockStmtAst {
  readonly kind: 'BlockStmt';
  readonly statements: readonly CapabilityStmtAst[];
  readonly injectFuel: boolean;
  readonly line: number;
}

export interface CapabilityVarDeclStmtAst {
  readonly kind: 'VarDeclStmt';
  readonly declKind: 'const' | 'let';
  readonly declarations: readonly CapabilityVarDeclaratorAst[];
  readonly line: number;
}

export interface CapabilityIfBranchAst {
  readonly test: CapabilityExprAst;
  readonly consequent: CapabilityBlockStmtAst;
  readonly line: number;
}

export interface CapabilityIfStmtAst {
  readonly kind: 'IfStmt';
  readonly branches: readonly CapabilityIfBranchAst[];
  readonly elseBlock: CapabilityBlockStmtAst | null;
  readonly line: number;
}

export type CapabilityStmtAst =
  | CapabilityVarDeclStmtAst
  | CapabilityIfStmtAst
  | {
      readonly kind: 'ForStmt';
      readonly init: CapabilityVarDeclStmtAst | CapabilityExprAst | null;
      readonly test: CapabilityExprAst | null;
      readonly update: CapabilityExprAst | null;
      readonly body: CapabilityBlockStmtAst;
      readonly line: number;
    }
  | {
      readonly kind: 'WhileStmt';
      readonly test: CapabilityExprAst;
      readonly body: CapabilityBlockStmtAst;
      readonly line: number;
    }
  | { readonly kind: 'ReturnStmt'; readonly argument: CapabilityExprAst | null; readonly line: number }
  | { readonly kind: 'BreakStmt'; readonly line: number }
  | { readonly kind: 'ContinueStmt'; readonly line: number }
  | { readonly kind: 'ExprStmt'; readonly expression: CapabilityExprAst; readonly line: number };

export interface CapabilityFunctionDeclAst {
  readonly kind: 'FunctionDecl';
  readonly originalName: string;
  readonly emittedName: string;
  readonly params: readonly CapabilityParamAst[];
  readonly body: CapabilityBlockStmtAst;
  readonly line: number;
}

export interface CapabilityProgramAst {
  readonly kind: 'Program';
  readonly expectedEntryName: 'run' | 'reduceSet';
  readonly entryEmittedName: string;
  readonly functions: readonly CapabilityFunctionDeclAst[];
}

export interface CompiledCapabilityUnit {
  readonly code: string;
  readonly entryIdent: string;
  readonly nextVarIndex: number;
  readonly ast: CapabilityProgramAst;
}

export class CapabilityCompileError extends Error {
  readonly line: number;
  readonly reason: string;

  constructor(reason: string, line: number) {
    super(`Line ${line}: ${reason}`);
    this.name = 'CapabilityCompileError';
    this.line = line;
    this.reason = reason;
  }
}

function wrapUnexpectedCompileError(err: unknown): never {
  if (err instanceof CapabilityCompileError) {
    throw err;
  }
  if (err instanceof RangeError) {
    throw new CapabilityCompileError(
      `Maximum syntax nesting depth (${MAX_CAPABILITY_AST_DEPTH}) exceeded.`,
      1,
    );
  }
  throw new CapabilityCompileError('Capability source could not be compiled safely.', 1);
}

// ── 2. Lexer ──────────────────────────────────────────────────────────────────────────────────────────────────────

const MULTI_PUNCT = [
  '>>>=', '===', '!==', '>>>', '<<=', '>>=', '**=', '&&=', '||=', '??=', '...',
  '?.', '<=', '>=', '==', '!=', '&&', '||', '??', '++', '--',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**', '=>',
] as const;

const SINGLE_PUNCT: ReadonlySet<string> = new Set([
  '(', ')', '[', ']', '{', '}', ';', ',', '.', ':', '?',
  '+', '-', '*', '/', '%', '&', '|', '^', '~', '!', '<', '>', '=',
]);

const isAlphaOrIdentStart = (ch: string): boolean =>
  (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$';
const isIdentPart = (ch: string): boolean =>
  isAlphaOrIdentStart(ch) || (ch >= '0' && ch <= '9');
const isDecimalDigit = (ch: string): boolean => ch >= '0' && ch <= '9';
const isHexDigit = (ch: string): boolean =>
  isDecimalDigit(ch) || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
const isPrintableAscii = (code: number): boolean => code >= 0x20 && code <= 0x7e;

export function tokenizeCapabilitySource(
  source: string,
  maxBytes: number = CAPABILITY_HARD_CEILINGS.maxCodeBytes,
): CapabilityToken[] {
  if (typeof source !== 'string' || source.trim().length === 0) {
    throw new CapabilityCompileError('Empty capability source.', 1);
  }
  if (utf8ByteLength(source) > maxBytes) {
    throw new CapabilityCompileError(
      `Capability source exceeds maximum size of ${maxBytes} bytes.`,
      1,
    );
  }

  const tokens: CapabilityToken[] = [];
  let i = 0;
  let line = 1;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === '\r') {
      if (source[i + 1] === '\n') i += 2;
      else i += 1;
      line += 1;
      continue;
    }
    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      i += 1;
      continue;
    }
    const code = ch.charCodeAt(0);
    if (!isPrintableAscii(code)) {
      throw new CapabilityCompileError('Non-ASCII and control characters are forbidden in capability source.', line);
    }
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n' && source[i] !== '\r') {
        const cc = source.charCodeAt(i);
        if (cc !== 0x09 && !isPrintableAscii(cc)) {
          throw new CapabilityCompileError('Non-ASCII and control characters are forbidden in capability source.', line);
        }
        i += 1;
      }
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const openLine = line;
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        const c = source[i]!;
        if (c === '\r') {
          if (source[i + 1] === '\n') i += 2;
          else i += 1;
          line += 1;
          continue;
        }
        if (c === '\n') {
          line += 1;
          i += 1;
          continue;
        }
        const cc = c.charCodeAt(0);
        if (cc !== 0x09 && !isPrintableAscii(cc)) {
          throw new CapabilityCompileError('Non-ASCII and control characters are forbidden in capability source.', line);
        }
        i += 1;
      }
      if (i >= source.length) {
        throw new CapabilityCompileError('Unterminated block comment.', openLine);
      }
      i += 2;
      continue;
    }
    if (ch === '\\') {
      throw new CapabilityCompileError('Backslash escapes are forbidden in capability-js-v1.', line);
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      throw new CapabilityCompileError('String and template literals are forbidden in capability-js-v1.', line);
    }
    if (isAlphaOrIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < source.length && isIdentPart(source[i]!)) i += 1;
      const ident = source.slice(start, i);
      tokens.push({ kind: 'ident', value: ident, line });
      continue;
    }
    if (isDecimalDigit(ch)) {
      const start = i;
      if (ch === '0' && (source[i + 1] === 'x' || source[i + 1] === 'X')) {
        i += 2;
        const hexStart = i;
        while (i < source.length && isHexDigit(source[i]!)) i += 1;
        if (i === hexStart) {
          throw new CapabilityCompileError('Malformed hexadecimal literal.', line);
        }
        if (source[i] === '_') {
          throw new CapabilityCompileError('Numeric separators are forbidden in capability-js-v1.', line);
        }
        if (source[i] === 'n') {
          throw new CapabilityCompileError('BigInt literals are forbidden.', line);
        }
        if (source[i] !== undefined && (isAlphaOrIdentStart(source[i]!) || source[i] === '.')) {
          throw new CapabilityCompileError('Malformed hexadecimal literal.', line);
        }
        const raw = source.slice(start, i);
        const val = Number(raw);
        if (!Number.isSafeInteger(val) || val < 0) {
          throw new CapabilityCompileError('Hexadecimal literal exceeds safe integer range.', line);
        }
        tokens.push({ kind: 'number', value: raw, line });
        continue;
      }
      if (ch === '0' && source[i + 1] !== undefined && /[0-9bBoO_]/.test(source[i + 1]!)) {
        throw new CapabilityCompileError('Octal, binary, and underscore-separated number literals are forbidden.', line);
      }
      while (i < source.length && isDecimalDigit(source[i]!)) i += 1;
      if (source[i] === '_') {
        throw new CapabilityCompileError('Numeric separators are forbidden in capability-js-v1.', line);
      }
      if (source[i] === '.') {
        i += 1;
        const fracStart = i;
        while (i < source.length && isDecimalDigit(source[i]!)) i += 1;
        if (source[i] === '_') {
          throw new CapabilityCompileError('Numeric separators are forbidden in capability-js-v1.', line);
        }
        if (i === fracStart) {
          throw new CapabilityCompileError('Malformed floating-point literal.', line);
        }
      }
      if (source[i] === 'e' || source[i] === 'E') {
        throw new CapabilityCompileError(
          'Scientific notation is forbidden in capability-js-v1; write plain decimal or hexadecimal numbers.',
          line,
        );
      }
      if (source[i] === 'n') {
        throw new CapabilityCompileError('BigInt literals are forbidden.', line);
      }
      if (source[i] !== undefined && (isAlphaOrIdentStart(source[i]!) || source[i] === '.')) {
        throw new CapabilityCompileError('Unexpected character immediately after number literal.', line);
      }
      const raw = source.slice(start, i);
      const val = Number(raw);
      if (!Number.isFinite(val)) {
        throw new CapabilityCompileError('Number literal overflows finite IEEE-754 range.', line);
      }
      tokens.push({ kind: 'number', value: raw, line });
      continue;
    }

    let matched: string | null = null;
    for (let m = 0; m < MULTI_PUNCT.length; m += 1) {
      const mp = MULTI_PUNCT[m]!;
      if (source.startsWith(mp, i)) {
        matched = mp;
        break;
      }
    }
    if (matched !== null) {
      if (matched === '=>') {
        throw new CapabilityCompileError('Arrow functions are forbidden; declare a named function instead.', line);
      }
      if (matched === '?.') {
        throw new CapabilityCompileError('Optional chaining is forbidden in capability-js-v1.', line);
      }
      if (matched === '...') {
        throw new CapabilityCompileError('Spread and rest syntax are forbidden in capability-js-v1.', line);
      }
      if (matched === '??' || matched === '??=') {
        throw new CapabilityCompileError('Nullish coalescing is forbidden in capability-js-v1.', line);
      }
      if (matched === '**' || matched === '**=') {
        throw new CapabilityCompileError('Exponentiation operator is forbidden in capability-js-v1.', line);
      }
      if (matched === '&&=' || matched === '||=') {
        throw new CapabilityCompileError('Logical assignment operators are forbidden in capability-js-v1.', line);
      }
      if (matched === '==' || matched === '!=') {
        throw new CapabilityCompileError('Loose equality is forbidden; use === or !==.', line);
      }
      tokens.push({ kind: 'punct', value: matched, line });
      i += matched.length;
      continue;
    }

    if (SINGLE_PUNCT.has(ch)) {
      tokens.push({ kind: 'punct', value: ch, line });
      i += 1;
      continue;
    }

    throw new CapabilityCompileError(`Unexpected character ${JSON.stringify(ch)}.`, line);
  }

  if (tokens.length === 0) {
    throw new CapabilityCompileError('Empty capability source.', 1);
  }
  return tokens;
}

// ── 3. Recursive-Descent Parser and Scope Verifier ────────────────────────────────────────────────────────────────

interface BindingInfo {
  readonly originalName: string;
  readonly emittedName: string;
  readonly declKind: 'function' | 'param' | 'const' | 'let';
  valueKind: CapabilityValueKind;
}

export interface ParseCapabilityOptions {
  readonly startVarIndex?: number;
  readonly allowEntryAlias?: string;
  readonly maxCodeBytes?: number;
  readonly stdRevision?: CapabilityStdRevision;
}

function checkUserIdentifierAllowed(name: string, line: number, context: string): void {
  if (name.startsWith('_')) {
    throw new CapabilityCompileError(
      `Reserved compiler identifier '${name}' (identifiers starting with '_' are forbidden).`,
      line,
    );
  }
  if (name.includes('$')) {
    throw new CapabilityCompileError(`Identifiers containing '$' are forbidden ('${name}').`, line);
  }
  if (FORBIDDEN_IDENTIFIERS.has(name)) {
    if (name === 'var') {
      throw new CapabilityCompileError("Forbidden keyword 'var'; use 'const' or 'let'.", line);
    }
    throw new CapabilityCompileError(`Forbidden identifier '${name}'.`, line);
  }
  if (ALLOWED_KEYWORDS.has(name)) {
    throw new CapabilityCompileError(`Unexpected keyword '${name}' for ${context}.`, line);
  }
  if (name === 'do') {
    throw new CapabilityCompileError("'do' loops are forbidden in capability-js-v1; use 'for' or 'while'.", line);
  }
}

function lookupValueProperty(receiverKind: CapabilityValueKind, prop: string): CapabilityValueKind | null {
  switch (receiverKind) {
    case 'photo':
      return PHOTO_VALUE_PROPERTIES[prop] ?? null;
    case 'rasters':
      return RASTERS_VALUE_PROPERTIES[prop] ?? null;
    case 'components':
      return COMPONENTS_VALUE_PROPERTIES[prop] ?? null;
    case 'typedarray':
      return TYPEDARRAY_VALUE_PROPERTIES[prop] ?? null;
    case 'any':
      return ALL_VALUE_PROPERTIES[prop] ?? null;
    default:
      return null;
  }
}

function lookupMethodProperty(
  receiverKind: CapabilityValueKind,
  prop: string,
  stdRevision: CapabilityStdRevision,
): CapabilityValueKind | null {
  const stdMethods = stdRevision === CAPABILITY_STD_REVISION_V1 ? STD_V1_METHOD_RETURNS : STD_METHOD_RETURNS;
  const allMethods = stdRevision === CAPABILITY_STD_REVISION_V1 ? ALL_V1_METHOD_RETURNS : ALL_METHOD_RETURNS;
  switch (receiverKind) {
    case 'std':
      return stdMethods[prop] ?? null;
    case 'typedarray':
      return TYPEDARRAY_METHOD_RETURNS[prop] ?? null;
    case 'any':
      return allMethods[prop] ?? null;
    default:
      return null;
  }
}

export function parseCapabilityProgramWithBindings(
  source: string,
  expectedEntryName: 'run' | 'reduceSet',
  options?: ParseCapabilityOptions,
): { readonly ast: CapabilityProgramAst; readonly nextVarIndex: number } {
  try {
    return parseCapabilityProgramWithBindingsInner(source, expectedEntryName, options);
  } catch (err) {
    wrapUnexpectedCompileError(err);
  }
}

function parseCapabilityProgramWithBindingsInner(
  source: string,
  expectedEntryName: 'run' | 'reduceSet',
  options?: ParseCapabilityOptions,
): { readonly ast: CapabilityProgramAst; readonly nextVarIndex: number } {
  const tokens = tokenizeCapabilitySource(source, options?.maxCodeBytes);
  const stdRevision: CapabilityStdRevision = options?.stdRevision ?? CAPABILITY_STD_REVISION;
  const allowedDotProperties = stdRevision === CAPABILITY_STD_REVISION_V1
    ? ALLOWED_V1_DOT_PROPERTIES
    : ALLOWED_DOT_PROPERTIES;
  let pos = 0;
  let depth = 0;
  let loopDepth = 0;
  let nextVar = options?.startVarIndex ?? 0;

  const scopes: Array<Map<string, BindingInfo>> = [new Map<string, BindingInfo>()];
  const functionReturnKinds = new Map<string, CapabilityValueKind>();

  const enterDepth = (line: number): void => {
    depth += 1;
    if (depth > MAX_CAPABILITY_AST_DEPTH) {
      throw new CapabilityCompileError(
        `Maximum syntax nesting depth (${MAX_CAPABILITY_AST_DEPTH}) exceeded.`,
        line,
      );
    }
  };
  const leaveDepth = (): void => {
    depth -= 1;
  };

  const peek = (offset = 0): CapabilityToken | undefined => tokens[pos + offset];
  const currentLine = (): number => peek()?.line ?? tokens[tokens.length - 1]!.line;

  const consume = (): CapabilityToken => {
    const tok = tokens[pos];
    if (!tok) {
      throw new CapabilityCompileError('Unexpected end of capability source.', currentLine());
    }
    pos += 1;
    return tok;
  };

  const expectPunct = (ch: string, reason?: string): CapabilityToken => {
    const tok = peek();
    if (!tok || tok.kind !== 'punct' || tok.value !== ch) {
      throw new CapabilityCompileError(
        reason ?? `Expected '${ch}', got ${tok ? `'${tok.value}'` : 'end of source'}.`,
        tok?.line ?? currentLine(),
      );
    }
    pos += 1;
    return tok;
  };

  const resolveBinding = (name: string): BindingInfo | null => {
    for (let s = scopes.length - 1; s >= 0; s -= 1) {
      const found = scopes[s]!.get(name);
      if (found) return found;
    }
    return null;
  };

  const declareBinding = (
    originalName: string,
    declKind: BindingInfo['declKind'],
    valueKind: CapabilityValueKind,
    line: number,
  ): BindingInfo => {
    const cur = scopes[scopes.length - 1]!;
    if (cur.has(originalName)) {
      throw new CapabilityCompileError(`Duplicate declaration '${originalName}' in the same scope.`, line);
    }
    const info: BindingInfo = {
      originalName,
      emittedName: `u_${nextVar++}`,
      declKind,
      valueKind,
    };
    cur.set(originalName, info);
    return info;
  };

  // Pre-pass at top level: register all top-level FunctionDeclarations so helpers can be called in any order,
  // and reject any top-level statement that is not `function <name>(...) { ... }`.
  interface RawFnHeader {
    readonly name: string;
    readonly binding: BindingInfo;
    readonly startPos: number;
    readonly isEntry: boolean;
  }
  const topHeaders: RawFnHeader[] = [];
  let entryBinding: BindingInfo | null = null;

  {
    let scan = 0;
    while (scan < tokens.length) {
      const tok = tokens[scan]!;
      if (tok.kind !== 'ident' || tok.value !== 'function') {
        throw new CapabilityCompileError(
          `Only 'function' declarations are allowed at top level (unexpected '${tok.value}').`,
          tok.line,
        );
      }
      const nameTok = tokens[scan + 1];
      if (!nameTok || nameTok.kind !== 'ident') {
        throw new CapabilityCompileError('Expected function name after \'function\'.', nameTok?.line ?? tok.line);
      }
      checkUserIdentifierAllowed(nameTok.value, nameTok.line, 'function name');
      const binding = declareBinding(nameTok.value, 'function', 'function', nameTok.line);
      const isEntry = nameTok.value === expectedEntryName
        || (options?.allowEntryAlias !== undefined && nameTok.value === options.allowEntryAlias);
      if (isEntry) {
        entryBinding = binding;
      }
      functionReturnKinds.set(nameTok.value, 'any');
      topHeaders.push({ name: nameTok.value, binding, startPos: scan, isEntry });

      // Skip past parameter list and balanced `{ ... }` body to locate next top-level declaration
      let p = scan + 2;
      if (tokens[p]?.kind !== 'punct' || tokens[p]?.value !== '(') {
        throw new CapabilityCompileError(`Expected '(' after 'function ${nameTok.value}'.`, tokens[p]?.line ?? nameTok.line);
      }
      let paren = 0;
      while (p < tokens.length) {
        const t = tokens[p]!;
        if (t.kind === 'punct' && t.value === '(') paren += 1;
        else if (t.kind === 'punct' && t.value === ')') {
          paren -= 1;
          if (paren === 0) {
            p += 1;
            break;
          }
        }
        p += 1;
      }
      if (paren !== 0) {
        throw new CapabilityCompileError(`Unclosed '(' in parameter list of 'function ${nameTok.value}'.`, nameTok.line);
      }
      if (tokens[p]?.kind !== 'punct' || tokens[p]?.value !== '{') {
        throw new CapabilityCompileError('Loop and function bodies must use explicit braces { ... }.', tokens[p]?.line ?? tok.line);
      }
      let brace = 0;
      const openBraceLine = tokens[p]!.line;
      while (p < tokens.length) {
        const t = tokens[p]!;
        if (t.kind === 'punct' && t.value === '{') brace += 1;
        else if (t.kind === 'punct' && t.value === '}') {
          brace -= 1;
          if (brace === 0) {
            p += 1;
            break;
          }
        }
        p += 1;
      }
      if (brace !== 0) {
        throw new CapabilityCompileError("Unclosed delimiter '{'.", openBraceLine);
      }
      scan = p;
    }
  }

  if (!entryBinding) {
    throw new CapabilityCompileError(`Capability source must declare 'function ${expectedEntryName}(...)'.`, 1);
  }

  interface ParsedExpr {
    readonly node: CapabilityExprAst;
    readonly valueKind: CapabilityValueKind;
  }

  const assertNotBareMethodOrFunction = (expr: ParsedExpr): void => {
    if (expr.node.kind === 'IdentExpr') {
      const b = resolveBinding(expr.node.originalName);
      if (b?.declKind === 'function') {
        throw new CapabilityCompileError(
          `Function '${expr.node.originalName}' must be called directly and cannot be used as a value.`,
          expr.node.line,
        );
      }
    }
  };

  function parseExpression(): ParsedExpr {
    enterDepth(currentLine());
    try {
      return parseAssignment();
    } finally {
      leaveDepth();
    }
  }

  function parseAssignment(): ParsedExpr {
    const lhs = parseConditional();
    const next = peek();
    if (next && next.kind === 'punct' && ASSIGN_OPS.has(next.value)) {
      const opTok = consume();
      const op = opTok.value as CapabilityAssignOp;
      if (lhs.node.kind === 'MemberExpr') {
        throw new CapabilityCompileError(`Cannot assign to or mutate property '.${lhs.node.property}'.`, lhs.node.line);
      }
      if (lhs.node.kind !== 'IdentExpr' && lhs.node.kind !== 'IndexExpr') {
        throw new CapabilityCompileError('Invalid assignment target; assign only to a local variable or local[index].', opTok.line);
      }
      if (lhs.node.kind === 'IdentExpr') {
        const binding = resolveBinding(lhs.node.originalName);
        if (!binding || binding.declKind === 'function') {
          throw new CapabilityCompileError(`Cannot assign to function '${lhs.node.originalName}'.`, lhs.node.line);
        }
        if (binding.declKind === 'const') {
          throw new CapabilityCompileError(`Cannot reassign 'const ${lhs.node.originalName}'.`, opTok.line);
        }
        enterDepth(opTok.line);
        try {
          const rhs = parseAssignment();
          assertNotBareMethodOrFunction(rhs);
          if (op === '=' && binding.valueKind !== rhs.valueKind) {
            binding.valueKind = binding.valueKind === 'any' ? rhs.valueKind : 'any';
          }
          return {
            node: { kind: 'AssignExpr', operator: op, target: lhs.node, value: rhs.node, line: opTok.line },
            valueKind: op === '=' ? rhs.valueKind : 'number',
          };
        } finally {
          leaveDepth();
        }
      }
      // IndexExpr target: must be `local[index]` on a local variable of typedarray/any kind
      if (lhs.node.object.kind !== 'IdentExpr') {
        throw new CapabilityCompileError(
          'Indexed assignment target must be a local typed-array variable (local[index]).',
          lhs.node.line,
        );
      }
      const arrBinding = resolveBinding(lhs.node.object.originalName);
      if (!arrBinding || (arrBinding.valueKind !== 'typedarray' && arrBinding.valueKind !== 'any')) {
        throw new CapabilityCompileError(
          `Indexed assignment requires a typed-array variable ('${lhs.node.object.originalName}').`,
          lhs.node.line,
        );
      }
      enterDepth(opTok.line);
      try {
        const rhs = parseAssignment();
        assertNotBareMethodOrFunction(rhs);
        return {
          node: { kind: 'AssignExpr', operator: op, target: lhs.node, value: rhs.node, line: opTok.line },
          valueKind: 'number',
        };
      } finally {
        leaveDepth();
      }
    }
    return lhs;
  }

  function parseConditional(): ParsedExpr {
    const test = parseLogicalOr();
    const q = peek();
    if (q && q.kind === 'punct' && q.value === '?') {
      const qTok = consume();
      assertNotBareMethodOrFunction(test);
      enterDepth(qTok.line);
      try {
        const consequent = parseAssignment();
        assertNotBareMethodOrFunction(consequent);
        expectPunct(':', "Incomplete ternary '?' expression: expected ':'.");
        const alternate = parseAssignment();
        assertNotBareMethodOrFunction(alternate);
        const mergedKind = consequent.valueKind === alternate.valueKind ? consequent.valueKind : 'any';
        return {
          node: {
            kind: 'ConditionalExpr',
            test: test.node,
            consequent: consequent.node,
            alternate: alternate.node,
            line: qTok.line,
          },
          valueKind: mergedKind,
        };
      } finally {
        leaveDepth();
      }
    }
    return test;
  }

  function parseBinaryTier(
    nextTier: () => ParsedExpr,
    ops: ReadonlySet<CapabilityBinaryOp>,
    resultKind: 'number' | 'boolean' | 'preserve',
  ): ParsedExpr {
    let left = nextTier();
    let opsEntered = 0;
    try {
      while (true) {
        const tok = peek();
        if (!tok || tok.kind !== 'punct' || !ops.has(tok.value as CapabilityBinaryOp)) break;
        const opTok = consume();
        // Each chained binary operator adds one real AST level and one pair of emitted parentheses,
        // so left-deep chains must count against MAX_CAPABILITY_AST_DEPTH just like explicit nesting.
        enterDepth(opTok.line);
        opsEntered += 1;
        assertNotBareMethodOrFunction(left);
        const right = nextTier();
        assertNotBareMethodOrFunction(right);
        const outKind: CapabilityValueKind = resultKind === 'preserve'
          ? (left.valueKind === right.valueKind ? left.valueKind : 'any')
          : resultKind;
        left = {
          node: {
            kind: 'BinaryExpr',
            operator: opTok.value as CapabilityBinaryOp,
            left: left.node,
            right: right.node,
            line: opTok.line,
          },
          valueKind: outKind,
        };
      }
      return left;
    } finally {
      for (let i = 0; i < opsEntered; i += 1) {
        leaveDepth();
      }
    }
  }

  const OR_OPS: ReadonlySet<CapabilityBinaryOp> = new Set(['||']);
  const AND_OPS: ReadonlySet<CapabilityBinaryOp> = new Set(['&&']);
  const BIT_OR_OPS: ReadonlySet<CapabilityBinaryOp> = new Set(['|']);
  const BIT_XOR_OPS: ReadonlySet<CapabilityBinaryOp> = new Set(['^']);
  const BIT_AND_OPS: ReadonlySet<CapabilityBinaryOp> = new Set(['&']);
  const EQ_OPS: ReadonlySet<CapabilityBinaryOp> = new Set(['===', '!==']);
  const REL_OPS: ReadonlySet<CapabilityBinaryOp> = new Set(['<', '<=', '>', '>=']);
  const SHIFT_OPS: ReadonlySet<CapabilityBinaryOp> = new Set(['<<', '>>', '>>>']);
  const ADD_OPS: ReadonlySet<CapabilityBinaryOp> = new Set(['+', '-']);
  const MUL_OPS: ReadonlySet<CapabilityBinaryOp> = new Set(['*', '/', '%']);

  const parseLogicalOr = (): ParsedExpr => parseBinaryTier(parseLogicalAnd, OR_OPS, 'boolean');
  const parseLogicalAnd = (): ParsedExpr => parseBinaryTier(parseBitwiseOr, AND_OPS, 'boolean');
  const parseBitwiseOr = (): ParsedExpr => parseBinaryTier(parseBitwiseXor, BIT_OR_OPS, 'number');
  const parseBitwiseXor = (): ParsedExpr => parseBinaryTier(parseBitwiseAnd, BIT_XOR_OPS, 'number');
  const parseBitwiseAnd = (): ParsedExpr => parseBinaryTier(parseEquality, BIT_AND_OPS, 'number');
  const parseEquality = (): ParsedExpr => parseBinaryTier(parseRelational, EQ_OPS, 'boolean');
  const parseRelational = (): ParsedExpr => parseBinaryTier(parseShift, REL_OPS, 'boolean');
  const parseShift = (): ParsedExpr => parseBinaryTier(parseAdditive, SHIFT_OPS, 'number');
  const parseAdditive = (): ParsedExpr => parseBinaryTier(parseMultiplicative, ADD_OPS, 'number');
  const parseMultiplicative = (): ParsedExpr => parseBinaryTier(parseUnary, MUL_OPS, 'number');

  function validateUpdateTarget(
    target: ParsedExpr,
    opLine: number,
  ): Extract<CapabilityExprAst, { kind: 'IdentExpr' | 'IndexExpr' }> {
    if (target.node.kind === 'MemberExpr') {
      throw new CapabilityCompileError(
        `Cannot assign to or mutate property '.${target.node.property}'.`,
        target.node.line,
      );
    }
    if (target.node.kind === 'IdentExpr') {
      const binding = resolveBinding(target.node.originalName);
      if (!binding || binding.declKind === 'function' || binding.declKind === 'const') {
        throw new CapabilityCompileError(
          `Cannot increment or decrement '${target.node.originalName}'.`,
          opLine,
        );
      }
      return target.node;
    }
    if (target.node.kind === 'IndexExpr') {
      if (target.node.object.kind !== 'IdentExpr') {
        throw new CapabilityCompileError(
          'Indexed update target must be a local typed-array variable (local[index]).',
          target.node.line,
        );
      }
      const arrBinding = resolveBinding(target.node.object.originalName);
      if (!arrBinding || (arrBinding.valueKind !== 'typedarray' && arrBinding.valueKind !== 'any')) {
        throw new CapabilityCompileError(
          `Indexed update requires a typed-array variable ('${target.node.object.originalName}').`,
          target.node.line,
        );
      }
      return target.node;
    }
    throw new CapabilityCompileError(
      'Invalid increment/decrement target; only a local variable or local[index] may be mutated.',
      opLine,
    );
  }

  function parseUnary(): ParsedExpr {
    const tok = peek();
    if (tok && tok.kind === 'punct') {
      if (tok.value === '++' || tok.value === '--') {
        const opTok = consume();
        enterDepth(opTok.line);
        try {
          const arg = parsePostfix();
          const checkedTarget = validateUpdateTarget(arg, opTok.line);
          return {
            node: {
              kind: 'UpdateExpr',
              operator: opTok.value as CapabilityUpdateOp,
              prefix: true,
              argument: checkedTarget,
              line: opTok.line,
            },
            valueKind: 'number',
          };
        } finally {
          leaveDepth();
        }
      }
      if (tok.value === '+' || tok.value === '-' || tok.value === '!' || tok.value === '~') {
        const opTok = consume();
        enterDepth(opTok.line);
        try {
          const arg = parseUnary();
          assertNotBareMethodOrFunction(arg);
          return {
            node: {
              kind: 'UnaryExpr',
              operator: opTok.value as CapabilityUnaryOp,
              argument: arg.node,
              line: opTok.line,
            },
            valueKind: opTok.value === '!' ? 'boolean' : 'number',
          };
        } finally {
          leaveDepth();
        }
      }
    }
    return parsePostfix();
  }

  function parsePostfix(): ParsedExpr {
    let expr = parsePrimary();
    let stepsEntered = 0;

    try {
      while (true) {
        const next = peek();
        if (!next || next.kind !== 'punct') break;

        if (next.value === '.') {
          const dotTok = consume();
          enterDepth(dotTok.line);
          stepsEntered += 1;
          assertNotBareMethodOrFunction(expr);
          const propTok = peek();
          if (!propTok || propTok.kind !== 'ident') {
            throw new CapabilityCompileError(
              'Dot operator must be followed by an allowed property name.',
              dotTok.line,
            );
          }
          consume();
          const prop = propTok.value;
          if (!allowedDotProperties.has(prop)) {
            throw new CapabilityCompileError(`Disallowed property access '.${prop}'.`, propTok.line);
          }

          const afterProp = peek();
          // Check mutation immediately so `std.u8 = ...` or `++photo.width` produces a clear property-mutation message.
          if (afterProp && afterProp.kind === 'punct' && (ASSIGN_OPS.has(afterProp.value) || afterProp.value === '++' || afterProp.value === '--')) {
            throw new CapabilityCompileError(`Cannot assign to or mutate property '.${prop}'.`, propTok.line);
          }

          if (afterProp && afterProp.kind === 'punct' && afterProp.value === '(') {
            const methodReturn = lookupMethodProperty(expr.valueKind, prop, stdRevision);
            if (methodReturn === null) {
              throw new CapabilityCompileError(
                `Disallowed method call '.${prop}(...)' on receiver of kind '${expr.valueKind}'.`,
                propTok.line,
              );
            }
            const openParen = consume();
            const args: CapabilityExprAst[] = [];
            if (!(peek()?.kind === 'punct' && peek()?.value === ')')) {
              while (true) {
                const arg = parseExpression();
                assertNotBareMethodOrFunction(arg);
                args.push(arg.node);
                if (peek()?.kind === 'punct' && peek()?.value === ',') {
                  consume();
                  continue;
                }
                break;
              }
            }
            expectPunct(')', `Expected ')' after arguments to '.${prop}(...)'.`);
            expr = {
              node: {
                kind: 'CallExpr',
                callee: { kind: 'MemberExpr', object: expr.node, property: prop, line: propTok.line },
                args,
                line: openParen.line,
              },
              valueKind: methodReturn,
            };
            continue;
          }

          // Value property read (`photo.width`, `photo.rgba`, `cc.labels`, `arr.length`, ...)
          const valKind = lookupValueProperty(expr.valueKind, prop);
          if (valKind === null) {
            throw new CapabilityCompileError(
              `Disallowed property access '.${prop}' on receiver of kind '${expr.valueKind}'.`,
              propTok.line,
            );
          }
          expr = {
            node: { kind: 'MemberExpr', object: expr.node, property: prop, line: propTok.line },
            valueKind: valKind,
          };
          continue;
        }

        if (next.value === '[') {
          const bracketTok = consume();
          enterDepth(bracketTok.line);
          stepsEntered += 1;
          assertNotBareMethodOrFunction(expr);
          if (expr.valueKind !== 'typedarray' && expr.valueKind !== 'any') {
            throw new CapabilityCompileError(
              `Bracket indexing requires a typed array (got '${expr.valueKind}').`,
              bracketTok.line,
            );
          }
          const indexExpr = parseExpression();
          assertNotBareMethodOrFunction(indexExpr);
          expectPunct(']', "Expected ']' after array index expression.");
          expr = {
            node: { kind: 'IndexExpr', object: expr.node, index: indexExpr.node, line: bracketTok.line },
            valueKind: 'number',
          };
          continue;
        }

        if (next.value === '(') {
          const openParen = consume();
          enterDepth(openParen.line);
          stepsEntered += 1;
          if (expr.node.kind !== 'IdentExpr') {
            throw new CapabilityCompileError(
              'Only named functions and allowed std/typed-array methods may be called.',
              openParen.line,
            );
          }
          const fnBinding = resolveBinding(expr.node.originalName);
          if (!fnBinding || fnBinding.declKind !== 'function') {
            throw new CapabilityCompileError(
              `'${expr.node.originalName}' is not a declared function.`,
              openParen.line,
            );
          }
          const args: CapabilityExprAst[] = [];
          if (!(peek()?.kind === 'punct' && peek()?.value === ')')) {
            while (true) {
              const arg = parseExpression();
              assertNotBareMethodOrFunction(arg);
              args.push(arg.node);
              if (peek()?.kind === 'punct' && peek()?.value === ',') {
                consume();
                continue;
              }
              break;
            }
          }
          expectPunct(')', `Expected ')' after arguments to '${expr.node.originalName}(...)'.`);
          expr = {
            node: {
              kind: 'CallExpr',
              callee: expr.node,
              args,
              line: openParen.line,
            },
            valueKind: functionReturnKinds.get(expr.node.originalName) ?? 'any',
          };
          continue;
        }

        if (next.value === '++' || next.value === '--') {
          const opTok = consume();
          enterDepth(opTok.line);
          stepsEntered += 1;
          const checkedTarget = validateUpdateTarget(expr, opTok.line);
          expr = {
            node: {
              kind: 'UpdateExpr',
              operator: opTok.value as CapabilityUpdateOp,
              prefix: false,
              argument: checkedTarget,
              line: opTok.line,
            },
            valueKind: 'number',
          };
          continue;
        }

        break;
      }

      return expr;
    } finally {
      for (let i = 0; i < stepsEntered; i += 1) {
        leaveDepth();
      }
    }
  }

  function parsePrimary(): ParsedExpr {
    const tok = peek();
    if (!tok) {
      throw new CapabilityCompileError('Unexpected end of capability source in expression.', currentLine());
    }

    if (tok.kind === 'number') {
      consume();
      return {
        node: { kind: 'NumberLiteral', raw: tok.value, value: Number(tok.value), line: tok.line },
        valueKind: 'number',
      };
    }

    if (tok.kind === 'ident') {
      if (tok.value === 'true' || tok.value === 'false') {
        consume();
        return {
          node: { kind: 'BooleanLiteral', value: tok.value === 'true', line: tok.line },
          valueKind: 'boolean',
        };
      }
      if (tok.value === 'function') {
        throw new CapabilityCompileError(
          'Function expressions are forbidden; declare named functions at top level.',
          tok.line,
        );
      }
      checkUserIdentifierAllowed(tok.value, tok.line, 'identifier');
      consume();
      const binding = resolveBinding(tok.value);
      if (!binding) {
        throw new CapabilityCompileError(`Undeclared identifier '${tok.value}'.`, tok.line);
      }
      return {
        node: {
          kind: 'IdentExpr',
          originalName: tok.value,
          emittedName: binding.emittedName,
          line: tok.line,
        },
        valueKind: binding.valueKind,
      };
    }

    if (tok.kind === 'punct') {
      if (tok.value === '(') {
        consume();
        const inner = parseExpression();
        assertNotBareMethodOrFunction(inner);
        expectPunct(')', "Expected ')' to close parenthesised expression.");
        return inner;
      }
      if (tok.value === '{') {
        throw new CapabilityCompileError(
          'Object literals and bare blocks are forbidden in capability-js-v1.',
          tok.line,
        );
      }
      if (tok.value === '[') {
        throw new CapabilityCompileError(
          'Array literals are forbidden; allocate typed buffers via std.u8/i32/f32/f64.',
          tok.line,
        );
      }
      if (tok.value === '/' || tok.value === '/=') {
        throw new CapabilityCompileError(
          "Regular expression literals are forbidden; '/' is division only.",
          tok.line,
        );
      }
      if (tok.value === ':') {
        throw new CapabilityCompileError(
          "':' is only allowed in ternary '? :' expressions; labels and object literals are forbidden.",
          tok.line,
        );
      }
    }

    throw new CapabilityCompileError(`Unexpected token '${tok.value}' in expression.`, tok.line);
  }

  function parseVarDeclaration(requireSemicolon: boolean): CapabilityVarDeclStmtAst {
    const kwTok = consume();
    const declKind = kwTok.value as 'const' | 'let';
    const declarations: CapabilityVarDeclaratorAst[] = [];

    while (true) {
      const nameTok = peek();
      if (!nameTok || nameTok.kind !== 'ident') {
        throw new CapabilityCompileError(
          `Expected variable name in '${declKind}' declaration.`,
          nameTok?.line ?? kwTok.line,
        );
      }
      checkUserIdentifierAllowed(nameTok.value, nameTok.line, `variable in '${declKind}' declaration`);
      consume();

      let init: CapabilityExprAst | null = null;
      let initKind: CapabilityValueKind = 'any';
      if (peek()?.kind === 'punct' && peek()?.value === '=') {
        consume();
        const parsedInit = parseExpression();
        assertNotBareMethodOrFunction(parsedInit);
        init = parsedInit.node;
        initKind = parsedInit.valueKind;
      } else if (declKind === 'const') {
        throw new CapabilityCompileError(`'const ${nameTok.value}' must be initialized.`, nameTok.line);
      }

      const binding = declareBinding(nameTok.value, declKind, initKind, nameTok.line);
      declarations.push({
        originalName: nameTok.value,
        emittedName: binding.emittedName,
        init,
        line: nameTok.line,
      });

      if (peek()?.kind === 'punct' && peek()?.value === ',') {
        consume();
        continue;
      }
      break;
    }

    if (requireSemicolon) {
      expectPunct(';', `Expected ';' after '${declKind}' declaration.`);
    }

    return {
      kind: 'VarDeclStmt',
      declKind,
      declarations,
      line: kwTok.line,
    };
  }

  function parseBlock(injectFuel: boolean, reason: string): CapabilityBlockStmtAst {
    const openTok = expectPunct('{', reason);
    enterDepth(openTok.line);
    scopes.push(new Set() as unknown as Map<string, BindingInfo>);
    scopes[scopes.length - 1] = new Map<string, BindingInfo>();
    try {
      const statements: CapabilityStmtAst[] = [];
      while (peek() && !(peek()!.kind === 'punct' && peek()!.value === '}')) {
        statements.push(parseStatement());
      }
      expectPunct('}', "Unclosed delimiter '{'.");
      return {
        kind: 'BlockStmt',
        statements,
        injectFuel,
        line: openTok.line,
      };
    } finally {
      scopes.pop();
      leaveDepth();
    }
  }

  function parseIfStatement(): CapabilityIfStmtAst {
    const firstIfTok = consume();
    // Count the entire `if / else if / else` chain as one nesting level while capping chain length.
    enterDepth(firstIfTok.line);
    try {
      const branches: CapabilityIfBranchAst[] = [];
      let branchLine = firstIfTok.line;
      let elseBlock: CapabilityBlockStmtAst | null = null;

      while (true) {
        expectPunct('(', "'if' must be followed by '('.");
        const test = parseExpression();
        assertNotBareMethodOrFunction(test);
        expectPunct(')', "Expected ')' after 'if' condition.");
        const consequent = parseBlock(false, "'if' bodies must use explicit braces { ... }.");
        branches.push({
          test: test.node,
          consequent,
          line: branchLine,
        });

        if (!(peek()?.kind === 'ident' && peek()?.value === 'else')) {
          break;
        }
        const elseTok = consume();
        if (peek()?.kind === 'ident' && peek()?.value === 'if') {
          const nextIfTok = consume();
          if (branches.length >= MAX_CAPABILITY_ELSE_IF_CHAIN) {
            throw new CapabilityCompileError(
              `Maximum else-if chain length (${MAX_CAPABILITY_ELSE_IF_CHAIN}) exceeded.`,
              nextIfTok.line,
            );
          }
          branchLine = nextIfTok.line;
          continue;
        }
        if (peek()?.kind !== 'punct' || peek()?.value !== '{') {
          throw new CapabilityCompileError("'else' body must use explicit braces { ... }.", elseTok.line);
        }
        elseBlock = parseBlock(false, "'else' body must use explicit braces { ... }.");
        break;
      }

      return {
        kind: 'IfStmt',
        branches,
        elseBlock,
        line: firstIfTok.line,
      };
    } finally {
      leaveDepth();
    }
  }

  function parseForStatement(): CapabilityStmtAst {
    const forTok = consume();
    enterDepth(forTok.line);
    scopes.push(new Map<string, BindingInfo>());
    loopDepth += 1;
    try {
      expectPunct('(', "'for' must be followed by '('.");
      let init: CapabilityVarDeclStmtAst | CapabilityExprAst | null = null;
      if (!(peek()?.kind === 'punct' && peek()?.value === ';')) {
        if (peek()?.kind === 'ident' && (peek()?.value === 'let' || peek()?.value === 'const')) {
          init = parseVarDeclaration(false);
        } else {
          const initExpr = parseExpression();
          assertNotBareMethodOrFunction(initExpr);
          init = initExpr.node;
        }
      }
      expectPunct(';', "Expected ';' after 'for' initializer.");

      let test: CapabilityExprAst | null = null;
      if (!(peek()?.kind === 'punct' && peek()?.value === ';')) {
        const testExpr = parseExpression();
        assertNotBareMethodOrFunction(testExpr);
        test = testExpr.node;
      }
      expectPunct(';', "Expected ';' after 'for' condition.");

      let update: CapabilityExprAst | null = null;
      if (!(peek()?.kind === 'punct' && peek()?.value === ')')) {
        const updExpr = parseExpression();
        assertNotBareMethodOrFunction(updExpr);
        update = updExpr.node;
      }
      expectPunct(')', "Expected ')' after 'for' clauses.");

      if (peek()?.kind !== 'punct' || peek()?.value !== '{') {
        throw new CapabilityCompileError('Loop and function bodies must use explicit braces { ... }.', forTok.line);
      }
      const body = parseBlock(true, 'Loop and function bodies must use explicit braces { ... }.');
      return {
        kind: 'ForStmt',
        init,
        test,
        update,
        body,
        line: forTok.line,
      };
    } finally {
      loopDepth -= 1;
      scopes.pop();
      leaveDepth();
    }
  }

  function parseWhileStatement(): CapabilityStmtAst {
    const whileTok = consume();
    enterDepth(whileTok.line);
    loopDepth += 1;
    try {
      expectPunct('(', "'while' must be followed by '('.");
      const test = parseExpression();
      assertNotBareMethodOrFunction(test);
      expectPunct(')', "Expected ')' after 'while' condition.");
      if (peek()?.kind !== 'punct' || peek()?.value !== '{') {
        throw new CapabilityCompileError('Loop and function bodies must use explicit braces { ... }.', whileTok.line);
      }
      const body = parseBlock(true, 'Loop and function bodies must use explicit braces { ... }.');
      return {
        kind: 'WhileStmt',
        test: test.node,
        body,
        line: whileTok.line,
      };
    } finally {
      loopDepth -= 1;
      leaveDepth();
    }
  }

  function parseStatement(): CapabilityStmtAst {
    const tok = peek();
    if (!tok) {
      throw new CapabilityCompileError('Unexpected end of capability source.', currentLine());
    }

    if (tok.kind === 'punct' && tok.value === '{') {
      throw new CapabilityCompileError('Object literals and bare blocks are forbidden in capability-js-v1.', tok.line);
    }
    if (tok.kind === 'punct' && tok.value === ';') {
      throw new CapabilityCompileError('Empty statements are forbidden in capability-js-v1.', tok.line);
    }

    if (tok.kind === 'ident') {
      if (tok.value === 'const' || tok.value === 'let') {
        return parseVarDeclaration(true);
      }
      if (tok.value === 'if') {
        return parseIfStatement();
      }
      if (tok.value === 'for') {
        return parseForStatement();
      }
      if (tok.value === 'while') {
        return parseWhileStatement();
      }
      if (tok.value === 'do') {
        throw new CapabilityCompileError("'do' loops are forbidden in capability-js-v1; use 'for' or 'while'.", tok.line);
      }
      if (tok.value === 'else') {
        throw new CapabilityCompileError("'else' must immediately follow a braced 'if { ... }' block.", tok.line);
      }
      if (tok.value === 'function') {
        throw new CapabilityCompileError('Nested function declarations are forbidden; declare helper functions at top level.', tok.line);
      }
      if (tok.value === 'return') {
        const retTok = consume();
        const next = peek();
        if (next && next.kind === 'punct' && next.value === ';') {
          consume();
          return { kind: 'ReturnStmt', argument: null, line: retTok.line };
        }
        if (!next || next.line > retTok.line) {
          throw new CapabilityCompileError(
            "Line break after 'return' is forbidden (automatic semicolon insertion hazard); write 'return;' or keep the expression on the same line.",
            retTok.line,
          );
        }
        const arg = parseExpression();
        assertNotBareMethodOrFunction(arg);
        expectPunct(';', "Expected ';' after 'return' expression.");
        return { kind: 'ReturnStmt', argument: arg.node, line: retTok.line };
      }
      if (tok.value === 'break') {
        const brkTok = consume();
        if (loopDepth <= 0) {
          throw new CapabilityCompileError("'break' is only allowed inside a loop.", brkTok.line);
        }
        expectPunct(';', "'break' labels are forbidden; follow 'break' immediately with ';'.");
        return { kind: 'BreakStmt', line: brkTok.line };
      }
      if (tok.value === 'continue') {
        const contTok = consume();
        if (loopDepth <= 0) {
          throw new CapabilityCompileError("'continue' is only allowed inside a loop.", contTok.line);
        }
        expectPunct(';', "'continue' labels are forbidden; follow 'continue' immediately with ';'.");
        return { kind: 'ContinueStmt', line: contTok.line };
      }
      if (tok.value === 'var') {
        throw new CapabilityCompileError("Forbidden keyword 'var'; use 'const' or 'let'.", tok.line);
      }
      // Reject statement labels (`label: for ...`) before general expression parsing
      if (peek(1)?.kind === 'punct' && peek(1)?.value === ':') {
        throw new CapabilityCompileError(
          "':' is only allowed in ternary '? :' expressions; labels and object literals are forbidden.",
          peek(1)!.line,
        );
      }
    }

    const expr = parseExpression();
    assertNotBareMethodOrFunction(expr);
    expectPunct(';', "Expected ';' after expression statement.");
    return { kind: 'ExprStmt', expression: expr.node, line: expr.node.line };
  }

  const functions: CapabilityFunctionDeclAst[] = [];
  for (let fIdx = 0; fIdx < topHeaders.length; fIdx += 1) {
    const hdr = topHeaders[fIdx]!;
    pos = hdr.startPos;
    const fnTok = consume(); // 'function'
    consume(); // fnName
    expectPunct('(');

    scopes.push(new Map<string, BindingInfo>());
    try {
      const params: CapabilityParamAst[] = [];
      if (!(peek()?.kind === 'punct' && peek()?.value === ')')) {
        let pIndex = 0;
        while (true) {
          const pt = peek();
          if (!pt || pt.kind !== 'ident') {
            throw new CapabilityCompileError('Expected parameter name.', pt?.line ?? fnTok.line);
          }
          checkUserIdentifierAllowed(pt.value, pt.line, 'parameter name');
          consume();

          let paramKind: CapabilityValueKind = 'any';
          if (hdr.isEntry) {
            if (expectedEntryName === 'run') {
              paramKind = pIndex === 0 ? 'photo' : pIndex === 1 ? 'std' : pIndex === 2 ? 'typedarray' : 'any';
            } else {
              paramKind = pIndex === 0 ? 'rasters' : pIndex === 1 ? 'std' : 'any';
            }
          }

          const pBinding = declareBinding(pt.value, 'param', paramKind, pt.line);
          params.push({
            originalName: pt.value,
            emittedName: pBinding.emittedName,
            line: pt.line,
          });
          pIndex += 1;

          const sep = peek();
          if (sep && sep.kind === 'punct' && sep.value === ',') {
            consume();
            continue;
          }
          if (sep && sep.kind === 'punct' && sep.value === ')') {
            break;
          }
          throw new CapabilityCompileError(
            "Expected ',' or ')' in parameter list (`=` defaults and rest params are forbidden).",
            sep?.line ?? pt.line,
          );
        }
      }
      expectPunct(')');
      const body = parseBlock(true, 'Loop and function bodies must use explicit braces { ... }.');

      // Infer return kind for top-level helper functions declared before `run`
      if (!hdr.isEntry) {
        let inferred: CapabilityValueKind | null = null;
        const visitStmts = (stmts: readonly CapabilityStmtAst[]): void => {
          for (const st of stmts) {
            if (st.kind === 'ReturnStmt' && st.argument) {
              const kind = st.argument.kind === 'NumberLiteral' || st.argument.kind === 'BinaryExpr' || st.argument.kind === 'UnaryExpr'
                ? 'number'
                : 'any';
              inferred = inferred === null ? kind : (inferred === kind ? kind : 'any');
            } else if (st.kind === 'IfStmt') {
              for (const br of st.branches) {
                visitStmts(br.consequent.statements);
              }
              if (st.elseBlock) {
                visitStmts(st.elseBlock.statements);
              }
            } else if (st.kind === 'ForStmt' || st.kind === 'WhileStmt') {
              visitStmts(st.body.statements);
            }
          }
        };
        visitStmts(body.statements);
        if (inferred !== null) {
          functionReturnKinds.set(hdr.name, inferred);
        }
      }

      functions.push({
        kind: 'FunctionDecl',
        originalName: hdr.name,
        emittedName: hdr.binding.emittedName,
        params,
        body,
        line: fnTok.line,
      });
    } finally {
      scopes.pop();
    }
  }

  assertAcyclicCallGraph(functions);

  return {
    ast: {
      kind: 'Program',
      expectedEntryName,
      entryEmittedName: entryBinding.emittedName,
      functions,
    },
    nextVarIndex: nextVar,
  };
}

// ── 4. Static Call-Graph Acyclicity Check ─────────────────────────────────────────────────────────────────────────

/**
 * Verifies iteratively that the static top-level call graph is a DAG so capabilities cannot
 * recurse directly or mutually and diverge across engine stack limits.
 */
function assertAcyclicCallGraph(functions: readonly CapabilityFunctionDeclAst[]): void {
  const declared = new Set<string>();
  const adjacency = new Map<string, Array<{ readonly callee: string; readonly line: number }>>();
  for (let i = 0; i < functions.length; i += 1) {
    const name = functions[i]!.originalName;
    declared.add(name);
    adjacency.set(name, []);
  }

  for (let i = 0; i < functions.length; i += 1) {
    const fn = functions[i]!;
    const outEdges = adjacency.get(fn.originalName)!;
    const stmtStack: CapabilityStmtAst[] = [...fn.body.statements];
    const exprStack: CapabilityExprAst[] = [];

    const drainExprs = (): void => {
      while (exprStack.length > 0) {
        const expr = exprStack.pop()!;
        switch (expr.kind) {
          case 'CallExpr':
            if (expr.callee.kind === 'IdentExpr' && declared.has(expr.callee.originalName)) {
              outEdges.push({ callee: expr.callee.originalName, line: expr.line });
            } else if (expr.callee.kind === 'MemberExpr') {
              exprStack.push(expr.callee.object);
            }
            for (let a = 0; a < expr.args.length; a += 1) {
              exprStack.push(expr.args[a]!);
            }
            break;
          case 'MemberExpr':
            exprStack.push(expr.object);
            break;
          case 'IndexExpr':
            exprStack.push(expr.object, expr.index);
            break;
          case 'UnaryExpr':
            exprStack.push(expr.argument);
            break;
          case 'UpdateExpr':
            if (expr.argument.kind === 'IndexExpr') {
              exprStack.push(expr.argument.object, expr.argument.index);
            }
            break;
          case 'BinaryExpr':
            exprStack.push(expr.left, expr.right);
            break;
          case 'ConditionalExpr':
            exprStack.push(expr.test, expr.consequent, expr.alternate);
            break;
          case 'AssignExpr':
            if (expr.target.kind === 'IndexExpr') {
              exprStack.push(expr.target.object, expr.target.index);
            }
            exprStack.push(expr.value);
            break;
          case 'NumberLiteral':
          case 'BooleanLiteral':
          case 'IdentExpr':
            break;
        }
      }
    };

    while (stmtStack.length > 0) {
      const st = stmtStack.pop()!;
      switch (st.kind) {
        case 'VarDeclStmt':
          for (let d = 0; d < st.declarations.length; d += 1) {
            const init = st.declarations[d]!.init;
            if (init) exprStack.push(init);
          }
          break;
        case 'IfStmt':
          for (let b = 0; b < st.branches.length; b += 1) {
            const br = st.branches[b]!;
            exprStack.push(br.test);
            for (let s = 0; s < br.consequent.statements.length; s += 1) {
              stmtStack.push(br.consequent.statements[s]!);
            }
          }
          if (st.elseBlock) {
            for (let s = 0; s < st.elseBlock.statements.length; s += 1) {
              stmtStack.push(st.elseBlock.statements[s]!);
            }
          }
          break;
        case 'ForStmt':
          if (st.init) {
            if (st.init.kind === 'VarDeclStmt') stmtStack.push(st.init);
            else exprStack.push(st.init);
          }
          if (st.test) exprStack.push(st.test);
          if (st.update) exprStack.push(st.update);
          for (let s = 0; s < st.body.statements.length; s += 1) {
            stmtStack.push(st.body.statements[s]!);
          }
          break;
        case 'WhileStmt':
          exprStack.push(st.test);
          for (let s = 0; s < st.body.statements.length; s += 1) {
            stmtStack.push(st.body.statements[s]!);
          }
          break;
        case 'ReturnStmt':
          if (st.argument) exprStack.push(st.argument);
          break;
        case 'ExprStmt':
          exprStack.push(st.expression);
          break;
        case 'BreakStmt':
        case 'ContinueStmt':
          break;
      }
      drainExprs();
    }
  }

  // Iterative 3-color DFS: 0 = unvisited, 1 = on active path, 2 = verified acyclic.
  const color = new Map<string, 0 | 1 | 2>();
  for (let i = 0; i < functions.length; i += 1) {
    const startName = functions[i]!.originalName;
    if ((color.get(startName) ?? 0) !== 0) continue;

    color.set(startName, 1);
    const path: string[] = [startName];
    const frames: Array<{ readonly fnName: string; edgeIndex: number }> = [{ fnName: startName, edgeIndex: 0 }];

    while (frames.length > 0) {
      const top = frames[frames.length - 1]!;
      const edges = adjacency.get(top.fnName)!;
      if (top.edgeIndex >= edges.length) {
        color.set(top.fnName, 2);
        frames.pop();
        path.pop();
        continue;
      }
      const edge = edges[top.edgeIndex]!;
      top.edgeIndex += 1;
      const targetColor = color.get(edge.callee) ?? 0;
      if (targetColor === 1) {
        if (edge.callee === top.fnName) {
          throw new CapabilityCompileError(
            `Recursive function call is forbidden ('${edge.callee}' calls itself).`,
            edge.line,
          );
        }
        const cycleStart = path.indexOf(edge.callee);
        const cycle = [...path.slice(cycleStart >= 0 ? cycleStart : 0), edge.callee];
        throw new CapabilityCompileError(
          `Recursive function call cycle is forbidden (${cycle.join(' calls ')}).`,
          edge.line,
        );
      }
      if (targetColor === 0) {
        color.set(edge.callee, 1);
        path.push(edge.callee);
        frames.push({ fnName: edge.callee, edgeIndex: 0 });
      }
    }
  }
}

export function parseCapabilityProgram(
  source: string,
  expectedEntryName: 'run' | 'reduceSet',
  options?: ParseCapabilityOptions,
): CapabilityProgramAst {
  return parseCapabilityProgramWithBindings(source, expectedEntryName, options).ast;
}

// ── 5. Canonical Emitter and AST Normalization ────────────────────────────────────────────────────────────────────

interface EmitOptions {
  readonly instrumentRuntimeHooks: boolean;
}

function assertEmitDepth(depth: number, line: number): void {
  if (depth > MAX_CAPABILITY_EMIT_DEPTH) {
    throw new CapabilityCompileError(
      `Maximum syntax nesting depth (${MAX_CAPABILITY_AST_DEPTH}) exceeded during emission.`,
      line,
    );
  }
}

function emitTarget(
  target: Extract<CapabilityExprAst, { kind: 'IdentExpr' | 'IndexExpr' }>,
  opts: EmitOptions,
  depth: number,
): string {
  assertEmitDepth(depth, target.line);
  if (target.kind === 'IdentExpr') {
    return target.emittedName;
  }
  const idxInner = emitExpr(target.index, opts, depth + 1);
  return opts.instrumentRuntimeHooks
    ? `(${emitExpr(target.object, opts, depth + 1)})[_cap_idx(${idxInner})]`
    : `(${emitExpr(target.object, opts, depth + 1)})[${idxInner}]`;
}

function emitExpr(expr: CapabilityExprAst, opts: EmitOptions, depth: number): string {
  assertEmitDepth(depth, expr.line);
  const next = depth + 1;
  switch (expr.kind) {
    case 'NumberLiteral':
      return expr.raw;
    case 'BooleanLiteral':
      return expr.value ? 'true' : 'false';
    case 'IdentExpr':
      return expr.emittedName;
    case 'MemberExpr':
      return `((${emitExpr(expr.object, opts, next)}).${expr.property})`;
    case 'IndexExpr': {
      const idxInner = emitExpr(expr.index, opts, next);
      return opts.instrumentRuntimeHooks
        ? `((${emitExpr(expr.object, opts, next)})[_cap_idx(${idxInner})])`
        : `((${emitExpr(expr.object, opts, next)})[${idxInner}])`;
    }
    case 'CallExpr': {
      const argText = expr.args.map((a) => `(${emitExpr(a, opts, next)})`).join(', ');
      if (expr.callee.kind === 'IdentExpr') {
        return `(${expr.callee.emittedName}(${argText}))`;
      }
      return `((${emitExpr(expr.callee.object, opts, next)}).${expr.callee.property}(${argText}))`;
    }
    case 'UnaryExpr':
      return `(${expr.operator}(${emitExpr(expr.argument, opts, next)}))`;
    case 'UpdateExpr':
      return expr.prefix
        ? `(${expr.operator}${emitTarget(expr.argument, opts, next)})`
        : `(${emitTarget(expr.argument, opts, next)}${expr.operator})`;
    case 'BinaryExpr':
      return `((${emitExpr(expr.left, opts, next)}) ${expr.operator} (${emitExpr(expr.right, opts, next)}))`;
    case 'ConditionalExpr':
      return `((${emitExpr(expr.test, opts, next)}) ? (${emitExpr(expr.consequent, opts, next)}) : (${emitExpr(expr.alternate, opts, next)}))`;
    case 'AssignExpr':
      return `(${emitTarget(expr.target, opts, next)} ${expr.operator} (${emitExpr(expr.value, opts, next)}))`;
  }
}

function emitVarDecl(stmt: CapabilityVarDeclStmtAst, withTrailingSemi: boolean, opts: EmitOptions, depth: number): string {
  assertEmitDepth(depth, stmt.line);
  const list = stmt.declarations
    .map((d) => (d.init ? `${d.emittedName} = (${emitExpr(d.init, opts, depth + 1)})` : d.emittedName))
    .join(', ');
  return `${stmt.declKind} ${list}${withTrailingSemi ? ';' : ''}`;
}

function emitBlock(block: CapabilityBlockStmtAst, opts: EmitOptions, depth: number): string {
  assertEmitDepth(depth, block.line);
  const lines: string[] = ['{'];
  if (opts.instrumentRuntimeHooks && block.injectFuel) {
    lines.push('_cap_step();');
  }
  for (let i = 0; i < block.statements.length; i += 1) {
    lines.push(emitStmt(block.statements[i]!, opts, depth + 1));
  }
  lines.push('}');
  return lines.join('\n');
}

function emitIf(stmt: CapabilityIfStmtAst, opts: EmitOptions, depth: number): string {
  assertEmitDepth(depth, stmt.line);
  if (stmt.branches.length === 0 || stmt.branches.length > MAX_CAPABILITY_ELSE_IF_CHAIN) {
    throw new CapabilityCompileError(
      `Maximum else-if chain length (${MAX_CAPABILITY_ELSE_IF_CHAIN}) exceeded during emission.`,
      stmt.line,
    );
  }
  const first = stmt.branches[0]!;
  let out = `if (${emitExpr(first.test, opts, depth + 1)}) ${emitBlock(first.consequent, opts, depth + 1)}`;
  for (let i = 1; i < stmt.branches.length; i += 1) {
    const br = stmt.branches[i]!;
    out += ` else if (${emitExpr(br.test, opts, depth + 1)}) ${emitBlock(br.consequent, opts, depth + 1)}`;
  }
  if (stmt.elseBlock) {
    out += ` else ${emitBlock(stmt.elseBlock, opts, depth + 1)}`;
  }
  return out;
}

function emitStmt(stmt: CapabilityStmtAst, opts: EmitOptions, depth: number): string {
  assertEmitDepth(depth, stmt.line);
  switch (stmt.kind) {
    case 'VarDeclStmt':
      return emitVarDecl(stmt, true, opts, depth);
    case 'IfStmt':
      return emitIf(stmt, opts, depth);
    case 'ForStmt': {
      const initText = stmt.init === null
        ? ''
        : stmt.init.kind === 'VarDeclStmt'
          ? emitVarDecl(stmt.init, false, opts, depth + 1)
          : emitExpr(stmt.init, opts, depth + 1);
      const testText = stmt.test ? emitExpr(stmt.test, opts, depth + 1) : '';
      const updateText = stmt.update ? emitExpr(stmt.update, opts, depth + 1) : '';
      return `for (${initText}; ${testText}; ${updateText}) ${emitBlock(stmt.body, opts, depth + 1)}`;
    }
    case 'WhileStmt':
      return `while (${emitExpr(stmt.test, opts, depth + 1)}) ${emitBlock(stmt.body, opts, depth + 1)}`;
    case 'ReturnStmt':
      return stmt.argument ? `return (${emitExpr(stmt.argument, opts, depth + 1)});` : 'return;';
    case 'BreakStmt':
      return 'break;';
    case 'ContinueStmt':
      return 'continue;';
    case 'ExprStmt':
      return `${emitExpr(stmt.expression, opts, depth + 1)};`;
  }
}

export function emitPureCapabilityProgram(ast: CapabilityProgramAst): string {
  try {
    const opts: EmitOptions = { instrumentRuntimeHooks: false };
    return ast.functions
      .map((fn) => {
        const params = fn.params.map((p) => p.emittedName).join(', ');
        return `function ${fn.emittedName}(${params}) ${emitBlock(fn.body, opts, 0)}`;
      })
      .join('\n');
  } catch (err) {
    wrapUnexpectedCompileError(err);
  }
}

/** Strips source line numbers and original user names so re-parsed ASTs compare by pure semantics. */
export function normalizeCapabilityAstForComparison(ast: CapabilityProgramAst): unknown {
  const normExpr = (e: CapabilityExprAst): unknown => {
    switch (e.kind) {
      case 'NumberLiteral':
        return { kind: e.kind, value: e.value };
      case 'BooleanLiteral':
        return { kind: e.kind, value: e.value };
      case 'IdentExpr':
        return { kind: e.kind, id: e.emittedName };
      case 'MemberExpr':
        return { kind: e.kind, object: normExpr(e.object), property: e.property };
      case 'IndexExpr':
        return { kind: e.kind, object: normExpr(e.object), index: normExpr(e.index) };
      case 'CallExpr':
        return {
          kind: e.kind,
          callee: e.callee.kind === 'IdentExpr'
            ? { kind: 'IdentExpr', id: e.callee.emittedName }
            : { kind: 'MemberExpr', object: normExpr(e.callee.object), property: e.callee.property },
          args: e.args.map(normExpr),
        };
      case 'UnaryExpr':
        return { kind: e.kind, operator: e.operator, argument: normExpr(e.argument) };
      case 'UpdateExpr':
        return {
          kind: e.kind,
          operator: e.operator,
          prefix: e.prefix,
          argument: e.argument.kind === 'IdentExpr'
            ? { kind: 'IdentExpr', id: e.argument.emittedName }
            : normExpr(e.argument),
        };
      case 'BinaryExpr':
        return { kind: e.kind, operator: e.operator, left: normExpr(e.left), right: normExpr(e.right) };
      case 'ConditionalExpr':
        return {
          kind: e.kind,
          test: normExpr(e.test),
          consequent: normExpr(e.consequent),
          alternate: normExpr(e.alternate),
        };
      case 'AssignExpr':
        return {
          kind: e.kind,
          operator: e.operator,
          target: e.target.kind === 'IdentExpr'
            ? { kind: 'IdentExpr', id: e.target.emittedName }
            : normExpr(e.target),
          value: normExpr(e.value),
        };
    }
  };

  const normVar = (v: CapabilityVarDeclStmtAst): unknown => ({
    kind: v.kind,
    declKind: v.declKind,
    declarations: v.declarations.map((d) => ({
      id: d.emittedName,
      init: d.init ? normExpr(d.init) : null,
    })),
  });

  const normBlock = (b: CapabilityBlockStmtAst): unknown => ({
    kind: b.kind,
    injectFuel: b.injectFuel,
    statements: b.statements.map(normStmt),
  });

  const normIf = (s: CapabilityIfStmtAst): unknown => ({
    kind: s.kind,
    branches: s.branches.map((br) => ({
      test: normExpr(br.test),
      consequent: normBlock(br.consequent),
    })),
    elseBlock: s.elseBlock === null ? null : normBlock(s.elseBlock),
  });

  function normStmt(s: CapabilityStmtAst): unknown {
    switch (s.kind) {
      case 'VarDeclStmt':
        return normVar(s);
      case 'IfStmt':
        return normIf(s);
      case 'ForStmt':
        return {
          kind: s.kind,
          init: s.init === null ? null : s.init.kind === 'VarDeclStmt' ? normVar(s.init) : normExpr(s.init),
          test: s.test ? normExpr(s.test) : null,
          update: s.update ? normExpr(s.update) : null,
          body: normBlock(s.body),
        };
      case 'WhileStmt':
        return { kind: s.kind, test: normExpr(s.test), body: normBlock(s.body) };
      case 'ReturnStmt':
        return { kind: s.kind, argument: s.argument ? normExpr(s.argument) : null };
      case 'BreakStmt':
      case 'ContinueStmt':
        return { kind: s.kind };
      case 'ExprStmt':
        return { kind: s.kind, expression: normExpr(s.expression) };
    }
  }

  return {
    kind: ast.kind,
    expectedEntryName: ast.expectedEntryName,
    entryId: ast.entryEmittedName,
    functions: ast.functions.map((fn) => ({
      kind: fn.kind,
      id: fn.emittedName,
      params: fn.params.map((p) => p.emittedName),
      body: normBlock(fn.body),
    })),
  };
}

export function compileCapabilityUnit(
  source: string,
  expectedEntryName: 'run' | 'reduceSet',
  startVarIndex = 0,
  stdRevision?: CapabilityStdRevision,
): CompiledCapabilityUnit {
  try {
    const { ast, nextVarIndex } = parseCapabilityProgramWithBindings(source, expectedEntryName, {
      startVarIndex,
      ...(stdRevision !== undefined ? { stdRevision } : {}),
    });
    const opts: EmitOptions = { instrumentRuntimeHooks: true };
    const code = ast.functions
      .map((fn) => {
        const params = fn.params.map((p) => p.emittedName).join(', ');
        return `function ${fn.emittedName}(${params}) ${emitBlock(fn.body, opts, 0)}`;
      })
      .join('\n');
    return {
      code,
      entryIdent: ast.entryEmittedName,
      nextVarIndex,
      ast,
    };
  } catch (err) {
    wrapUnexpectedCompileError(err);
  }
}

export function compileCapabilityFunction(source: string, expectedEntryName: 'run' | 'reduceSet'): string {
  return compileCapabilityUnit(source, expectedEntryName, 0).code;
}
