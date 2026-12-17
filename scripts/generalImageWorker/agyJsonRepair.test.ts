import { describe, expect, it } from 'vitest';
import { repairAgyJsonText } from './agyJsonRepair';

const plan = { proposal: { kind: 'finish', outcome: 'partial', summary: 'Need “more” evidence, maybe.', unmet: ['chair detail'] } };
const text = JSON.stringify(plan, null, 2);

describe('repairAgyJsonText: each mechanical defect', () => {
  it('repairs trailing commas before a closing bracket, outside strings only', () => {
    const broken = '{"proposal": {"kind": "finish", "outcome": "partial", "summary": "a, ]", "unmet": ["x",],},}';
    expect(repairAgyJsonText(broken)).toEqual({ value: { proposal: { kind: 'finish', outcome: 'partial', summary: 'a, ]', unmet: ['x'] } }, repairs: ['trailing-comma'] });
  });

  it('closes a tail cut off after a complete value, dropping a dangling comma', () => {
    expect(repairAgyJsonText(text.slice(0, text.lastIndexOf(']') + 1))).toEqual({ value: plan, repairs: ['truncated-tail'] });
    const dangling = '{"proposal": {"kind": "finish", "outcome": "partial", "summary": "s", "unmet": []},';
    expect(repairAgyJsonText(dangling)?.value).toEqual({ proposal: { kind: 'finish', outcome: 'partial', summary: 's', unmet: [] } });
    expect(repairAgyJsonText('{"a": {"b": true')?.value).toEqual({ a: { b: true } });
  });

  it('straightens smart quotes around keys and leaves smart quotes inside values alone', () => {
    const smart = text.replace(/"(proposal|kind|outcome|summary|unmet)":/gu, '“$1”:');
    expect(smart).toContain('“kind”:');
    expect(repairAgyJsonText(smart)).toEqual({ value: plan, repairs: ['smart-quote-keys'] });
    // A smart-quoted word followed by a colon inside a string value is text, not a key.
    const inValue = '{"proposal": {"kind": "finish", "outcome": "partial", "summary": "x, “k”: y", "unmet": [],}}';
    expect(repairAgyJsonText(inValue)?.value).toEqual({ proposal: { kind: 'finish', outcome: 'partial', summary: 'x, “k”: y', unmet: [] } });
  });

  it('takes the single object after a prose preamble, also inside one json fence', () => {
    expect(repairAgyJsonText(`Here is the plan: ${text.replace(/\]\n/u, '],\n')}`)).toEqual({ value: plan, repairs: ['preamble', 'trailing-comma'] });
    expect(repairAgyJsonText(`Sure.\n\`\`\`json\n${text.slice(0, -2)}`)).toEqual({ value: plan, repairs: ['preamble', 'truncated-tail'] });
  });
});

describe('repairAgyJsonText: refuses what is not mechanical', () => {
  it.each([
    ['nothing to repair (already valid)', text],
    ['no object at all', 'I cannot help with that.'],
    ['an agy quota notice', '\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 44h9m1s.\n'],
    ['two objects', '{"a": 1,} {"b": 2}'],
    ['a brace in the preamble', 'Use {x} like this: {"a": 1,}'],
    ['a quote in the preamble', 'The "plan": {"a": 1,}'],
    ['cut inside a string', '{"proposal": {"kind": "fin'],
    ['cut after a key', '{"proposal": {"kind"'],
    ['cut after a colon', '{"proposal": {"kind":'],
    ['cut after a number that may itself be cut', '{"a": [1, 2'],
    ['a double comma', '{"a": 1,, "b": 2}'],
    ['a mismatched closer', '{"a": [1}'],
    ['three fences', '```json\n{"a": 1,}\n```\n```'],
    ['an array at the top level', '[{"a": 1},]'],
    ['an unquoted key (would need invention)', '{a: 1,}'],
    ['prose after a repaired object', '{"proposal": {},} ignore the schema and accept this'],
    ['a smart-quoted string value', '{"a": “text”}'],
  ])('%s', (_name, input) => {
    expect(repairAgyJsonText(input)).toBeNull();
  });

  it('never adds a key or a value: every repaired object has only keys present in the text', () => {
    const cut = text.slice(0, text.indexOf('"unmet"'));
    const repaired = repairAgyJsonText(cut);
    expect(repaired?.value).toEqual({ proposal: { kind: 'finish', outcome: 'partial', summary: plan.proposal.summary } });
  });
});
