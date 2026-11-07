import { describe, expect, it } from 'vitest';
import { parseArgs } from './options';

const base = ['prepare', '--work', '/work', '--approval', '/approval.json', '--digest', 'a'.repeat(64), '--select', 'C08:square,C01:landscape', '--out', '/new'];
const selection = (value: string) => base.map((part, i) => base[i - 1] === '--select' ? value : part);
describe('bounded native working-set grammar', () => {
  it('accepts two exact targets and the compatible single-target form', () => {
    expect(parseArgs(base).selected).toEqual(['C01:landscape', 'C08:square']);
    expect(parseArgs(selection('C08:square')).selected).toEqual(['C08:square']);
  });
  it.each(['', 'C08:square,C08:square', 'C08:square,c08:square', 'A:square,B:square,C:square,D:square,E:square',
    'C08:portrait', '../C08:square', 'C08:square, C01:landscape', 'C08:square,', '__proto__:square'])('rejects ambiguous or expanded subset %s', value => {
    expect(() => parseArgs(selection(value))).toThrow();
  });
  it.each(['--editor-url', '--editor-sha', '--backend', '--font-face', '--publish'])('cannot accept caller claims or unqualified mode %s', flag => {
    expect(() => parseArgs([...base, flag, 'unqualified'])).toThrow();
  });
  it('requires retained digest and exact destination grammar', () => {
    expect(() => parseArgs([...base, '--digest', 'b'.repeat(64)])).toThrow();
    expect(() => parseArgs(base.slice(0, -1))).toThrow();
    expect(() => parseArgs(['verify', ...base.slice(1)])).toThrow();
  });
});
