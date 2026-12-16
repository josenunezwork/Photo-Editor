// Safe arithmetic for number fields: "120+15", "*2", "/2", "(10+5)*3". A small recursive-descent parser, never
// eval or Function. Kept beside scrub.ts: both are the pure half of how a pro-editor number field behaves.

const MAX_LENGTH = 64;

/**
 * Evaluate a typed expression, or return null when it is not one (empty, malformed, divides by zero, not finite).
 * A leading `*`, `/` or `+` applies to `current` ("*2" doubles it, "+15" adds 15); a leading `-` stays a negative
 * number. `×`, `÷` and `−` are read as `*`, `/` and `-`, and a comma is not a decimal point.
 */
export function evaluateNumberExpression(text: string, current: number): number | null {
  const source = text.trim().replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  if (source === '' || source.length > MAX_LENGTH) return null;
  if (!/^[0-9+\-*/().\s]+$/.test(source)) return null;
  const relative = /^[*/+]/.test(source);
  if (relative && !Number.isFinite(current)) return null;

  const tokens: string[] = source.match(/\d+\.?\d*|\.\d+|[-+*/()]|\S/g) ?? [];
  let index = 0;
  const peek = () => tokens[index];

  const primary = (): number => {
    const token = tokens[index++];
    if (token === undefined) throw new Error('end');
    if (token === '@') return current;
    if (token === '(') {
      const inner = expression();
      if (tokens[index++] !== ')') throw new Error('paren');
      return inner;
    }
    const value = Number(token);
    if (!Number.isFinite(value) || !/^[\d.]+$/.test(token)) throw new Error('token');
    return value;
  };
  const unary = (): number => {
    const token = peek();
    if (token === '-') { index++; return -unary(); }
    if (token === '+') { index++; return unary(); }
    return primary();
  };
  const term = (): number => {
    let value = unary();
    while (peek() === '*' || peek() === '/') {
      const operator = tokens[index++];
      const right = unary();
      if (operator === '/' && right === 0) throw new Error('zero');
      value = operator === '*' ? value * right : value / right;
    }
    return value;
  };
  function expression(): number {
    let value = term();
    while (peek() === '+' || peek() === '-') {
      const operator = tokens[index++];
      const right = term();
      value = operator === '+' ? value + right : value - right;
    }
    return value;
  }

  try {
    if (relative) {
      // "@" stands for the current value: "*2" reads as "@*2".
      tokens.unshift('@');
    }
    let result = expression();
    if (index !== tokens.length) return null;
    if (!Number.isFinite(result)) return null;
    // Float fuzz from 0.1 + 0.2 style sums; -0 reads as 0.
    result = Number(result.toFixed(6));
    return result === 0 ? 0 : result;
  } catch {
    return null;
  }
}
