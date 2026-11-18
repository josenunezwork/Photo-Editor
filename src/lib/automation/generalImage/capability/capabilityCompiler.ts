/**
 * Zero-dependency compiler and static verifier for `capability-js-v1`.
 *
 * Untrusted capability source is tokenized, lexically resolved, and rewritten before any Worker
 * receives it: string/template/regex/object/array literals and backslash escapes do not exist in
 * the grammar; free ambient globals are rejected because every identifier must resolve to a local
 * declaration or allowed keyword; dot access is restricted to `ALLOWED_DOT_PROPERTIES` and cannot
 * be mutated; bracket indexing rewrites `arr[i]` to `arr[_cap_idx(i)]` (`>>> 0`); and every loop
 * and function body requires explicit `{ ... }` braces where `--_cap_fuel` accounting is injected.
 *
 * Fail direction: any token, identifier, property, delimiter, or control form outside the subset
 * throws `CapabilityCompileError` with a 1-based line number and a plain-English reason.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityWorkerSource.ts` pairs this static
 * compiler with Worker realm global removal and frozen prototypes for defence in depth.
 */
import { CAPABILITY_HARD_CEILINGS, utf8ByteLength } from './capabilityProtocol';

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
  'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array',
  'WebAssembly', 'OffscreenCanvas', 'FontFace', 'ImageDecoder', 'createImageBitmap', 'FileReader', 'FileReaderSync', 'FormData',
  'Proxy', 'Reflect', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'RegExp',
  'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'EvalError', 'URIError', 'AggregateError',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'FinalizationRegistry', 'Promise', 'Intl', 'JSON', 'Math',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask', 'requestAnimationFrame',
  'postMessage', 'onmessage', 'onmessageerror', 'onerror', 'close', 'addEventListener', 'removeEventListener', 'dispatchEvent',
  'structuredClone', 'atob', 'btoa', 'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURI', 'decodeURI', 'encodeURIComponent', 'decodeURIComponent',
  'process', 'Buffer', 'require', 'module', 'exports', '__dirname', '__filename', 'global', 'console',
]);

export const ALLOWED_KEYWORDS: ReadonlySet<string> = new Set([
  'function', 'const', 'let', 'if', 'else', 'for', 'while', 'do', 'return', 'break', 'continue', 'true', 'false',
]);

export const ALLOWED_DOT_PROPERTIES: ReadonlySet<string> = new Set([
  // Input & raster fields
  'width', 'height', 'rgba', 'length', 'count', 'stride',
  // std allocators & math
  'u8', 'i32', 'f32', 'f64',
  'min', 'max', 'abs', 'floor', 'ceil', 'round', 'sqrt', 'hypot', 'imul', 'clamp',
  // std morphology & connected components
  'dilate', 'erode', 'labelComponents', 'distanceTransformSq',
  'labels', 'pixels', 'minX', 'minY', 'maxX', 'maxY', 'touchesFrame',
  // Safe TypedArray methods (`slice` is excluded so all buffer allocations pass through `std` memory accounting)
  'fill', 'set', 'subarray',
]);

const MUTATING_OPERATORS: ReadonlySet<string> = new Set([
  '=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=', '>>>=', '**=', '&&=', '||=', '??=', '++', '--',
]);

export interface CapabilityToken {
  readonly kind: 'ident' | 'number' | 'punct';
  readonly value: string;
  readonly line: number;
}

const MULTI_PUNCT = [
  '>>>=', '===', '!==', '>>>', '<<=', '>>=', '**=', '&&=', '||=', '??=', '...',
  '?.', '<=', '>=', '==', '!=', '&&', '||', '??', '++', '--',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**', '=>',
];

const SINGLE_PUNCT: ReadonlySet<string> = new Set([
  '(', ')', '[', ']', '{', '}', ';', ',', '.', ':', '?',
  '+', '-', '*', '/', '%', '&', '|', '^', '~', '!', '<', '>', '=',
]);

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

const isAlphaOrIdentStart = (ch: string): boolean =>
  (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$';
const isIdentPart = (ch: string): boolean =>
  isAlphaOrIdentStart(ch) || (ch >= '0' && ch <= '9');
const isDecimalDigit = (ch: string): boolean => ch >= '0' && ch <= '9';
const isHexDigit = (ch: string): boolean =>
  isDecimalDigit(ch) || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');

function scanDigitsWithSeparators(
  source: string,
  start: number,
  isDigit: (ch: string) => boolean,
  line: number,
): number {
  let i = start;
  let prevUnderscore = false;
  while (i < source.length) {
    const c = source[i]!;
    if (c === '_') {
      if (i === start || prevUnderscore) {
        throw new CapabilityCompileError('Invalid numeric separator placement.', line);
      }
      prevUnderscore = true;
      i += 1;
    } else if (isDigit(c)) {
      prevUnderscore = false;
      i += 1;
    } else {
      break;
    }
  }
  if (prevUnderscore) {
    throw new CapabilityCompileError('Trailing numeric separator is forbidden.', line);
  }
  return i;
}

export function tokenizeCapabilitySource(source: string): CapabilityToken[] {
  if (typeof source !== 'string' || source.trim().length === 0) {
    throw new CapabilityCompileError('Empty capability source.', 1);
  }
  if (utf8ByteLength(source) > CAPABILITY_HARD_CEILINGS.maxCodeBytes) {
    throw new CapabilityCompileError(
      `Capability source exceeds maximum size of ${CAPABILITY_HARD_CEILINGS.maxCodeBytes} bytes.`,
      1,
    );
  }

  const tokens: CapabilityToken[] = [];
  let i = 0;
  let line = 1;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i += 1;
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) {
      throw new CapabilityCompileError('Control characters are forbidden in capability source.', line);
    }
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const openLine = line;
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') line += 1;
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
      if (ident.startsWith('_cap_')) {
        throw new CapabilityCompileError(`Reserved compiler identifier '${ident}'.`, line);
      }
      tokens.push({ kind: 'ident', value: ident, line });
      continue;
    }
    if (isDecimalDigit(ch)) {
      const start = i;
      if (ch === '0' && (source[i + 1] === 'x' || source[i + 1] === 'X')) {
        i += 2;
        const afterHex = scanDigitsWithSeparators(source, i, isHexDigit, line);
        if (afterHex === i) throw new CapabilityCompileError('Malformed hexadecimal literal.', line);
        i = afterHex;
      } else if (ch === '0' && source[i + 1] !== undefined && /[0-9bBoO_]/.test(source[i + 1]!)) {
        throw new CapabilityCompileError('Octal and binary number literals are forbidden.', line);
      } else {
        i = scanDigitsWithSeparators(source, i, isDecimalDigit, line);
        if (source[i] === '.') {
          i += 1;
          const afterFrac = scanDigitsWithSeparators(source, i, isDecimalDigit, line);
          if (afterFrac === i) throw new CapabilityCompileError('Malformed floating-point literal.', line);
          i = afterFrac;
        }
        if (source[i] === 'e' || source[i] === 'E') {
          i += 1;
          if (source[i] === '+' || source[i] === '-') i += 1;
          const afterExp = scanDigitsWithSeparators(source, i, isDecimalDigit, line);
          if (afterExp === i) throw new CapabilityCompileError('Malformed exponent in number literal.', line);
          i = afterExp;
        }
      }
      if (source[i] === 'n') {
        throw new CapabilityCompileError('BigInt literals are forbidden.', line);
      }
      if (source[i] !== undefined && isAlphaOrIdentStart(source[i]!)) {
        throw new CapabilityCompileError('Unexpected identifier immediately after number literal.', line);
      }
      tokens.push({ kind: 'number', value: source.slice(start, i), line });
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

function validateDeclaredIdent(tok: CapabilityToken | undefined, context: string): string {
  if (!tok || tok.kind !== 'ident') {
    throw new CapabilityCompileError(`Expected an identifier for ${context}.`, tok?.line ?? 1);
  }
  if (FORBIDDEN_IDENTIFIERS.has(tok.value)) {
    throw new CapabilityCompileError(`Forbidden identifier '${tok.value}'.`, tok.line);
  }
  if (ALLOWED_KEYWORDS.has(tok.value)) {
    throw new CapabilityCompileError(`Unexpected keyword '${tok.value}' for ${context}.`, tok.line);
  }
  return tok.value;
}

function canPrecedeDivision(prev: CapabilityToken | null): boolean {
  if (!prev) return false;
  if (prev.kind === 'number') return true;
  if (prev.kind === 'punct') return prev.value === ')' || prev.value === ']';
  if (prev.kind === 'ident') {
    return !ALLOWED_KEYWORDS.has(prev.value) || prev.value === 'true' || prev.value === 'false';
  }
  return false;
}

type BraceRole = 'func' | 'loop' | 'do' | 'if' | 'else';

interface ActiveDeclList {
  readonly kind: 'const' | 'let';
  readonly parenDepth: number;
  readonly bracketDepth: number;
  readonly braceDepth: number;
  readonly inForHeader: boolean;
  pendingName: string | null;
  hasEquals: boolean;
}

export function compileCapabilityFunction(source: string, expectedEntryName: 'run' | 'reduceSet'): string {
  const tokens = tokenizeCapabilitySource(source);

  // Pass 1: balanced delimiters, dot-property allowlist & immutability, division vs regex check,
  // ternary-only ':' check (blocking object literals and statement labels).
  const delimStack: Array<{ readonly ch: string; readonly line: number }> = [];
  let pendingTernaryColons = 0;

  for (let idx = 0; idx < tokens.length; idx += 1) {
    const tok = tokens[idx]!;
    const prev = idx > 0 ? tokens[idx - 1]! : null;
    const next = idx + 1 < tokens.length ? tokens[idx + 1]! : null;
    const isAfterDot = prev !== null && prev.kind === 'punct' && prev.value === '.';

    if (tok.kind === 'ident' && isAfterDot) {
      if (!ALLOWED_DOT_PROPERTIES.has(tok.value)) {
        throw new CapabilityCompileError(`Disallowed property access '.${tok.value}'.`, tok.line);
      }
      if (next !== null && next.kind === 'punct' && MUTATING_OPERATORS.has(next.value)) {
        throw new CapabilityCompileError(`Cannot assign to or mutate property '.${tok.value}'.`, tok.line);
      }
    }

    if (tok.kind === 'punct') {
      if (tok.value === '.') {
        if (!next || next.kind !== 'ident') {
          throw new CapabilityCompileError('Dot operator must be followed by an allowed property name.', tok.line);
        }
        // Reject prefix `++obj.prop` / `--obj.prop`
        let scan = idx - 1;
        while (scan >= 0) {
          const t = tokens[scan]!;
          if (t.kind === 'ident' || (t.kind === 'punct' && t.value === '.')) {
            scan -= 1;
            continue;
          }
          break;
        }
        const beforeChain = scan >= 0 ? tokens[scan]! : null;
        if (beforeChain?.kind === 'punct' && (beforeChain.value === '++' || beforeChain.value === '--')) {
          throw new CapabilityCompileError(`Cannot assign to or mutate property '.${next.value}'.`, tok.line);
        }
      }

      if ((tok.value === '/' || tok.value === '/=') && !canPrecedeDivision(prev)) {
        throw new CapabilityCompileError("Regular expression literals are forbidden; '/' is division only.", tok.line);
      }

      if (tok.value === '?') {
        pendingTernaryColons += 1;
      } else if (tok.value === ':') {
        if (pendingTernaryColons <= 0) {
          throw new CapabilityCompileError("':' is only allowed in ternary '? :' expressions; labels and object literals are forbidden.", tok.line);
        }
        pendingTernaryColons -= 1;
      }

      if (tok.value === '(' || tok.value === '[' || tok.value === '{') {
        delimStack.push({ ch: tok.value, line: tok.line });
      } else if (tok.value === ')' || tok.value === ']' || tok.value === '}') {
        const open = delimStack.pop();
        const expected = tok.value === ')' ? '(' : tok.value === ']' ? '[' : '{';
        if (!open || open.ch !== expected) {
          throw new CapabilityCompileError(`Mismatched delimiter '${tok.value}'.`, tok.line);
        }
      }
    }
  }

  if (delimStack.length > 0) {
    const unclosed = delimStack[delimStack.length - 1]!;
    throw new CapabilityCompileError(`Unclosed delimiter '${unclosed.ch}'.`, unclosed.line);
  }
  if (pendingTernaryColons !== 0) {
    throw new CapabilityCompileError("Incomplete ternary '?' expression.", tokens[tokens.length - 1]!.line);
  }

  // Pass 2: control-flow brace enforcement, object/array literal rejection, lexical scope resolution,
  // `_cap_idx(...)` bracket rewriting, and `--_cap_fuel` injection.
  const out: string[] = [];
  const scopes: Array<Set<string>> = [new Set<string>()];
  const braceStack: Array<{ readonly role: BraceRole; readonly ownsExtraHeaderScope: boolean }> = [];
  const declStack: ActiveDeclList[] = [];

  let parenDepth = 0;
  let bracketDepth = 0;
  let hasTopLevelEntry = false;
  let lastClosedBraceRole: BraceRole | null = null;

  type PendingControl =
    | { readonly kind: 'for-paren' | 'while-paren' | 'do-while-paren' | 'if-paren'; readonly baseParenDepth: number }
    | { readonly kind: 'expect-brace'; readonly role: BraceRole; readonly ownsExtraHeaderScope: boolean };

  let pendingControl: PendingControl | null = null;

  const isDeclared = (name: string): boolean => {
    for (let s = scopes.length - 1; s >= 0; s -= 1) {
      if (scopes[s]!.has(name)) return true;
    }
    return false;
  };

  const declareInCurrentScope = (name: string, line: number): void => {
    const cur = scopes[scopes.length - 1]!;
    if (cur.has(name)) {
      throw new CapabilityCompileError(`Duplicate declaration '${name}' in the same scope.`, line);
    }
    cur.add(name);
  };

  const emitToken = (text: string): void => {
    const prevOut = out.length > 0 ? out[out.length - 1]! : '';
    if (prevOut.length > 0 && /[A-Za-z0-9_$]$/.test(prevOut) && /^[A-Za-z0-9_$]/.test(text)) {
      out.push(' ');
    }
    out.push(text);
  };

  for (let idx = 0; idx < tokens.length; idx += 1) {
    const tok = tokens[idx]!;
    const prev = idx > 0 ? tokens[idx - 1]! : null;
    const isAfterDot = prev !== null && prev.kind === 'punct' && prev.value === '.';

    if (lastClosedBraceRole === 'do' && !(tok.kind === 'ident' && tok.value === 'while')) {
      throw new CapabilityCompileError("'do { ... }' must be followed by 'while (...);'.", tok.line);
    }

    // Commit active `const`/`let` bindings when `,` or `;` closes an initializer at matching depth
    const topDecl = declStack.length > 0 ? declStack[declStack.length - 1]! : null;
    if (
      topDecl !== null
      && tok.kind === 'punct'
      && parenDepth === topDecl.parenDepth
      && bracketDepth === topDecl.bracketDepth
      && braceStack.length === topDecl.braceDepth
    ) {
      if (tok.value === ',') {
        if (topDecl.pendingName !== null) {
          if (topDecl.kind === 'const' && !topDecl.hasEquals) {
            throw new CapabilityCompileError(`'const ${topDecl.pendingName}' must be initialized.`, tok.line);
          }
          declareInCurrentScope(topDecl.pendingName, tok.line);
        }
        const nextVarName = validateDeclaredIdent(tokens[idx + 1], `variable in '${topDecl.kind}' declaration`);
        topDecl.pendingName = nextVarName;
        topDecl.hasEquals = false;
        emitToken(',');
        emitToken(nextVarName);
        idx += 1;
        lastClosedBraceRole = null;
        continue;
      }
      if (tok.value === '=') {
        topDecl.hasEquals = true;
      } else if (tok.value === ';') {
        if (topDecl.pendingName !== null) {
          if (topDecl.kind === 'const' && !topDecl.hasEquals) {
            throw new CapabilityCompileError(`'const ${topDecl.pendingName}' must be initialized.`, tok.line);
          }
          declareInCurrentScope(topDecl.pendingName, tok.line);
        }
        declStack.pop();
      } else if (tok.value === '}') {
        throw new CapabilityCompileError(`Expected ';' after '${topDecl.kind}' declaration.`, tok.line);
      }
    }

    if (tok.kind === 'ident' && !isAfterDot) {
      if (FORBIDDEN_IDENTIFIERS.has(tok.value)) {
        if (tok.value === 'var') {
          throw new CapabilityCompileError("Forbidden keyword 'var'; use 'const' or 'let'.", tok.line);
        }
        throw new CapabilityCompileError(`Forbidden identifier '${tok.value}'.`, tok.line);
      }

      if (tok.value === 'function') {
        const atStatementStart = idx === 0
          || (prev !== null && prev.kind === 'punct' && (prev.value === '{' || prev.value === '}' || prev.value === ';'));
        if (!atStatementStart || parenDepth !== 0 || bracketDepth !== 0 || pendingControl !== null) {
          throw new CapabilityCompileError('Function expressions are forbidden; declare named functions at block level.', tok.line);
        }
        const fnName = validateDeclaredIdent(tokens[idx + 1], 'function name');
        if (tokens[idx + 2]?.kind !== 'punct' || tokens[idx + 2]?.value !== '(') {
          throw new CapabilityCompileError(`Expected '(' after 'function ${fnName}'.`, tok.line);
        }
        if (braceStack.length === 0 && fnName === expectedEntryName) {
          hasTopLevelEntry = true;
        }
        declareInCurrentScope(fnName, tokens[idx + 1]!.line);
        // Open parameter scope so parameters stay visible throughout the function body
        const paramScope = new Set<string>();
        scopes.push(paramScope);

        emitToken('function');
        emitToken(fnName);
        emitToken('(');
        let pIdx = idx + 3;
        let expectParamOrClose = true;
        while (pIdx < tokens.length) {
          const pt = tokens[pIdx]!;
          if (pt.kind === 'punct' && pt.value === ')') {
            emitToken(')');
            pIdx += 1;
            break;
          }
          if (!expectParamOrClose) {
            if (pt.kind !== 'punct' || pt.value !== ',') {
              throw new CapabilityCompileError("Expected ',' or ')' in parameter list (`=` defaults and rest params are forbidden).", pt.line);
            }
            emitToken(',');
            pIdx += 1;
            expectParamOrClose = true;
            continue;
          }
          const paramName = validateDeclaredIdent(pt, 'parameter name');
          if (paramScope.has(paramName)) {
            throw new CapabilityCompileError(`Duplicate parameter '${paramName}'.`, pt.line);
          }
          paramScope.add(paramName);
          emitToken(paramName);
          pIdx += 1;
          expectParamOrClose = false;
        }
        if (tokens[pIdx]?.kind !== 'punct' || tokens[pIdx]?.value !== '{') {
          throw new CapabilityCompileError('Loop and function bodies must use explicit braces { ... }.', tok.line);
        }
        pendingControl = { kind: 'expect-brace', role: 'func', ownsExtraHeaderScope: true };
        idx = pIdx - 1;
        lastClosedBraceRole = null;
        continue;
      }

      if (tok.value === 'const' || tok.value === 'let') {
        const inForInit = pendingControl?.kind === 'for-paren' && parenDepth === pendingControl.baseParenDepth + 1;
        const atStatementStart = idx === 0
          || (prev !== null && prev.kind === 'punct' && (prev.value === '{' || prev.value === '}' || prev.value === ';'));
        if (!atStatementStart && !inForInit) {
          throw new CapabilityCompileError(`Unexpected '${tok.value}' declaration; control bodies require '{ ... }'.`, tok.line);
        }
        const varName = validateDeclaredIdent(tokens[idx + 1], `variable in '${tok.value}' declaration`);
        declStack.push({
          kind: tok.value,
          parenDepth,
          bracketDepth,
          braceDepth: braceStack.length,
          inForHeader: inForInit,
          pendingName: varName,
          hasEquals: false,
        });
        emitToken(tok.value);
        emitToken(varName);
        idx += 1;
        lastClosedBraceRole = null;
        continue;
      }

      if (tok.value === 'for') {
        if (pendingControl !== null) {
          throw new CapabilityCompileError("Nested unbraced control flow before 'for'; use '{ ... }'.", tok.line);
        }
        if (tokens[idx + 1]?.kind !== 'punct' || tokens[idx + 1]?.value !== '(') {
          throw new CapabilityCompileError("'for' must be followed by '('.", tok.line);
        }
        scopes.push(new Set<string>());
        pendingControl = { kind: 'for-paren', baseParenDepth: parenDepth };
        emitToken('for');
        lastClosedBraceRole = null;
        continue;
      }

      if (tok.value === 'while') {
        if (tokens[idx + 1]?.kind !== 'punct' || tokens[idx + 1]?.value !== '(') {
          throw new CapabilityCompileError("'while' must be followed by '('.", tok.line);
        }
        if (lastClosedBraceRole === 'do') {
          pendingControl = { kind: 'do-while-paren', baseParenDepth: parenDepth };
        } else {
          if (pendingControl !== null) {
            throw new CapabilityCompileError("Nested unbraced control flow before 'while'; use '{ ... }'.", tok.line);
          }
          pendingControl = { kind: 'while-paren', baseParenDepth: parenDepth };
        }
        emitToken('while');
        lastClosedBraceRole = null;
        continue;
      }

      if (tok.value === 'do') {
        if (pendingControl !== null) {
          throw new CapabilityCompileError("Nested unbraced control flow before 'do'; use '{ ... }'.", tok.line);
        }
        if (tokens[idx + 1]?.kind !== 'punct' || tokens[idx + 1]?.value !== '{') {
          throw new CapabilityCompileError("'do' body must use explicit braces { ... }.", tok.line);
        }
        pendingControl = { kind: 'expect-brace', role: 'do', ownsExtraHeaderScope: false };
        emitToken('do');
        lastClosedBraceRole = null;
        continue;
      }

      if (tok.value === 'if') {
        if (pendingControl !== null) {
          throw new CapabilityCompileError("Nested unbraced control flow before 'if'; use '{ ... }'.", tok.line);
        }
        if (tokens[idx + 1]?.kind !== 'punct' || tokens[idx + 1]?.value !== '(') {
          throw new CapabilityCompileError("'if' must be followed by '('.", tok.line);
        }
        pendingControl = { kind: 'if-paren', baseParenDepth: parenDepth };
        emitToken('if');
        lastClosedBraceRole = null;
        continue;
      }

      if (tok.value === 'else') {
        if (lastClosedBraceRole !== 'if') {
          throw new CapabilityCompileError("'else' must immediately follow a braced 'if { ... }' block.", tok.line);
        }
        const nextTok = tokens[idx + 1];
        if (nextTok?.kind === 'ident' && nextTok.value === 'if') {
          emitToken('else');
          lastClosedBraceRole = null;
          continue;
        }
        if (nextTok?.kind !== 'punct' || nextTok.value !== '{') {
          throw new CapabilityCompileError("'else' body must use explicit braces { ... }.", tok.line);
        }
        pendingControl = { kind: 'expect-brace', role: 'else', ownsExtraHeaderScope: false };
        emitToken('else');
        lastClosedBraceRole = null;
        continue;
      }

      if (!ALLOWED_KEYWORDS.has(tok.value) && !isDeclared(tok.value)) {
        throw new CapabilityCompileError(`Undeclared identifier '${tok.value}'.`, tok.line);
      }
    }

    lastClosedBraceRole = null;

    if (tok.kind === 'punct') {
      if (tok.value === '(') {
        parenDepth += 1;
        out.push('(');
        continue;
      }
      if (tok.value === ')') {
        parenDepth -= 1;
        out.push(')');
        if (
          pendingControl !== null
          && pendingControl.kind !== 'expect-brace'
          && parenDepth === pendingControl.baseParenDepth
        ) {
          if (pendingControl.kind === 'do-while-paren') {
            if (tokens[idx + 1]?.kind !== 'punct' || tokens[idx + 1]?.value !== ';') {
              throw new CapabilityCompileError("'do { ... } while (...)' must end with ';'.", tok.line);
            }
            pendingControl = null;
          } else {
            const nextTok = tokens[idx + 1];
            if (!nextTok || nextTok.kind !== 'punct' || nextTok.value !== '{') {
              throw new CapabilityCompileError(
                pendingControl.kind === 'if-paren'
                  ? "'if' bodies must use explicit braces { ... }."
                  : 'Loop and function bodies must use explicit braces { ... }.',
                tok.line,
              );
            }
            pendingControl = {
              kind: 'expect-brace',
              role: pendingControl.kind === 'if-paren' ? 'if' : 'loop',
              ownsExtraHeaderScope: pendingControl.kind === 'for-paren',
            };
          }
        }
        continue;
      }
      if (tok.value === '{') {
        if (pendingControl?.kind !== 'expect-brace') {
          throw new CapabilityCompileError(
            'Object literals and bare blocks are forbidden in capability-js-v1.',
            tok.line,
          );
        }
        const { role, ownsExtraHeaderScope } = pendingControl;
        pendingControl = null;
        braceStack.push({ role, ownsExtraHeaderScope });
        scopes.push(new Set<string>());
        if (role === 'func' || role === 'loop' || role === 'do') {
          out.push('{ if ((--_cap_fuel) <= 0) _cap_exhaust();');
        } else {
          out.push('{');
        }
        continue;
      }
      if (tok.value === '}') {
        const closed = braceStack.pop()!;
        scopes.pop();
        if (closed.ownsExtraHeaderScope) {
          scopes.pop();
        }
        lastClosedBraceRole = closed.role;
        out.push('}');
        continue;
      }
      if (tok.value === '[') {
        const canIndex = prev !== null
          && (
            (prev.kind === 'ident' && (!ALLOWED_KEYWORDS.has(prev.value) || prev.value === 'true' || prev.value === 'false'))
            || (prev.kind === 'punct' && (prev.value === ')' || prev.value === ']'))
          );
        if (!canIndex) {
          throw new CapabilityCompileError(
            'Array literals are forbidden; allocate typed buffers via std.u8/i32/f32/f64.',
            tok.line,
          );
        }
        bracketDepth += 1;
        out.push('[_cap_idx(');
        continue;
      }
      if (tok.value === ']') {
        bracketDepth -= 1;
        out.push(')]');
        continue;
      }
    }

    emitToken(tok.value);
  }

  if (declStack.length > 0) {
    throw new CapabilityCompileError("Expected ';' after variable declaration.", tokens[tokens.length - 1]!.line);
  }
  if (lastClosedBraceRole === 'do') {
    throw new CapabilityCompileError("'do { ... }' must be followed by 'while (...);'.", tokens[tokens.length - 1]!.line);
  }
  if (!hasTopLevelEntry) {
    throw new CapabilityCompileError(`Capability source must declare 'function ${expectedEntryName}(...)'.`, 1);
  }

  return out.join('');
}
