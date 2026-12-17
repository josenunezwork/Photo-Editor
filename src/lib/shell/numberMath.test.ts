import { describe, expect, it } from 'vitest';

import { evaluateNumberExpression } from './numberMath';

describe('evaluateNumberExpression', () => {
  it('adds, subtracts, multiplies and divides with the usual precedence', () => {
    expect(evaluateNumberExpression('120+15', 0)).toBe(135);
    expect(evaluateNumberExpression('100-30/2', 0)).toBe(85);
    expect(evaluateNumberExpression('(10+5)*3', 0)).toBe(45);
    expect(evaluateNumberExpression('2*-3', 0)).toBe(-6);
  });

  it('reads a leading operator as relative to the current value', () => {
    expect(evaluateNumberExpression('*2', 40)).toBe(80);
    expect(evaluateNumberExpression('/2', 40)).toBe(20);
    expect(evaluateNumberExpression('+15', 40)).toBe(55);
    expect(evaluateNumberExpression('*2+1', -4)).toBe(-7);
  });

  it('keeps a leading minus as a negative number and accepts typographic operators', () => {
    expect(evaluateNumberExpression('-5', 40)).toBe(-5);
    expect(evaluateNumberExpression('6×7', 0)).toBe(42);
    expect(evaluateNumberExpression('9÷3', 0)).toBe(3);
    expect(evaluateNumberExpression('9−3', 0)).toBe(6);
  });

  it('removes float fuzz', () => {
    expect(evaluateNumberExpression('0.1+0.2', 0)).toBe(0.3);
  });

  it('refuses anything that is not plain arithmetic', () => {
    for (const bad of ['', '  ', '1+', '(1', '1)', '1/0', 'abc', '1e3', 'alert(1)', '2**3', '1,5', 'Math.PI', '1_0', '()']) {
      expect(evaluateNumberExpression(bad, 5), bad).toBeNull();
    }
    expect(evaluateNumberExpression('1'.repeat(80), 5)).toBeNull();
    expect(evaluateNumberExpression('*2', Number.NaN)).toBeNull();
  });

  it('never evaluates code', () => {
    const marker = globalThis as { __numberMathRan?: boolean };
    expect(evaluateNumberExpression('(globalThis.__numberMathRan=true)', 0)).toBeNull();
    expect(marker.__numberMathRan).toBeUndefined();
  });
});
