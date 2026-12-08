import { describe, expect, it } from 'vitest';
import { extractAgyJsonText } from './agyCliProtocol';

const obj = '{"proposal":{"kind":"finish"}}';

describe('agy JSON extraction: commas in prose', () => {
  it('accepts one object with a comma before or after it', () => {
    expect(extractAgyJsonText(`Sure, ${obj}`)).toBe(obj);
    expect(extractAgyJsonText(`${obj}, hope that helps.`)).toBe(obj);
    expect(extractAgyJsonText(`Sure, here it is, ${obj}, enjoy, and thanks.`)).toBe(obj);
    expect(extractAgyJsonText(`Here you go: ${obj}.`)).toBe(obj);
    expect(extractAgyJsonText(`Step [1] done, ${obj}, see [2].`)).toBe(obj);
  });

  it('still refuses list elements and competing objects', () => {
    for (const text of [
      `[${obj}]`,
      `Items: [${obj}, ${obj}]`,
      `Items: [${obj}]`,
      `Sure, [ ${obj} ] ok`,
      `Pair: ${obj}, ${obj}`,
      `${obj}, ${obj} done`,
      `Sure, ${obj}, and ${obj}`,
      `Sure, ${obj} ]`,
    ]) expect(extractAgyJsonText(text), text).toBeNull();
  });
});
